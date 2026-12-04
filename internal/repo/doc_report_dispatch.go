package repo

import (
	"context"
	"encoding/json"
	"errors"
	"slices"

	"agentflow/internal/domain"
	"gorm.io/gorm"
)

// ReportDispatch is returned only after authorizing and reserving the start in
// the report transaction. It never appears in an API response.
type ReportDispatch struct {
	Definition    domain.WorkflowDefinition
	IssueID       string
	ResponsibleID int64
	RowVersion    int
}

func (w *reportWorkspace) reserveReportStart(q DocReportRequest) (any, error) {
	p := w.pipeline
	if p == nil {
		return nil, gorm.ErrRecordNotFound
	}
	if p.RowVersion != q.ExpectedRowVersion {
		return nil, drConflict("row_version_conflict", p.RowVersion)
	}
	if !slices.Contains([]string{"ready", "blocked_no_ai", "dispatch_failed"}, p.Status) {
		return nil, drError(409, "invalid_state")
	}
	if !(w.project.OwnerID == p.ResponsibleID || w.assigned(p.ResponsibleID, "writer")) {
		return nil, drError(409, "responsible_user_invalid")
	}
	ready, err := w.readiness(p.ResponsibleID)
	if err != nil {
		return nil, err
	}
	if !ready.Ready {
		return nil, drConflict("ai_unavailable", map[string]any{"blockers": ready.Blockers})
	}
	if p.Status == "dispatch_failed" && p.Definition.ReportContext != nil && p.Definition.ReportContext.RerunFrom != "" {
		if err := w.recoverDispatchIssue(); err != nil {
			return nil, err
		}
	}
	p.RowVersion++
	p.Status = "dispatching"
	if err := w.tx.Save(p).Error; err != nil {
		return nil, err
	}
	return ReportDispatch{p.Definition, p.IssueID, p.ResponsibleID, p.RowVersion}, nil
}
func (r *DocReportsRepo) FinishReportDispatch(ctx context.Context, ticket ReportDispatch, task domain.Task, startErr error) error {
	ref := ticket.Definition.ReportContext
	if ref == nil {
		return errors.New("missing report dispatch binding")
	}
	return r.DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var p reportPipeline
		if err := r.locking(tx).Where("report_id=? AND project_id=? AND issue_id=?", ref.ReportID, ref.ProjectID, ticket.IssueID).Take(&p).Error; err != nil {
			return err
		}
		if p.RowVersion != ticket.RowVersion || p.Status != "dispatching" {
			return drError(409, "row_version_conflict")
		}
		p.Status, p.RunID = "running", task.RunID
		message := ""
		if startErr != nil {
			p.Status = "dispatch_failed"
			message = startErr.Error()
		}
		p.RowVersion++
		if err := tx.Save(&p).Error; err != nil {
			return err
		}
		return tx.Create(&docReportEvent{ProjectID: p.ProjectID, ReportID: p.ReportID, ActorID: ticket.ResponsibleID, Action: "pipeline_dispatch", SubjectID: p.RunID, ToState: p.Status, PayloadJSON: string(jsonBytes(map[string]string{"reason": message}))}).Error
	})
}

// CompletePipelineReceipt fixes the first HTTP result after a native engine call.
// The reservation and its original intent were recorded under the project lock.
func (r *DocReportsRepo) CompletePipelineReceipt(ctx context.Context, actorID int64, scope, key string, status int, result any) error {
	raw, err := json.Marshal(result)
	if err != nil {
		return err
	}
	update := r.DB.WithContext(ctx).Model(&docReportReceipt{}).Where("actor_id=? AND scope_key=? AND idem_key=? AND status_code=102", actorID, scope, key).Updates(map[string]any{"status_code": status, "response_json": string(raw)})
	if update.Error != nil {
		return update.Error
	}
	if update.RowsAffected != 1 {
		return drError(409, "decision_conflict")
	}
	return nil
}
