package repo

import (
	"errors"
	"slices"
	"time"

	"agentflow/internal/domain"

	"gorm.io/gorm"
)

func (w *reportWorkspace) aiActions(actions []string) []string {
	if w.report.State == "archived" {
		return nil
	}
	out := []string{}
	if w.caps.Writer || w.caps.Reviewer || w.caps.Admin {
		out = append(out, "bind")
	}
	if w.caps.Interactive {
		out = append(out, "revoke_binding")
		if w.caps.Admin {
			out = append(out, "approve_binding", "learning_decision")
			if w.actor.PlatformAdmin {
				out = append(out, "approve_platform_learning")
			}
			if w.report.LatestReleaseID != "" && (w.space.Settings.AIEnabled == nil || *w.space.Settings.AIEnabled) {
				out = append(out, "rsi")
			}
		}
	}
	if w.report.ID != "" && (w.space.Settings.AIEnabled == nil || *w.space.Settings.AIEnabled) {
		if slices.Contains(actions, "edit") {
			out = append(out, "write")
		}
		if w.caps.AssignedReviewer && w.report.LatestRevisionID != "" {
			out = append(out, "review")
		}
		if w.caps.Interactive && (w.caps.AssignedWriter || w.caps.AssignedReviewer) {
			out = append(out, "decide")
		}
	}
	return out
}

func (w *reportWorkspace) connectorEnabled(owner int64, id string) (bool, error) {
	var n int64
	err := w.tx.Model(&knowledgeConnectorRow{}).Where("id=? AND owner_user_id=? AND enabled=?", id, owner, true).Count(&n).Error
	return n == 1, err
}
func (w *reportWorkspace) bindings(active bool) ([]DocReportBinding, error) {
	var rows []DocReportBinding
	db := w.tx.Where("project_id=? AND (owner_user_id=? OR sharing='project')", w.project.ID, w.actor.ID)
	if active {
		db = db.Where("status='active' AND (report_id='' OR report_id=?)", w.report.ID)
	} else if w.report.ID != "" {
		db = db.Where("report_id='' OR report_id=?", w.report.ID)
	}
	if err := db.Order("created_at,id").Find(&rows).Error; err != nil {
		return nil, err
	}
	result := []DocReportBinding{}
	for _, b := range rows {
		if active {
			if b.Sharing == "project" && (!w.space.Settings.AllowSharedKnowledge || b.Mode != "allowlist" || b.ApprovedBy == 0) {
				continue
			}
			enabled, err := w.connectorEnabled(b.OwnerUserID, b.ConnectorID)
			if err != nil {
				return nil, err
			}
			if !w.project.HasMember(b.OwnerUserID) || !enabled {
				if err = w.tx.Model(&b).Updates(map[string]any{"status": "suspended", "row_version": b.RowVersion + 1}).Error; err != nil {
					return nil, err
				}
				if err = w.event("suspend_binding", b.ID, "active", "suspended"); err != nil {
					return nil, err
				}
				continue
			}
		}
		result = append(result, b)
	}
	return result, nil
}
func (w *reportWorkspace) knowledge(op string, q DocReportRequest) (any, error) {
	if op == "knowledge" {
		return w.bindings(false)
	}
	if op == "bind" {
		for _, id := range q.Sources {
			if len(id) > 512 {
				return nil, drError(400, "invalid_binding")
			}
		}
		ref := domain.KnowledgeRef{ConnectorID: q.ConnectorID, Mode: q.Mode, Sources: q.Sources}
		if domain.ValidateKnowledgeRefs([]domain.KnowledgeRef{ref}) != nil || len(ref.Sources) > 64 || len(ref.ConnectorID) > 64 {
			return nil, drError(400, "invalid_binding")
		}
		if q.Sharing == "" {
			q.Sharing = "personal"
		}
		if q.Sharing != "personal" && q.Sharing != "project" {
			return nil, drError(400, "invalid_binding")
		}
		if q.Sharing == "project" && (!w.actor.Interactive || !w.space.Settings.AllowSharedKnowledge || q.Mode != "allowlist") {
			return nil, drError(403, "shared_knowledge_disabled")
		}
		enabled, err := w.connectorEnabled(w.actor.ID, q.ConnectorID)
		if err != nil {
			return nil, err
		}
		if !enabled {
			return nil, gorm.ErrRecordNotFound
		}
		var row DocReportBinding
		err = w.tx.Where("project_id=? AND report_id=? AND connector_id=? AND owner_user_id=?", w.project.ID, w.report.ID, q.ConnectorID, w.actor.ID).Take(&row).Error
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, err
		}
		// A change to the scope always invalidates prior delegated approval.
		if row.ID == "" {
			row.ID = drID("kb")
		}
		row.RowVersion++
		row.ProjectID = w.project.ID
		row.ReportID = w.report.ID
		row.OwnerUserID = w.actor.ID
		row.ConnectorID = q.ConnectorID
		row.Mode = q.Mode
		row.Sources = q.Sources
		row.Sharing = q.Sharing
		row.Status = "active"
		row.ApprovedAt = nil
		row.ApprovedBy = 0
		if row.Sharing == "project" {
			row.Status = "pending_approval"
		}
		return &row, w.tx.Save(&row).Error
	}
	var b DocReportBinding
	if err := w.tx.Where("id=? AND project_id=?", q.ResourceID, w.project.ID).Take(&b).Error; err != nil {
		return nil, err
	}
	if op == "approve_binding" {
		if b.RowVersion != q.RowVersion {
			return nil, drConflict("binding_conflict", b.RowVersion)
		}
		if b.Sharing != "project" || b.Status != "pending_approval" || b.Mode != "allowlist" || !w.space.Settings.AllowSharedKnowledge || !w.project.HasMember(b.OwnerUserID) {
			return nil, drError(409, "invalid_binding")
		}
		enabled, err := w.connectorEnabled(b.OwnerUserID, b.ConnectorID)
		if err != nil {
			return nil, err
		}
		if !enabled {
			return nil, drError(409, "invalid_binding")
		}
		now := time.Now().UTC()
		b.ApprovedAt = &now
		b.ApprovedBy = w.actor.ID
		b.Status = "active"
	} else {
		if b.OwnerUserID != w.actor.ID && !(b.Sharing == "project" && w.caps.Admin) {
			return nil, drError(403, "forbidden")
		}
		b.Status = "revoked"
	}
	b.RowVersion++
	return &b, w.tx.Save(&b).Error
}
