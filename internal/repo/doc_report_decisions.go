package repo

import (
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"gorm.io/gorm"
)

// ReportGrant cannot be built from HTTP input. A grant is scoped to one
// persisted report decision and one native node attempt.
type ReportGrant struct {
	handoff                                 *ReportEditHandoff
	reportID, runID                         string
	actorID, eventID                        int64
	operation, nodeID, target, note, status string
	attempt, reworks, revision              int
}

func (g ReportGrant) Binding() (string, string, int64, int64) {
	return g.reportID, g.runID, g.actorID, g.eventID
}
func (g ReportGrant) EditHandoff() *ReportEditHandoff {
	if g.handoff == nil {
		return nil
	}
	copy := *g.handoff
	copy.Baseline = slices.Clone(copy.Baseline)
	return &copy
}
func (g ReportGrant) Command() (string, string, string, string) {
	return g.operation, g.nodeID, g.target, g.note
}
func (g ReportGrant) Expectation() (string, int, int, int) {
	return g.status, g.attempt, g.reworks, g.revision
}

func (w *reportWorkspace) authorizeDecision(op string, q DocReportRequest) (any, error) {
	p := w.pipeline
	if p == nil {
		return nil, gorm.ErrRecordNotFound
	}
	if q.ReportPipelineRequest == nil || q.IdempotencyKey == "" || len(q.IdempotencyKey) > 80 {
		return nil, drError(400, "invalid_request")
	}
	if !w.actor.Interactive || w.project.ArchivedAt != nil || w.report.State == "archived" {
		return nil, drError(403, "forbidden")
	}
	requestHash := requestDigest(q)
	var receipt docReportReceipt
	err := w.tx.Where("actor_id=? AND idem_key=?", w.actor.ID, q.IdempotencyKey).Take(&receipt).Error
	if err == nil && time.Since(receipt.CreatedAt) > 24*time.Hour {
		if err = w.tx.Delete(&receipt).Error; err != nil {
			return nil, err
		}
		err = gorm.ErrRecordNotFound
	}
	if err == nil {
		if receipt.ScopeKey != p.ReportID+"/"+op || receipt.RequestHash != requestHash {
			return nil, drError(409, "idempotency_mismatch")
		}
		if receipt.StatusCode == 102 {
			return nil, drError(409, "decision_in_progress")
		}
		if receipt.StatusCode == 409 {
			return nil, drError(409, "run_control_conflict")
		}
		return json.RawMessage(receipt.ResponseJSON), nil
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	if p.RunID == "" {
		return nil, drError(409, "invalid_state")
	}
	view, err := w.pipelineView()
	if err != nil {
		return nil, err
	}
	run, err := w.readRun()
	if err != nil {
		return nil, err
	}
	if run.Revision != q.ExpectedRunRevision {
		return nil, drConflict("run_revision_conflict", view)
	}
	caps := view["caps"].(map[string]bool)
	decision, _ := view["decision"].(map[string]any)
	gate, _ := decision["gate"].(string)
	node, _ := decision["nodeId"].(string)
	grant := ReportGrant{reportID: p.ReportID, runID: p.RunID, actorID: w.actor.ID, revision: run.Revision, nodeID: node, note: q.Note}
	response := map[string]any{}
	switch op {
	case "pipeline_sign":
		if p.Status != "awaiting_signoff" || gate != "signoff" {
			return nil, drConflict("not_awaiting_signoff", view)
		}
		if !caps["sign"] {
			if (w.caps.AssignedSigner || w.caps.Admin) && !w.space.Settings.AllowSelfReview && (w.actor.ID == p.ResponsibleID || w.actor.ID == p.InitiatorID) {
				return nil, drError(403, "self_signoff_forbidden")
			}
			return nil, drError(403, "forbidden")
		}
		if w.report.LatestRevisionID == "" || w.report.LatestRevisionID != q.ExpectedDraftRevisionID {
			return nil, drConflict("draft_changed", view)
		}
		if w.report.StateVersion != q.ExpectedStateVersion {
			return nil, drConflict("state_conflict", view)
		}
		if w.report.StructureVersion != q.ExpectedStructureVersion {
			return nil, drConflict("structure_conflict", view)
		}
		if q.ExpectedOpenComments == nil || *q.ExpectedOpenComments != decision["openComments"].(int64) {
			return nil, drConflict("open_comments_changed", decision)
		}
		if w.report.State != "drafting" {
			return nil, drError(409, "invalid_transition")
		}
		q.ExpectedRevisionID = q.ExpectedDraftRevisionID
		q.AcknowledgeOpenComments = true
		if err := w.release(q); err != nil {
			return nil, err
		}
		w.report.State = "released"
		w.report.StateVersion++
		if err := w.tx.Save(&w.report).Error; err != nil {
			return nil, err
		}
		p.Status = "signed_pending_run"
		var rel docReportRelease
		if err := w.tx.Where("id=? AND report_id=?", w.report.LatestReleaseID, p.ReportID).Take(&rel).Error; err != nil {
			return nil, err
		}
		response["release"], response["report"] = rel, w.report
		grant.operation = "approve"
	case "pipeline_decide":
		if decision == nil || q.Gate != gate || decision["id"] != q.DecisionID {
			return nil, drConflict("decision_conflict", view)
		}
		switch q.Action {
		case "merge_ai", "merge_choose":
			if !caps["merge"] || gate != "needs_merge" {
				return nil, drError(403, "forbidden")
			}
			if q.Action == "merge_choose" {
				parts := decision["merge"].(map[string]any)["sections"].([]mergeSection)
				if err := w.applyMergeChoices(parts, q.Sections); err != nil {
					return nil, err
				}
			}
			grant.operation, grant.target = q.Action, "draft"
			if strings.TrimSpace(grant.note) == "" {
				grant.note = "基于当前人工稿重新成稿，保留人工修改并说明有依据的差异。"
			}
		case "approve":
			if !(caps["decideHumanReview"] || caps["decideOutline"]) {
				return nil, drError(403, "forbidden")
			}
			grant.operation = "approve"
		case "return":
			if !caps["returnTo"] {
				return nil, drError(403, "forbidden")
			}
			if !slices.ContainsFunc(decision["returnTargets"].([]map[string]string), func(t map[string]string) bool { return t["nodeId"] == q.TargetNodeID }) || strings.TrimSpace(q.Note) == "" {
				return nil, drError(422, "invalid_return")
			}
			grant.operation, grant.target = "reject", q.TargetNodeID
		case "continue":
			if !caps["decideGaps"] {
				return nil, drError(403, "forbidden")
			}
			a, err := w.artifact(run, "organize", "gaps")
			if err != nil {
				return nil, err
			}
			var data struct{ Gaps []struct{ Blocking bool } }
			if json.Unmarshal([]byte(a.Content), &data) != nil || !slices.ContainsFunc(data.Gaps, func(g struct{ Blocking bool }) bool { return g.Blocking }) {
				return nil, drError(409, "invalid_state")
			}
			grant.operation = "pass"
		default:
			return nil, drError(422, "invalid_decision")
		}
	default:
		action := strings.TrimPrefix(op, "pipeline_")
		if !caps[action] {
			return nil, drError(403, "forbidden")
		}
		grant.operation = action
		if action == "retry" && (q.NodeID != node || run.Nodes[node] == nil || q.ExpectedAttempt != run.Nodes[node].Attempt) {
			return nil, drConflict("attempt_conflict", view)
		}
	}
	merging := grant.operation == "merge_ai" || grant.operation == "merge_choose"
	if merging || caps["edit"] && slices.Contains([]string{"approve", "reject", "resume", "retry", "pass"}, grant.operation) {
		grant.handoff, err = w.humanHandoff(run, merging)
		if err != nil {
			return nil, err
		}
		if grant.handoff != nil {
			// Fence another decision already granted for the previous manuscript.
			if err := w.runs.advanceReportRevision(w.tx, run); err != nil {
				return nil, err
			}
			grant.revision++
		}
	}
	if n := run.Nodes[node]; n != nil {
		grant.status, grant.attempt, grant.reworks = n.Status, n.Attempt, n.ReworkCount
	}
	payload := map[string]any{"runId": run.ID, "nodeId": node, "attempt": grant.attempt, "action": grant.operation, "note": q.Note, "targetNodeId": grant.target, "idempotencyKey": q.IdempotencyKey}
	if op == "pipeline_sign" {
		payload["releaseId"], payload["draftRevisionId"], payload["snapshotId"], payload["reworkCount"] = w.report.LatestReleaseID, q.ExpectedDraftRevisionID, p.ContextSnapshotID, grant.reworks
	}
	event := docReportEvent{ProjectID: p.ProjectID, ReportID: p.ReportID, ActorID: w.actor.ID, Action: op, SubjectID: node, PayloadJSON: string(jsonBytes(payload))}
	if err := w.tx.Create(&event).Error; err != nil {
		return nil, err
	}
	grant.eventID = event.ID
	if op == "pipeline_sign" {
		p.SignEventID = event.ID
	}
	p.RowVersion++
	if err := w.tx.Save(p).Error; err != nil {
		return nil, err
	}
	response["decisionEventId"] = event.ID
	raw, _ := json.Marshal(response)
	rec := docReportReceipt{ActorID: w.actor.ID, IdemKey: q.IdempotencyKey, ScopeKey: p.ReportID + "/" + op, RequestHash: requestHash, ResponseJSON: string(raw), StatusCode: 102, CreatedAt: time.Now().UTC()}
	if err := w.tx.Create(&rec).Error; err != nil {
		return nil, err
	}
	return ReportDecision{Grant: grant, Response: response}, nil
}

type ReportDecision struct {
	Grant    ReportGrant
	Response map[string]any
}

func (w *reportWorkspace) decisionActions() []string {
	if !w.caps.Interactive || !w.caps.Member || w.report.State == "archived" {
		return nil
	}
	return []string{"pipeline_sign", "pipeline_decide", "pipeline_pause", "pipeline_resume", "pipeline_retry", "pipeline_cancel"}
}
func (r *DocReportsRepo) RecordReportControlResult(grant ReportGrant, controlErr error, revisionConflict bool) error {
	if grant.eventID <= 0 {
		return fmt.Errorf("missing decision")
	}
	action := "pipeline_control_applied"
	reason := ""
	if controlErr != nil {
		action = "pipeline_control_failed"
		reason = controlErr.Error()
	}
	return r.DB.Transaction(func(tx *gorm.DB) error {
		var e docReportEvent
		if err := tx.Where("id=? AND report_id=? AND actor_id=?", grant.eventID, grant.reportID, grant.actorID).Take(&e).Error; err != nil {
			return err
		}
		return tx.Create(&docReportEvent{ProjectID: e.ProjectID, ReportID: e.ReportID, ActorID: e.ActorID, Action: action, SubjectID: grant.runID, PayloadJSON: string(jsonBytes(map[string]any{"decisionEventId": e.ID, "error": reason, "revisionConflict": revisionConflict}))}).Error
	})
}
