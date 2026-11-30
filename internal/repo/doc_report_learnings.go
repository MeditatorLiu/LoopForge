package repo

import (
	"encoding/json"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"agentflow/internal/docreport"
	"agentflow/internal/domain"
	"gorm.io/gorm"
)

func (w *reportWorkspace) listLearnings(q DocReportRequest) (any, error) {
	db := w.tx.Model(&DocReportLearning{})
	if q.IncludePlatform {
		db = db.Where("(project_id=? OR (scope='platform' AND status='approved'))", w.project.ID)
	} else {
		db = db.Where("project_id=?", w.project.ID)
	}
	if q.ReportID != "" {
		db = db.Where("(scope<>'report' OR scope_report_id=? OR report_id=?)", q.ReportID, q.ReportID)
	}
	for key, v := range map[string]string{"status": q.Status, "scope": q.Scope, "kind": q.Kind} {
		if v != "" {
			db = db.Where(key+"=?", v)
		}
	}
	rows := []DocReportLearning{}
	if err := db.Order("created_at DESC,id").Find(&rows).Error; err != nil {
		return nil, err
	}
	for i, l := range rows {
		if l.ProjectID != w.project.ID {
			// Only the explicitly approved reusable text crosses a project boundary.
			rows[i] = DocReportLearning{ID: l.ID, Title: l.Title, Kind: l.Kind, Body: l.Body, Description: l.Description, Status: l.Status, Audience: l.Audience, Scope: l.Scope, Version: l.Version, CatalogSkillID: l.CatalogSkillID}
		}
	}
	return rows, nil
}

func (w *reportWorkspace) promptLearnings(kind string) ([]docreport.Guidance, error) {
	audience := "writing"
	if kind == "review" {
		audience = "review"
	}
	var rows []DocReportLearning
	if err := w.tx.Where("status='approved' AND audience IN ? AND ((project_id=? AND (scope='project' OR (scope='report' AND scope_report_id=?))) OR scope='platform')", []string{audience, "both"}, w.project.ID, w.report.ID).Order("CASE scope WHEN 'report' THEN 0 WHEN 'project' THEN 1 ELSE 2 END,reviewed_at DESC,id").Find(&rows).Error; err != nil {
		return nil, err
	}
	items := []docreport.Guidance{}
	remaining := 8000
	counts := map[string]int{}
	for _, v := range rows {
		limit := 8
		if v.Kind == "skill" {
			limit = 4
		}
		if counts[v.Kind] >= limit {
			continue
		}
		item := docreport.Guidance{ID: v.ID, Kind: v.Kind, Title: v.Title, Body: v.Body}
		cost := utf8.RuneCountInString(item.Title + item.Body)
		if cost > remaining {
			continue
		}
		remaining -= cost
		counts[v.Kind]++
		items = append(items, item)
	}
	return items, nil
}
func (w *reportWorkspace) learningDecision(q DocReportRequest) (any, error) {
	var v DocReportLearning
	if err := w.tx.Where("id=? AND project_id=?", q.ResourceID, w.project.ID).Take(&v).Error; err != nil {
		return nil, err
	}
	if q.RowVersion != v.RowVersion {
		return nil, drConflict("learning_conflict", v.RowVersion)
	}
	if utf8.RuneCountInString(q.Note) > 2000 {
		return nil, drError(400, "invalid_learning")
	}
	if v.Scope == "platform" && !w.actor.PlatformAdmin {
		return nil, drError(403, "forbidden")
	}
	now := time.Now().UTC()
	switch q.Decision {
	case "reject":
		if v.Status != "proposed" {
			return nil, drError(409, "learning_conflict")
		}
		v.Status = "rejected"
	case "retire":
		if v.Status != "approved" {
			return nil, drError(409, "learning_conflict")
		}
		if err := w.retireLearning(&v, now, q.Note); err != nil {
			return nil, err
		}
		return &v, nil
	case "revise":
		if v.Status != "approved" {
			return nil, drError(409, "learning_conflict")
		}
		// Preserve an active version until its proposed replacement wins approval.
		prior := v.ID
		v.ID = drID("learn")
		v.SupersedesID = prior
		v.Version++
		v.Status = "proposed"
		v.RowVersion = 1
		v.CatalogSkillID = ""
		v.RetireHint = ""
		v.CreatedAt = now
		v.ReviewedAt = nil
		v.ReviewedBy = 0
		v.ReviewNote = q.Note
		if err := w.editLearning(&v, q); err != nil {
			return nil, err
		}
		return &v, w.tx.Create(&v).Error
	case "approve":
		if v.Status != "proposed" {
			return nil, drError(409, "learning_conflict")
		}
		if !slices.Contains([]string{"report", "project", "platform"}, q.Scope) || q.Audience == "" {
			return nil, drError(400, "confirm_learning_scope")
		}
		if q.Scope == "platform" && !w.actor.PlatformAdmin {
			return nil, drError(403, "forbidden")
		}
		if q.Scope == "platform" && !q.ConfirmNoConfidentialData {
			return nil, drError(400, "confirm_public_learning")
		}
		if err := w.editLearning(&v, q); err != nil {
			return nil, err
		}
		v.Scope = q.Scope
		v.ScopeReportID = ""
		if v.Scope == "report" {
			v.ScopeReportID = q.ScopeReportID
			if v.ScopeReportID == "" {
				v.ScopeReportID = v.ReportID
			}
			var found int64
			if err := w.tx.Model(&DocReport{}).Where("project_id=? AND id=?", w.project.ID, v.ScopeReportID).Count(&found).Error; err != nil {
				return nil, err
			}
			if found != 1 {
				return nil, gorm.ErrRecordNotFound
			}
		}
		if v.SupersedesID != "" {
			var old DocReportLearning
			if err := w.tx.Where("project_id=? AND id=?", v.ProjectID, v.SupersedesID).Take(&old).Error; err != nil {
				return nil, err
			}
			if old.Status != "approved" {
				return nil, drError(409, "learning_conflict")
			}
			if old.Scope == "platform" && !w.actor.PlatformAdmin {
				return nil, drError(403, "forbidden")
			}
			if err := w.retireLearning(&old, now, "已由新版替代"); err != nil {
				return nil, err
			}
			if err := w.event("retire_learning", old.ID, "approved", "retired"); err != nil {
				return nil, err
			}
		}
		if v.Scope == "platform" && v.Kind == "skill" {
			catalog := *w.catalog
			catalog.deps = &deps{DB: w.tx}
			v.CatalogSkillID = "docreport-" + strings.TrimPrefix(v.ID, "learn_")
			if err := domain.ValidateResourceID(v.CatalogSkillID); err != nil {
				return nil, err
			}
			skill := domain.SkillDefinition{ID: v.CatalogSkillID, Name: v.Title, Description: v.Description}
			if err := catalog.PutSkillSnapshot(skill, []SkillFileInput{{Path: "SKILL.md", Content: []byte(v.Body)}}, true); err != nil {
				return nil, err
			}
			if err := catalog.ShareSkill(skill.ID); err != nil {
				return nil, err
			}
		}
		v.Status = "approved"
	default:
		return nil, drError(400, "invalid_decision")
	}
	v.ReviewedBy = w.actor.ID
	v.ReviewedAt = &now
	v.ReviewNote = q.Note
	v.RowVersion++
	return &v, w.tx.Save(&v).Error
}
func (w *reportWorkspace) editLearning(v *DocReportLearning, q DocReportRequest) error {
	if q.Title != nil {
		v.Title = strings.TrimSpace(*q.Title)
	}
	if q.Description != nil {
		v.Description = strings.TrimSpace(*q.Description)
	}
	if q.Body != nil {
		v.Body = strings.TrimSpace(*q.Body)
	}
	if q.Audience != "" {
		v.Audience = q.Audience
	}
	if !docreport.ValidLearning(v.Kind, v.Title, v.Description, v.Body, v.Audience) {
		return drError(400, "invalid_learning")
	}
	return w.checkMaterialCopy(*v)
}
func (w *reportWorkspace) retireLearning(v *DocReportLearning, now time.Time, note string) error {
	if v.CatalogSkillID != "" {
		catalog := *w.catalog
		catalog.deps = &deps{DB: w.tx}
		skill, ok := catalog.Skill(v.CatalogSkillID)
		if !ok {
			return drError(409, "catalog_skill_missing")
		}
		skill.Description = "[已退役] " + skill.Description
		if err := catalog.PutSkill(skill); err != nil {
			return err
		}
	}
	v.Status = "retired"
	v.ReviewedAt = &now
	v.ReviewedBy = w.actor.ID
	v.ReviewNote = note
	v.RowVersion++
	return w.tx.Save(v).Error
}

func (w *reportWorkspace) checkGuides(kind string, ids []string) error {
	if len(ids) == 0 {
		return nil
	}
	audience := "writing"
	if kind == "review" {
		audience = "review"
	}
	var count int64
	err := w.tx.Model(&DocReportLearning{}).Where("id IN ? AND status='approved' AND audience IN ? AND ((project_id=? AND (scope='project' OR (scope='report' AND scope_report_id=?))) OR scope='platform')", ids, []string{audience, "both"}, w.project.ID, w.report.ID).Count(&count).Error
	if err != nil {
		return err
	}
	if int(count) != len(ids) {
		return drError(403, "ai_access_changed")
	}
	return nil
}
func (w *reportWorkspace) recordLearningDecision(v *DocReportLearning, q DocReportRequest) error {
	payload, err := json.Marshal(map[string]any{"previousId": q.ResourceID, "rowVersion": v.RowVersion, "scope": v.Scope, "scopeReportId": v.ScopeReportID, "audience": v.Audience, "sourceRun": v.OriginRunID, "version": v.Version, "note": q.Note, "confirmedPublic": q.ConfirmNoConfidentialData})
	if err != nil {
		return err
	}
	event := docReportEvent{ProjectID: w.project.ID, ReportID: v.ReportID, ActorID: w.actor.ID, Action: "learning_" + q.Decision, SubjectID: v.ID, ToState: v.Status, PayloadJSON: string(payload)}
	if q.Decision == "retire" {
		event.FromState = "approved"
	}
	return w.tx.Create(&event).Error
}
