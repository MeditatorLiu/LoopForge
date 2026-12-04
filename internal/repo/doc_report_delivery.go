package repo

import (
	"context"
	"time"

	"agentflow/internal/domain"
	"gorm.io/gorm"
)

func reportIssueDelivered(issue domain.Issue) bool {
	return issue.Status == "done" && issue.DeliveryState == "merged" && !issue.ManuallyClosed() && !issue.TrackerClosed() && len(issue.DeliveryMRList()) == 0
}

// CompleteReportDelivery fences late callbacks against the current report run.
// Report workflows deliver the signed document, without repository MRs.
func (r *DocReportsRepo) CompleteReportDelivery(ctx context.Context, run domain.Run) error {
	ref := run.WorkflowSnapshot.ReportContext
	if ref == nil || run.Status != "succeeded" || run.ExecutionContext.IssueID == "" {
		return drError(409, "invalid_state")
	}
	return r.DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := r.projects.lockProjectInTx(tx, ref.ProjectID); err != nil {
			return err
		}
		var p reportPipeline
		if err := r.locking(tx).Where("report_id=? AND project_id=? AND issue_id=?", ref.ReportID, ref.ProjectID, run.ExecutionContext.IssueID).Take(&p).Error; err != nil {
			return err
		}
		// A successor may already own this issue.
		if p.RunID != run.ID || p.ContextSnapshotID != ref.SnapshotID {
			return nil
		}
		if p.Status != "signed_pending_run" && p.Status != "released" {
			return drError(409, "invalid_state")
		}
		var rel docReportRelease
		if err := tx.Where("report_id=? AND project_id=? AND pipeline_run_id=?", p.ReportID, p.ProjectID, run.ID).Take(&rel).Error; err != nil {
			return err
		}
		issue, err := reportIssueForUpdate(tx, p.ProjectID, p.IssueID)
		if err != nil {
			return err
		}
		if !reportIssueDelivered(issue) {
			if issue.ExecutionBlockedReason() != "" || issue.ManuallyClosed() || issue.TrackerClosed() || len(issue.DeliveryMRList()) != 0 {
				return drError(409, "invalid_state")
			}
			now := time.Now().UTC()
			issue.Status, issue.AutomationState, issue.DeliveryState = "done", "ignored", "merged"
			issue.DeliveryUpdatedAt, issue.UpdatedAt = now, now
			if err := tx.Table("issues").Where("id=? AND project_id=?", issue.ID, p.ProjectID).Updates(issueValues(issue)).Error; err != nil {
				return err
			}
		}
		if p.Status == "released" {
			return nil
		}
		return tx.Model(&p).Updates(map[string]any{"status": "released", "row_version": p.RowVersion + 1}).Error
	})
}

// A failed successor can reopen only its latest signed predecessor's delivery.
func (w *reportWorkspace) recoverDispatchIssue() error {
	p := w.pipeline
	issue, err := reportIssueForUpdate(w.tx, p.ProjectID, p.IssueID)
	if err != nil {
		return err
	}
	if issue.ExecutionBlockedReason() == "" {
		return nil
	}
	refNow := p.Definition.ReportContext
	if refNow == nil || refNow.ProjectID != p.ProjectID || refNow.ReportID != p.ReportID || refNow.SnapshotID != p.ContextSnapshotID || w.report.State != "drafting" || w.report.SeededFromReleaseID != w.report.LatestReleaseID {
		return drError(409, "invalid_state")
	}
	if !reportIssueDelivered(issue) || p.RunID != "" || w.report.LatestReleaseID == "" {
		return drError(409, "invalid_state")
	}
	var release docReportRelease
	if err = w.tx.Where("id=? AND report_id=? AND project_id=?", w.report.LatestReleaseID, p.ReportID, p.ProjectID).Take(&release).Error; err != nil {
		return err
	}
	var row runRow
	if err = w.tx.Where("id=? AND status=?", release.PipelineRunID, "succeeded").Take(&row).Error; err != nil {
		return err
	}
	prior := runFromRow(row)
	ref := prior.WorkflowSnapshot.ReportContext
	if ref == nil || ref.ProjectID != p.ProjectID || ref.ReportID != p.ReportID || prior.ExecutionContext.IssueID != p.IssueID {
		return drError(409, "invalid_state")
	}
	var previous, current reportContextSnapshot
	scopes := func(id string, out *reportContextSnapshot) error {
		return w.tx.Select("id,seq").Where("id=? AND report_id=? AND project_id=?", id, p.ReportID, p.ProjectID).Take(out).Error
	}
	if err = scopes(ref.SnapshotID, &previous); err != nil {
		return err
	}
	if err = scopes(p.ContextSnapshotID, &current); err != nil {
		return err
	}
	if current.Seq != previous.Seq+1 {
		return drError(409, "invalid_state")
	}
	var last taskRow
	if err = w.tx.Where("issue_id=?", p.IssueID).Order("created_at DESC,id DESC").Take(&last).Error; err != nil {
		return err
	}
	if last.RunID != prior.ID {
		return drError(409, "invalid_state")
	}
	return reopenReportIssue(w.tx, p.ProjectID, p.IssueID)
}
