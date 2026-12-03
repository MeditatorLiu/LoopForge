package repo

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"agentflow/internal/domain"
	"gorm.io/gorm"
)

func (w *reportWorkspace) person(id int64) map[string]any {
	var row struct{ Name string }
	w.tx.Model(&userRow{}).Select("COALESCE(NULLIF(chinese_name,''),login_name) AS name").Where("id=?", id).Scan(&row)
	return map[string]any{"userId": id, "name": row.Name}
}

func (w *reportWorkspace) taskDefinition(cfg domain.ReportPipelineConfig) (domain.WorkflowDefinition, error) {
	var t genericTemplateRow
	if err := w.tx.Where("id=?", "report-ai-first").Take(&t).Error; err != nil {
		return domain.WorkflowDefinition{}, err
	}
	template, err := decodeGenericTemplate(t.Payload)
	if err != nil {
		return domain.WorkflowDefinition{}, err
	}
	wf := template.Workflow
	if sandbox := reportRelaySandbox(w.project.ID); sandbox != "" && cfg.WriterExecutor.ExecutorID == "relay-test" && cfg.ReviewerExecutor.ExecutorID == "relay-test" {
		catalog := CatalogRepo{deps: &deps{DB: w.tx}}
		profile, ok := catalog.Sandbox(sandbox)
		if !ok || profile.ProjectID != w.project.ID || profile.Driver != domain.SandboxDriverNative {
			return wf, drError(422, "relay_requires_platform_execution")
		}
		wf.SandboxProfileID = sandbox
	}
	// Only the optional gates are removed. Preserve the ordered linear report
	// template and freeze the executor choices before the first dispatch.
	if wf.ID != "report-ai-first" {
		return wf, drError(409, "invalid_report_template")
	}
	nodes := make([]domain.WorkflowNode, 0, len(wf.Nodes))
	var edges []domain.WorkflowEdge
	for _, node := range wf.Nodes {
		if node.ID == "outline_gate" && !cfg.Gates.Outline || node.ID == "human_review" && !cfg.Gates.HumanReview {
			continue
		}
		if node.Type == "agent" {
			pin := cfg.WriterExecutor
			if node.ID == "review" {
				pin = cfg.ReviewerExecutor
			}
			node.ExecutorID = pin.ExecutorID
		}
		if len(nodes) > 0 {
			prev := nodes[len(nodes)-1].ID
			edges = append(edges, domain.WorkflowEdge{ID: prev + "-" + node.ID, Source: prev, Target: node.ID, When: "success"})
		}
		nodes = append(nodes, node)
	}
	wf.Nodes, wf.Edges = nodes, edges
	return wf, nil
}

func (w *reportWorkspace) newPipelineTask(q DocReportRequest) (any, error) {
	if q.ReportPipelineRequest == nil || !validTitle(q.Title) || strings.TrimSpace(q.Goal) == "" {
		return nil, drError(422, "invalid_task")
	}
	if q.IdempotencyKey == "" || len(q.IdempotencyKey) > 80 {
		return nil, drError(400, "idempotency_key_required")
	}
	requestHash := requestDigest(q)
	scope := w.project.ID + "/task"
	if replay, err := w.pipelineReceipt(scope, q.IdempotencyKey, requestHash); err != nil || replay != nil {
		return replay, err
	}
	if len(q.SignerIDs) == 0 || len(q.WriterIDs) == 0 {
		return nil, drError(422, "participants_required")
	}
	for _, set := range []struct {
		role string
		ids  []int64
	}{{"writer", q.WriterIDs}, {"reviewer", q.ReviewerIDs}, {"signer", q.SignerIDs}} {
		for _, id := range set.ids {
			if !w.granted(id, set.role) {
				return nil, drError(422, "invalid_participant")
			}
			if set.role == "signer" && id == w.actor.ID && !w.space.Settings.AllowSelfReview {
				return nil, drError(403, "self_signoff_forbidden")
			}
		}
	}
	cfg := w.pipelineConfig()
	if cfg.Gates.HumanReview && !slices.ContainsFunc(q.ReviewerIDs, func(id int64) bool { return id != w.actor.ID || w.space.Settings.AllowSelfReview }) {
		return nil, drError(422, "participants_required")
	}
	wf, err := w.taskDefinition(cfg)
	if err != nil {
		return nil, err
	}
	q.Writers, q.Reviewers = q.WriterIDs, q.ReviewerIDs
	if _, err = w.createReport(q, true); err != nil {
		return nil, err
	}
	if err = w.replaceAssignments("signer", q.SignerIDs); err != nil {
		return nil, err
	}
	if err = w.loadParticipants(); err != nil {
		return nil, err
	}
	if err = w.initPipeline(q, cfg, wf); err != nil {
		return nil, err
	}
	view, err := w.pipelineView()
	if err != nil {
		return nil, err
	}
	out := map[string]any{"report": w.report, "issue": map[string]any{"id": w.pipeline.IssueID, "number": w.pipeline.IssueNumber}, "pipeline": view, "blockers": view["pipeline"].(map[string]any)["blockers"]}
	raw, err := json.Marshal(out)
	if err != nil {
		return nil, err
	}
	receipt := docReportReceipt{ActorID: w.actor.ID, IdemKey: q.IdempotencyKey, ScopeKey: scope, RequestHash: requestHash, StatusCode: 201, ResponseJSON: string(raw)}
	if q.Start && w.pipeline.Status == "ready" {
		receipt.StatusCode = 102
	}
	return out, w.tx.Create(&receipt).Error
}

func (w *reportWorkspace) pipelineReceipt(scope, key, requestHash string) (json.RawMessage, error) {
	var rec docReportReceipt
	err := w.tx.Where("actor_id=? AND idem_key=?", w.actor.ID, key).Take(&rec).Error
	if err == nil && time.Since(rec.CreatedAt) <= 24*time.Hour {
		if rec.ScopeKey != scope || rec.RequestHash != requestHash {
			return nil, drError(409, "idempotency_mismatch")
		}
		if rec.StatusCode == 102 {
			return nil, drError(409, "dispatch_in_progress")
		}
		return json.RawMessage(rec.ResponseJSON), nil
	}
	if err == nil {
		if err = w.tx.Delete(&rec).Error; err != nil {
			return nil, err
		}
	} else if !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	return nil, nil
}

func (w *reportWorkspace) initPipeline(q DocReportRequest, cfg domain.ReportPipelineConfig, wf domain.WorkflowDefinition) error {
	snap, err := w.freezeContext(q, 1)
	if err != nil {
		return err
	}
	ref := domain.ReportContextRef{ReportID: w.report.ID, ProjectID: w.project.ID, SnapshotID: snap.ID, ManifestSHA256: snap.SHA256, Executors: map[string]domain.ReportExecutorPin{}}
	for _, node := range wf.Nodes {
		if node.Type == "agent" {
			pin := cfg.WriterExecutor
			if node.ID == "review" {
				pin = cfg.ReviewerExecutor
			}
			ref.Executors[node.ID] = pin
		}
	}
	wf.ReportContext = &ref
	bytes, err := json.Marshal(wf)
	if err != nil {
		return err
	}
	issue, err := createReportIssue(w.tx, w.report, w.actor.ID, q.Goal)
	if err != nil {
		return err
	}
	ready, err := w.readiness(w.actor.ID)
	if err != nil {
		return err
	}
	pipe := reportPipeline{ReportID: w.report.ID, ProjectID: w.project.ID, IssueID: issue.ID, IssueNumber: issue.Number, InitiatorID: w.actor.ID, ResponsibleID: w.actor.ID, Status: "ready", RowVersion: 1, ContextSnapshotID: snap.ID, Brief: reportBrief{q.Goal, q.Scope, q.Audience, q.Deadline}, Definition: wf, DefinitionSHA256: digest(string(bytes)), Origin: q.Origin}
	if q.Start && !ready.Ready {
		pipe.Status = "blocked_no_ai"
	}
	if err := w.tx.Create(&pipe).Error; err != nil {
		return err
	}
	w.pipeline = &pipe
	return nil
}

func (w *reportWorkspace) pipelineView() (map[string]any, error) {
	p := w.pipeline
	if p == nil {
		convert := w.canRequestConversion() && (w.report.State == "drafting" || w.report.State == "released") && w.project.ArchivedAt == nil
		return map[string]any{"pipeline": nil, "caps": map[string]bool{"view": true, "convert": convert}, "conversion": map[string]any{"allowed": convert}}, nil
	}
	var snap reportContextSnapshot
	if err := w.tx.Where("project_id=? AND report_id=? AND id=?", w.project.ID, w.report.ID, p.ContextSnapshotID).Take(&snap).Error; err != nil {
		return nil, err
	}
	ready, err := w.readiness(p.ResponsibleID)
	if err != nil {
		return nil, err
	}
	signers := []map[string]any{}
	for _, person := range w.participants {
		if person.Role == "signer" {
			signers = append(signers, w.person(person.UserID))
		}
	}
	writer := (w.caps.AssignedWriter || w.caps.Admin) && w.project.ArchivedAt == nil && w.report.State != "archived"
	caps := map[string]bool{"view": true, "edit": w.canEditPipeline(domain.Run{}), "start": writer && slices.Contains([]string{"ready", "blocked_no_ai", "dispatch_failed"}, p.Status), "cancel": (w.caps.Admin || w.actor.ID == p.InitiatorID) && writer, "configure": w.caps.Admin && w.caps.Interactive}
	nodes := make([]map[string]any, 0, len(p.Definition.Nodes))
	for _, n := range p.Definition.Nodes {
		nodes = append(nodes, map[string]any{"id": n.ID, "name": n.Name, "kind": n.Type, "status": "pending", "maxAttempts": n.MaxAttempts, "maxReworks": n.MaxReworks})
	}
	pipeline := map[string]any{"reportId": p.ReportID, "projectId": p.ProjectID, "projectName": w.project.Name, "issueId": p.IssueID, "issueNumber": p.IssueNumber, "status": p.Status, "writing": reportWriting(p.Status, domain.Run{}), "statusSince": p.UpdatedAt, "rowVersion": p.RowVersion, "runId": p.RunID, "runRevision": 0, "goal": p.Brief, "initiator": w.person(p.InitiatorID), "responsible": w.person(p.ResponsibleID), "signers": signers, "definition": map[string]any{"workflowId": p.Definition.ID, "sha256": p.DefinitionSHA256}, "contextSnapshot": w.snapshotView(snap), "executors": ready.Executors, "blockers": ready.Blockers, "origin": p.Origin, "updatedAt": p.UpdatedAt}
	out := map[string]any{"pipeline": pipeline, "nodes": nodes, "caps": caps, "decision": nil, "findings": []any{}}
	if changes, err := w.pendingContext(snap); err != nil {
		return nil, err
	} else {
		pipeline["pendingContextChanges"] = changes
	}
	if p.hasDispatchedRun() {
		run, err := w.reconcileRun()
		if err != nil {
			return nil, err
		}
		pipeline["rowVersion"] = p.RowVersion
		if err = w.liveRunView(out, run); err != nil {
			return nil, err
		}
	}
	return out, nil
}

func (w *reportWorkspace) loadPipeline() error {
	var p reportPipeline
	err := w.tx.Where("report_id=? AND project_id=?", w.report.ID, w.project.ID).Take(&p).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	if p.Definition.ReportContext == nil || p.Definition.ReportContext.ReportID != w.report.ID {
		return fmt.Errorf("invalid report run binding")
	}
	w.pipeline = &p
	return nil
}

func (r *DocReportsRepo) ReportIDForIssue(ctx context.Context, id string) (string, error) {
	var row struct{ ReportID string }
	err := r.DB.WithContext(ctx).Model(&reportPipeline{}).Select("report_id").Where("issue_id=?", id).Scan(&row).Error
	return row.ReportID, err
}

type ReportLiveEvent struct {
	ID        int64          `json:"id"`
	Action    string         `json:"action"`
	Actor     map[string]any `json:"actor"`
	SubjectID string         `json:"subjectId"`
	At        time.Time      `json:"at"`
}

func (w *reportWorkspace) liveEvents(q DocReportRequest) (any, error) {
	var rows []docReportEvent
	if err := w.tx.Where("report_id=? AND project_id=? AND id>?", w.report.ID, w.project.ID, q.After).Order("id").Limit(100).Find(&rows).Error; err != nil {
		return nil, err
	}
	out := make([]ReportLiveEvent, 0, len(rows))
	for _, row := range rows {
		out = append(out, ReportLiveEvent{row.ID, row.Action, w.person(row.ActorID), row.SubjectID, row.CreatedAt})
	}
	return out, nil
}
func (w *reportWorkspace) decisions() (any, error) {
	var pipes []reportPipeline
	if err := w.tx.Where("project_id=? AND run_id<>'' AND status NOT IN ?", w.project.ID, []string{"released", "cancelled"}).Find(&pipes).Error; err != nil {
		return nil, err
	}
	out := []map[string]any{}
	for i := range pipes {
		child := *w
		child.pipeline = &pipes[i]
		if err := w.tx.Where("project_id=? AND id=?", w.project.ID, pipes[i].ReportID).Take(&child.report).Error; err != nil {
			return nil, err
		}
		if err := child.loadParticipants(); err != nil {
			return nil, err
		}
		v, err := child.pipelineView()
		if err != nil {
			return nil, err
		}
		d, ok := v["decision"].(map[string]any)
		if !ok {
			continue
		}
		c := v["caps"].(map[string]bool)
		if !c["sign"] && !c["decideOutline"] && !c["decideGaps"] && !c["decideHumanReview"] && !c["retry"] && !c["merge"] {
			continue
		}
		out = append(out, map[string]any{"reportId": child.report.ID, "title": child.report.Title, "status": child.pipeline.Status, "gate": d["gate"], "nodeName": d["nodeId"], "since": d["since"], "caps": map[string]bool{"sign": c["sign"], "decide": true}})
	}
	// Manual reports still use their existing review queue. Expose its actions
	// on the same project decision tab without manufacturing a pipeline.
	if w.caps.Interactive && w.caps.Reviewer && w.project.ArchivedAt == nil {
		manual, err := w.list(true, DocReportRequest{State: "in_review"})
		if err != nil {
			return nil, err
		}
		for _, r := range manual {
			if r.Pipeline != nil {
				continue
			}
			child := *w
			child.report = r
			if err = child.loadRound(); err != nil {
				return nil, err
			}
			if err = child.loadParticipants(); err != nil {
				return nil, err
			}
			actions := child.reviewActions()
			if !slices.Contains(actions, "claim") && !slices.Contains(actions, "complete_review") {
				continue
			}
			out = append(out, map[string]any{"reportId": r.ID, "title": r.Title, "status": "awaiting_human_review", "gate": "human_review", "nodeName": "人工校审", "since": r.UpdatedAt, "mode": "manual", "caps": map[string]bool{"sign": false, "decide": true}})
		}
	}
	return out, nil
}
