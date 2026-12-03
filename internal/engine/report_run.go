package engine

import (
	"agentflow/internal/domain"
	"agentflow/internal/repo"
	"context"
	"errors"
	"log"
	"maps"
	"slices"
	"time"
)

var ErrReportRunManaged = errors.New("report_run_managed")

func (e *Engine) checkGenericRunControl(id string) error {
	ref, err := e.repo.RunReportID(id)
	if err != nil {
		return err
	}
	if ref != "" {
		return ErrReportRunManaged
	}
	return nil
}

type reportStartKey struct{}

// StartReportRun goes through native workflow admission, execution and artifact
// persistence. Only the report dispatcher can supply the frozen context.
func (e *Engine) StartReportRun(ctx context.Context, def domain.WorkflowDefinition, input string, ec domain.TelemetryContext) (domain.Run, error) {
	ref := def.ReportContext
	if def.ID != "report-ai-first" || ref == nil || ref.ProjectID != ec.ProjectID || ref.ReportID == "" || ec.ResponsibleUserID <= 0 {
		return domain.Run{}, ErrReportRunManaged
	}
	id, err := e.repo.ReportIDForIssue(ctx, ec.IssueID)
	if err != nil {
		return domain.Run{}, err
	}
	if id != ref.ReportID {
		return domain.Run{}, ErrReportRunManaged
	}
	files, err := e.repo.ReportContextFiles(ctx, *ref)
	if err != nil {
		return domain.Run{}, err
	}
	ec.KnowledgeRefs = &[]domain.KnowledgeRef{}
	target := e.repo.ResolveRunnerDefaults(ec.ResponsibleUserID, ec.ProjectID)
	ec.ExecutionPinned = true
	ec.ExecutionMode, ec.ExecutionRunnerID = domain.ExecutionModeCloud, ""
	if target.Runner.ID != "" {
		ec.ExecutionMode, ec.ExecutionRunnerID = domain.ExecutionModeRunner, target.Runner.ID
	}
	for _, n := range def.Nodes {
		if n.Type != "agent" {
			continue
		}
		pin := ref.Executors[n.ID]
		if pin.ExecutorID == "relay-test" {
			if !e.repo.ReportRelayAvailable(ref.ProjectID) {
				return domain.Run{}, errors.New("executor_unavailable")
			}
			if ec.ExecutionMode != domain.ExecutionModeCloud {
				return domain.Run{}, errors.New("relay_requires_platform_execution")
			}
		} else {
			ex, ok := repo.BuiltInExecutor(pin.ExecutorID)
			if !ok {
				return domain.Run{}, errors.New("executor_unavailable")
			}
			user, ok := e.repo.User(ec.ResponsibleUserID)
			if !ok || !user.HasExecutorCredential(ex.Kind) {
				return domain.Run{}, errors.New("credential_missing")
			}
		}
	}
	return e.startWorkflowDefinitionSeeded(context.WithValue(ctx, reportStartKey{}, ref), def, input, nil, ec, false, func(run *domain.Run) {
		if ref.RerunFrom != "" {
			for _, n := range def.Nodes {
				if n.ID == ref.RerunFrom {
					break
				}
				item := run.Nodes[n.ID]
				item.Status = "succeeded"
				item.Attempt = 1
				item.Output = "沿用已签发轮次，资料目录按本轮快照核对"
			}
			for _, a := range []struct{ node, name string }{{"organize", "source-index"}, {"organize", "gaps"}, {"outline", "outline"}} {
				if body, ok := files["handoff/"+a.name+".json"]; ok {
					appendArtifact(run, a.node, 1, a.name, "report/"+a.name+".json", "application/json", []byte(body))
				}
			}
		}
		for _, name := range slices.Sorted(maps.Keys(files)) {
			appendArtifact(run, "report-context", 1, name, name, "text/plain", []byte(files[name]))
		}
	})
}

func reportInputArtifacts(run domain.Run) []domain.Artifact {
	ref := run.WorkflowSnapshot.ReportContext
	if ref == nil {
		return nil
	}
	var files []domain.Artifact
	var notes *domain.Artifact
	for _, a := range run.Artifacts {
		if a.NodeID == "report-context" {
			if a.Path == "handoff/human-edits.md" {
				if notes == nil || a.Attempt >= notes.Attempt {
					copy := a
					notes = &copy
				}
				continue
			}
			files = append(files, a)
		}
	}
	if notes != nil {
		files = append(files, *notes)
	}
	return files
}

// ApplyReportDecision accepts the opaque result of the report transaction.
// Generic HTTP, Bot and IM callers cannot construct a grant.
func (e *Engine) ApplyReportDecision(ctx context.Context, g repo.ReportGrant) error {
	report, id, actor, event := g.Binding()
	r, ok := e.repo.RunState(id)
	if !ok || actor <= 0 || event <= 0 || r.WorkflowSnapshot.ReportContext == nil || r.WorkflowSnapshot.ReportContext.ReportID != report {
		return ErrReportRunManaged
	}
	op, node, target, note := g.Command()
	status, attempt, rework, revision := g.Expectation()
	if revision != r.Revision {
		return errReportRunRevision
	}
	want := NodeExpectation{NodeID: node, Status: status, Attempt: attempt, ReworkCount: rework, runRevision: revision, reportEdits: g.EditHandoff()}
	// A new human baseline invalidates every successful downstream approval.
	// Earlier return targets already include draft and review as descendants.
	if op == "merge_ai" || op == "merge_choose" {
		if want.reportEdits == nil || node != "draft" || target != "draft" {
			return ErrReportRunManaged
		}
		return e.rejectInternal(id, domain.RejectRequest{NodeID: node, TargetID: target, Reason: note}, want)
	}
	if want.reportEdits != nil && r.Nodes["draft"] != nil && r.Nodes["draft"].Status == "succeeded" && op != "reject" {
		return e.retryAuthorized(ctx, id, "draft", note, note, want)
	}
	switch op {
	case "approve":
		return e.approveInternal(id, node, note, want)
	case "reject":
		return e.rejectInternal(id, domain.RejectRequest{NodeID: node, TargetID: target, Reason: note}, want)
	case "pass":
		return e.pass(id, node, note, want)
	case "pause":
		return e.pauseInternal(id)
	case "cancel":
		return e.cancelInternal(id)
	case "resume":
		return e.resumeAuthorized(ctx, id, note, want)
	case "retry":
		return e.retryAuthorized(ctx, id, node, note, note, want)
	}
	return ErrReportRunManaged
}

// SettleReportSignoff retries only the original frozen signoff grant.
func (e *Engine) SettleReportSignoff(ctx context.Context, work repo.ReportSignoffWork) error {
	if work.Run.ID != "" {
		return e.repo.CompleteReportDelivery(ctx, work.Run)
	}
	report, id, _, event := work.Grant.Binding()
	if event == 0 {
		return nil
	}
	err := e.ApplyReportDecision(ctx, work.Grant)
	if err != nil && ReportRevisionConflict(err) {
		// Another reconciler may have committed exactly this native approval.

		_, attempt, reworks, _ := work.Grant.Expectation()
		if r, ok := e.repo.RunState(id); ok && r.WorkflowSnapshot.ReportContext != nil && r.WorkflowSnapshot.ReportContext.ReportID == report {
			if n := r.Nodes["signoff"]; n != nil && n.Status == "succeeded" && n.Attempt == attempt && n.ReworkCount == reworks {
				return nil
			}
		}
	}
	if auditErr := e.repo.RecordReportControlResult(work.Grant, err, ReportRevisionConflict(err)); auditErr != nil {
		return auditErr
	}
	if err != nil {
		return &repo.DocReportError{Status: 409, Code: "signoff_control_failed", Current: err.Error()}
	}
	return nil
}

var errReportRunRevision = errors.New("run_revision_conflict")
var errNodeRevisionChanged = errors.New("通知对应的节点状态已变化，请查看最新消息")

func ReportRevisionConflict(err error) bool {
	return errors.Is(err, errReportRunRevision) || errors.Is(err, errNodeRevisionChanged) || errors.Is(err, repo.ErrRunDecisionStale)
}

func (e *Engine) reconcileReportSignoffs(ctx context.Context) {
	after := ""
	for ctx.Err() == nil {
		ids, err := e.repo.PendingReportSignoffs(ctx, after)
		if err != nil {
			log.Printf("list pending report signoffs: %v", err)
			return
		}
		for _, id := range ids {
			work, err := e.repo.PendingSignoffWork(ctx, id)
			if err == nil {
				_, runID, _, _ := work.Grant.Binding()
				if runID != "" {
					run, ok := e.repo.RunState(runID)
					// The workspace or an active lease may belong to a different worker.
					// Leave that worker the persisted decision, without recording a failure.
					if ok && (e.workspaceBlocked(run) || run.OwnerInstanceID != "" && run.LeaseUntil.After(time.Now()) && !e.ownsRun(run)) {
						after = id
						continue
					}
				}
				err = e.SettleReportSignoff(ctx, work)
			}
			if err != nil {
				log.Printf("pending report signoff %s: %v", id, err)
			}
			after = id
		}
		if len(ids) < 32 {
			return
		}
	}
}
