package repo

import (
	"context"
	"errors"
	"slices"
	"strings"
	"time"

	"agentflow/internal/docreport"
	"gorm.io/gorm"
)

func (w *reportWorkspace) rsi(op string, q DocReportRequest) (any, error) {
	switch op {
	case "rsi":
		return w.queueRSI(q)
	case "rsi_finish":
		return w.finishRSI(q)
	case "learnings":
		return w.listLearnings(q)
	case "learning_decision":
		return w.learningDecision(q)
	}
	if err := w.expireRSI(); err != nil {
		return nil, err
	}
	var rows []DocReportRSIRun
	err := w.tx.Where("report_id=?", w.report.ID).Order("created_at DESC,id").Find(&rows).Error
	return rows, err
}
func (w *reportWorkspace) expireRSI() error {
	now := time.Now().UTC()
	return w.tx.Model(&DocReportRSIRun{}).Where("report_id=? AND status IN ? AND expires_at<=?", w.report.ID, []string{"queued", "running"}, now).Updates(map[string]any{"status": "failed", "error": "ai_expired", "finished_at": now}).Error
}
func (w *reportWorkspace) tokenUsage(model any, since time.Time) (int64, error) {
	var used int64
	db := w.tx.Model(model).Where("project_id=?", w.project.ID)
	if db.Dialector.Name() == "sqlite" {
		db = db.Where("julianday(created_at)>=julianday(?)", since)
	} else {
		db = db.Where("created_at>=?", since)
	}
	err := db.Select("COALESCE(SUM(tokens_in+tokens_out),0)").Scan(&used).Error
	return used, err
}
func (w *reportWorkspace) spaceBudget(now time.Time) error {
	limit := w.space.Settings.AIDailyTokenLimit
	if limit <= 0 {
		return nil
	}
	day := now.UTC().Truncate(24 * time.Hour)
	ai, err := w.tokenUsage(&DocReportSuggestion{}, day)
	if err != nil {
		return err
	}
	rsi, err := w.tokenUsage(&DocReportRSIRun{}, day)
	if err != nil {
		return err
	}
	if ai+rsi >= limit {
		return drError(429, "ai_daily_limit_exceeded")
	}
	return nil
}
func (w *reportWorkspace) rsiBudget(now time.Time) error {
	if err := w.spaceBudget(now); err != nil {
		return err
	}
	cfg := w.project.EvolutionBudget
	if cfg == nil {
		return nil
	}
	// Reuse replay usage accounting with the same transaction as the report budget.
	runs := *w.runs
	runs.deps = &deps{DB: w.tx}
	day := now.UTC().Truncate(24 * time.Hour)
	for _, bound := range []struct {
		start time.Time
		limit int64
	}{{day, cfg.DailyTokenLimit}, {time.Date(day.Year(), day.Month(), 1, 0, 0, 0, 0, time.UTC), cfg.MonthlyTokenLimit}} {
		if bound.limit <= 0 {
			continue
		}
		replay, err := runs.EvolutionReplayTokensSince(w.project.ID, bound.start)
		if err != nil {
			return err
		}
		rsi, err := w.tokenUsage(&DocReportRSIRun{}, bound.start)
		if err != nil {
			return err
		}
		if replay+rsi >= bound.limit {
			return drError(409, "rsi_budget_exceeded")
		}
	}
	return nil
}
func (w *reportWorkspace) queueRSI(q DocReportRequest) (any, error) {
	rel, err := w.rsiRelease(q.Ref)
	if err != nil {
		return nil, err
	}
	if err := w.expireRSI(); err != nil {
		return nil, err
	}
	var previous []DocReportRSIRun
	if err := w.tx.Select("attempt,status").Where("report_id=? AND release_id=?", w.report.ID, rel.ID).Order("attempt DESC").Limit(1).Find(&previous).Error; err != nil {
		return nil, err
	}
	attempt := 1
	if len(previous) > 0 {
		if previous[0].Status == "queued" || previous[0].Status == "running" {
			return nil, drError(409, "rsi_active")
		}
		attempt = previous[0].Attempt + 1
	}
	now := time.Now().UTC()
	if err := w.rsiBudget(now); err != nil {
		return nil, err
	}
	evidence, err := w.cycleEvidence(rel)
	if err != nil {
		return nil, err
	}
	row := DocReportRSIRun{ID: drID("rsi"), ReportID: w.report.ID, ProjectID: w.project.ID, ReleaseID: rel.ID, ReleaseLabel: rel.Label, Attempt: attempt, Status: "queued", TriggeredBy: w.actor.ID, Model: q.Model, Evidence: evidence, ExpiresAt: now.Add(5 * time.Minute)}
	return &row, w.tx.Create(&row).Error
}
func (r *DocReportsRepo) StartRSI(ctx context.Context, id string) bool {
	res := r.DB.WithContext(ctx).Model(&DocReportRSIRun{}).Where("id=? AND status='queued' AND expires_at>?", id, time.Now().UTC()).Update("status", "running")
	return res.Error == nil && res.RowsAffected == 1
}
func (r *DocReportsRepo) FinishRSI(ctx context.Context, actor DocReportActor, row DocReportRSIRun, output *docreport.RSIOutput) error {
	if row.Error == "" {
		_, err := r.DocReportOperation(ctx, actor, "rsi_finish", DocReportRequest{ReportID: row.ReportID, rsiRun: &row, rsiOutput: output})
		if err == nil {
			return nil
		}
		var problem *DocReportError
		switch {
		case errors.Is(err, gorm.ErrRecordNotFound):
			row.Error = "ai_access_changed"
		case errors.As(err, &problem):
			row.Error = problem.Code
		default:
			row.Error = "ai_failed"
		}
	}
	db := r.DB.WithContext(ctx).Model(&DocReportRSIRun{}).Where("id=?", row.ID)
	res := db.Session(&gorm.Session{}).Where("status IN ?", []string{"running", "queued"}).Updates(map[string]any{"status": "failed", "error": row.Error, "tokens_in": row.TokensIn, "tokens_out": row.TokensOut, "finished_at": time.Now().UTC()})
	if res.Error != nil || res.RowsAffected > 0 {
		return res.Error
	}
	// A reader may already have marked a timed-out job as failed.
	return db.Where("status='failed' AND error='ai_expired' AND tokens_in=0 AND tokens_out=0").Updates(map[string]any{"tokens_in": row.TokensIn, "tokens_out": row.TokensOut}).Error
}
func (w *reportWorkspace) finishRSI(q DocReportRequest) (any, error) {
	row := q.rsiRun
	out := q.rsiOutput
	if w.space.Settings.AIEnabled != nil && !*w.space.Settings.AIEnabled {
		return nil, drError(409, "ai_disabled")
	}
	now := time.Now().UTC()
	res := w.tx.Model(&DocReportRSIRun{}).Where("id=? AND report_id=? AND triggered_by=? AND status='running' AND expires_at>?", row.ID, w.report.ID, w.actor.ID, now).Updates(map[string]any{"status": "proposed", "tokens_in": row.TokensIn, "tokens_out": row.TokensOut, "finished_at": now})
	if res.Error != nil {
		return nil, res.Error
	}
	if res.RowsAffected != 1 {
		return nil, drError(409, "ai_expired")
	}
	for _, group := range []struct {
		kind  string
		items []docreport.LearningCandidate
	}{{"experience", out.Experiences}, {"skill", out.Skills}} {
		for _, c := range group.items {
			v := DocReportLearning{ID: drID("learn"), ProjectID: w.project.ID, ReportID: w.report.ID, OriginRunID: row.ID, Kind: group.kind, Title: c.Title, Description: c.Description, Body: c.Body, Rationale: c.Rationale, EvidenceRefs: c.EvidenceRefs, Status: "proposed", Scope: "report", ScopeReportID: w.report.ID, Audience: c.Audience, Version: 1, RowVersion: 1}
			if c.SuggestedScope == "project" {
				v.Scope = "project"
				v.ScopeReportID = ""
			}
			if err := w.checkMaterialCopy(v); err != nil {
				return nil, err
			}
			if err := w.tx.Create(&v).Error; err != nil {
				return nil, err
			}
		}
	}
	for _, hint := range out.Retire {
		if err := w.checkMaterialCopy(DocReportLearning{Rationale: hint.Reason}); err != nil {
			return nil, err
		}
		if err := w.tx.Model(&DocReportLearning{}).Where("id=? AND project_id=? AND status='approved'", hint.LearningID, w.project.ID).Updates(map[string]any{"retire_hint": hint.Reason, "row_version": gorm.Expr("row_version+1")}).Error; err != nil {
			return nil, err
		}
	}
	return row, nil
}
func (w *reportWorkspace) checkMaterialCopy(v DocReportLearning) error {
	fields := []string{v.Title, v.Description, v.Body, v.Rationale}
	if !slices.ContainsFunc(fields, func(s string) bool { return len([]rune(s)) > 200 }) {
		return nil
	}
	matches := docreport.MaterialCopyChecker(fields)
	rows, err := w.tx.Model(&docReportMaterial{}).Select("text_content").Where("project_id=? AND text_content IS NOT NULL", w.project.ID).Rows()
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var text string
		if err := rows.Scan(&text); err != nil {
			return err
		}
		if matches(text) {
			return drError(400, "material_overlap")
		}
	}
	return rows.Err()
}

func (w *reportWorkspace) rsiRelease(ref string) (docReportRelease, error) {
	var rel docReportRelease
	if w.space.Settings.AIEnabled != nil && !*w.space.Settings.AIEnabled {
		return rel, drError(409, "ai_disabled")
	}
	ref = strings.TrimSuffix(ref, ".0")
	err := w.tx.Where("report_id=? AND (id=? OR label=?)", w.report.ID, ref, ref).Take(&rel).Error
	return rel, err
}
