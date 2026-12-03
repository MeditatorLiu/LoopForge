package repo

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"agentflow/internal/domain"
	"gorm.io/gorm"
)

const signoffRetryDelay = 2 * time.Minute

// SignoffRecovery identifies the single signed decision a caller may reconcile.
type SignoffRecovery struct {
	ReleaseID       string    `json:"releaseId"`
	DecisionEventID int64     `json:"decisionEventId"`
	RetryAt         time.Time `json:"retryAt"`
}
type ReportSignoffWork struct {
	Grant ReportGrant
	Run   domain.Run
}

func (w *reportWorkspace) signedRelease() (docReportRelease, error) {
	var rel docReportRelease
	err := w.tx.Where("id=? AND project_id=? AND report_id=? AND pipeline_run_id=?", w.report.LatestReleaseID, w.project.ID, w.report.ID, w.pipeline.RunID).Take(&rel).Error
	return rel, err
}
func (w *reportWorkspace) mayRetrySignoff() bool {
	return w.actor.Interactive && w.caps.Member && (w.caps.AssignedSigner || w.caps.Admin) && (w.space.Settings.AllowSelfReview || w.actor.ID != w.pipeline.InitiatorID && w.actor.ID != w.pipeline.ResponsibleID) && w.project.ArchivedAt == nil && w.report.State == "released"
}
func (w *reportWorkspace) manualSignoff(q DocReportRequest) (ReportSignoffWork, error) {
	var work ReportSignoffWork
	if !w.mayRetrySignoff() {
		return work, drError(403, "forbidden")
	}
	if q.ReportPipelineRequest == nil || q.ReleaseID == "" || q.DecisionEventID <= 0 {
		return work, drError(400, "invalid_request")
	}
	if w.pipeline.SignEventID != q.DecisionEventID || w.report.LatestReleaseID != q.ReleaseID {
		return work, drError(409, "decision_conflict")
	}
	rel, err := w.signedRelease()
	if err != nil {
		return work, err
	}
	if w.pipeline.Status == "released" {
		return work, nil
	}
	if w.pipeline.Status != "signed_pending_run" || time.Now().Before(rel.CreatedAt.Add(signoffRetryDelay)) {
		return work, drError(409, "signoff_not_ready")
	}
	work, err = w.signoffWork(rel, false)
	if err == nil {
		err = w.event("signoff_retry_requested", rel.ID, "", "signed_pending_run")
	}
	return work, err
}

// Reconstruct authority from the signed release, its original event and the
// native attempt. The caller can never supply the signer, node or approval.
func (w *reportWorkspace) signoffWork(rel docReportRelease, auto bool) (ReportSignoffWork, error) {
	var work ReportSignoffWork
	p := w.pipeline
	var event docReportEvent
	if err := w.tx.Where("id=? AND project_id=? AND report_id=? AND actor_id=? AND action=? AND subject_id=?", p.SignEventID, p.ProjectID, p.ReportID, rel.ReleasedBy, "pipeline_sign", "signoff").Take(&event).Error; err != nil {
		return work, err
	}
	var record struct {
		RunID, NodeID, Action, Note, ReleaseID, DraftRevisionID, SnapshotID string
		Attempt, ReworkCount                                                int
	}
	if err := json.Unmarshal([]byte(event.PayloadJSON), &record); err != nil {
		return work, err
	}
	if record.RunID != p.RunID || record.NodeID != "signoff" || record.Action != "approve" || record.Note != rel.SignoffNote || w.report.LatestRevisionID != rel.SourceRevisionID {
		return work, drError(409, "decision_conflict")
	}
	if record.ReleaseID != "" && (record.ReleaseID != rel.ID || record.DraftRevisionID != rel.SourceRevisionID || record.SnapshotID != p.ContextSnapshotID) {
		return work, drError(409, "decision_conflict")
	}
	run, err := w.readRun()
	if err != nil {
		return work, err
	}
	n := run.Nodes["signoff"]
	if n == nil || n.Attempt != record.Attempt || n.ReworkCount != record.ReworkCount {
		return work, drError(409, "attempt_conflict")
	}
	if n.Status == "succeeded" {
		if run.Status == "succeeded" {
			work.Run = run
		}
		return work, nil
	}
	if n.Status != "waiting_approval" || domain.TerminalRunStatus(run.Status) {
		return work, drError(409, "invalid_state")
	}
	if auto {
		var last docReportEvent
		err = w.tx.Where("report_id=? AND subject_id=? AND id>? AND action IN ?", p.ReportID, p.RunID, event.ID, []string{"pipeline_control_failed", "pipeline_control_applied"}).Order("id DESC").Take(&last).Error
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return work, err
		}
		if err == nil {
			var result struct {
				DecisionEventID  int64
				Error            string
				RevisionConflict *bool
			}
			if err = json.Unmarshal([]byte(last.PayloadJSON), &result); err != nil {
				return work, err
			}
			if result.DecisionEventID != event.ID {
				return work, drError(409, "decision_conflict")
			}
			retryable := result.Error == "run_revision_conflict" || result.Error == "通知对应的节点状态已变化，请查看最新消息"
			if result.RevisionConflict != nil {
				retryable = *result.RevisionConflict
			}
			if !retryable {
				return work, nil
			}
		}
	}
	work.Grant = ReportGrant{reportID: p.ReportID, runID: p.RunID, actorID: rel.ReleasedBy, eventID: event.ID, operation: "approve", nodeID: "signoff", status: n.Status, attempt: n.Attempt, reworks: n.ReworkCount, revision: run.Revision, note: rel.SignoffNote}
	return work, nil
}

// PendingReportSignoffs uses a cursor so one unresolvable decision cannot
// starve other projects. Only the native execution service calls this routine.
func (r *DocReportsRepo) PendingReportSignoffs(ctx context.Context, after string) ([]string, error) {
	var ids []string
	err := r.DB.WithContext(ctx).Model(&reportPipeline{}).Where("status=? AND sign_event_id>0 AND report_id>? AND updated_at<?", "signed_pending_run", after, time.Now().Add(-5*time.Second)).Order("report_id").Limit(32).Pluck("report_id", &ids).Error
	return ids, err
}
func (r *DocReportsRepo) PendingSignoffWork(ctx context.Context, id string) (ReportSignoffWork, error) {
	var work ReportSignoffWork
	var pid string
	if err := r.DB.WithContext(ctx).Model(&reportPipeline{}).Where("report_id=?", id).Select("project_id").Take(&pid).Error; err != nil {
		return work, err
	}
	err := r.DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := r.projects.lockProjectInTx(tx, pid); err != nil {
			return err
		}
		w := reportWorkspace{tx: tx, runs: r.runs}
		var err error
		w.project, err = r.projects.projectWithMembersInTx(tx, pid)
		if err != nil {
			return err
		}
		if w.project.ArchivedAt != nil {
			return nil
		}
		if err = tx.Where("id=? AND project_id=?", id, pid).Take(&w.report).Error; err != nil {
			return err
		}
		if w.report.State != "released" {
			return nil
		}
		if err = tx.Where("project_id=?", pid).Take(&w.space).Error; err != nil {
			return err
		}
		if !w.space.Enabled {
			return nil
		}
		if err = w.loadPipeline(); err != nil {
			return err
		}
		if w.pipeline == nil || w.pipeline.Status != "signed_pending_run" {
			return nil
		}
		rel, err := w.signedRelease()
		if err != nil {
			return err
		}
		work, err = w.signoffWork(rel, true)
		return err
	})
	return work, err
}
