package repo

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"agentflow/internal/docreport"
	"agentflow/internal/domain"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func (w *reportWorkspace) ai(op string, q DocReportRequest) (any, error) {
	if op == "write" || op == "review" {
		return w.queueAI(op, q)
	}
	scope := w.tx.Model(&DocReportSuggestion{}).Where("report_id=?", w.report.ID)
	if q.ResourceID != "" {
		scope = scope.Where("id=?", q.ResourceID)
	}
	if err := scope.Session(&gorm.Session{}).Where("status IN ? AND expires_at<=?", []string{"running", "queued"}, time.Now().UTC()).Updates(map[string]any{"status": "failed", "error": "ai_expired"}).Error; err != nil {
		return nil, err
	}
	if op == "suggestions" {
		var rows []DocReportSuggestion
		if q.Status != "" {
			scope = scope.Where("status=?", q.Status)
		}
		err := scope.Order("created_at DESC,id").Find(&rows).Error
		return rows, err
	}
	var row DocReportSuggestion
	if err := scope.Take(&row).Error; err != nil {
		return nil, err
	}
	if op == "suggestion" {
		return &row, nil
	}
	return w.decideAI(&row, q)
}

func (w *reportWorkspace) queueAI(kind string, q DocReportRequest) (any, error) {
	if len(q.MaterialIDs) > 16 || utf8.RuneCountInString(q.Instruction) > 4000 || utf8.RuneCountInString(q.Focus) > 4000 || len(q.Model) > 128 {
		return nil, drError(400, "invalid_ai_request")
	}
	now := time.Now().UTC()
	if cap := w.space.Settings.AIDailyTokenLimit; cap > 0 {
		var used int64
		if err := w.tx.Model(&DocReportSuggestion{}).Where("project_id=? AND created_at>=?", w.project.ID, now.Truncate(24*time.Hour)).Select("COALESCE(SUM(tokens_in+tokens_out),0)").Scan(&used).Error; err != nil {
			return nil, err
		}
		if used >= cap {
			return nil, drError(429, "ai_daily_limit_exceeded")
		}
	}
	row := DocReportSuggestion{ID: drID("suggest"), ProjectID: w.project.ID, ReportID: w.report.ID, RequestedBy: w.actor.ID, Kind: kind, Model: q.Model, Mode: q.Mode, Instruction: q.Instruction, MaterialIDs: q.MaterialIDs, Status: "queued", ExpiresAt: now.Add(5 * time.Minute)}
	ref := "draft"
	if kind == "review" {
		ref = q.RevisionRef
		if ref == "draft" || ref == "" {
			return nil, drError(400, "frozen_revision_required")
		}
		row.Instruction = q.Focus
	} else if !slices.Contains([]string{"draft", "expand", "rewrite", "summarize"}, q.Mode) {
		return nil, drError(400, "invalid_ai_request")
	}
	snap, err := w.snapshot(ref)
	if err != nil {
		return nil, err
	}
	job := DocReportJob{Input: docreport.AIContext{Title: snap.Title, Mode: q.Mode, Outline: snap.Sections, Instruction: row.Instruction}}
	if kind == "write" {
		var sec DocReportSection
		if err = w.tx.Where("report_id=? AND section_id=?", w.report.ID, q.SectionID).Take(&sec).Error; err != nil {
			return nil, err
		}
		row.SectionID = sec.SectionID
		row.BaseSectionVersion = sec.Version
		job.Input.Target = domain.DocReportSectionContent{ID: sec.SectionID, Heading: sec.Heading, Body: sec.Body}
	} else {
		row.RevisionRef = snap.RevisionID
		var rev docReportRevision
		if err = w.tx.Where("report_id=? AND id=?", w.report.ID, row.RevisionRef).Take(&rev).Error; err != nil {
			return nil, err
		}
		if rev.ParentRevisionID != "" {
			prev, err := w.snapshot(rev.ParentRevisionID)
			if err != nil {
				return nil, err
			}
			job.Input.Previous = prev.Sections
		}
	}
	comments := w.tx.Model(&docReportComment{}).Where("report_id=? AND status='open'", w.report.ID)
	if row.SectionID != "" {
		comments = comments.Where("section_id=?", row.SectionID)
	}
	if err = comments.Order("created_at DESC,id").Limit(20).Pluck("body", &job.Input.Comments).Error; err != nil {
		return nil, err
	}
	if err = w.aiSources(&job, q); err != nil {
		return nil, err
	}
	if q.UseKnowledge {
		job.Bindings, err = w.bindings(true)
		if err != nil {
			return nil, err
		}
		job.Bindings = job.Bindings[:min(len(job.Bindings), 4)]
	}
	if err = w.tx.Create(&row).Error; err != nil {
		return nil, err
	}
	job.Suggestion = row
	return &job, nil
}
func (w *reportWorkspace) aiSources(job *DocReportJob, q DocReportRequest) error {
	scoreText := docreport.RankQuery(job.Input.Instruction + " " + job.Input.Target.Heading)
	type candidate struct {
		source docreport.Source
		score  int
	}
	var chunks []candidate
	for _, id := range q.MaterialIDs {
		var m docReportMaterial
		if err := w.tx.Omit("content").Where("id=? AND project_id=? AND (report_id='' OR report_id=?) AND deleted_at IS NULL", id, w.project.ID, w.report.ID).Take(&m).Error; err != nil {
			return err
		}
		if m.TextStatus == "unsupported" {
			return drError(422, "text_unsupported")
		}
		text := []rune(m.TextContent)
		for off := 0; off < len(text); off += 1500 {
			part := string(text[off:min(len(text), off+1500)])
			score := scoreText(part)
			chunks = append(chunks, candidate{docreport.Source{Kind: "material", Marker: fmt.Sprintf("%s_%d", id, off/1500+1), Ref: id, Title: m.Name, Text: part}, score})
		}
	}
	slices.SortStableFunc(chunks, func(a, b candidate) int { return b.score - a.score })
	for _, v := range chunks[:min(8, len(chunks))] {
		job.Input.Sources = append(job.Input.Sources, v.source)
	}
	var releases []docReportRelease
	if err := w.tx.Where("project_id=?", w.project.ID).Order("created_at DESC,id").Limit(8).Find(&releases).Error; err != nil {
		return err
	}
	var prior []candidate
	for _, r := range releases {
		sections, err := w.blobSections(r.ContentHash)
		if err != nil {
			return err
		}
		for i, s := range sections {
			if strings.TrimSpace(s.Body) == "" {
				continue
			}
			source := docreport.Source{Marker: fmt.Sprintf("%s_%d", r.ID, i+1), Kind: "release", Ref: r.ID, Title: r.Title + " " + r.Label + " · " + s.Heading, Text: docreport.Clip(s.Body, 1500)}
			prior = append(prior, candidate{source, scoreText(source.Title + " " + source.Text)})
		}
	}
	slices.SortStableFunc(prior, func(a, b candidate) int { return b.score - a.score })
	for _, v := range prior[:min(3, len(prior))] {
		job.Input.Sources = append(job.Input.Sources, v.source)
	}
	return nil
}

// No database transaction spans a model invocation or a connector request.
func (r *DocReportsRepo) StartReportJob(ctx context.Context, id string) bool {
	result := r.DB.WithContext(ctx).Model(&DocReportSuggestion{}).Where("id=? AND status='queued' AND expires_at>?", id, time.Now().UTC()).Update("status", "running")
	return result.Error == nil && result.RowsAffected == 1
}

// Publish takes the same project lock as a role or binding change. A failure
// records the accounting and error only, so a revoked job cannot publish output.
func (r *DocReportsRepo) FinishReportJob(ctx context.Context, actor DocReportActor, job DocReportJob) error {
	row := job.Suggestion
	if row.Status == "pending" {
		_, err := r.DocReportOperation(ctx, actor, "publish_ai", DocReportRequest{ReportID: row.ReportID, completedJob: &job})
		if err == nil {
			return nil
		}
		var problem *DocReportError
		switch {
		case errors.Is(err, gorm.ErrRecordNotFound):
			row.Error = "ai_access_changed"
		case errors.As(err, &problem) && problem.Code == "ai_expired":
			row.Error = "ai_expired"
		case errors.As(err, &problem):
			row.Error = "ai_access_changed"
		default:
			return err
		}
	}
	return r.DB.WithContext(ctx).Model(&DocReportSuggestion{}).Where("id=? AND status='running'", row.ID).Updates(map[string]any{"status": "failed", "error": row.Error, "tokens_in": row.TokensIn, "tokens_out": row.TokensOut, "prompt_hash": row.PromptHash}).Error
}
func (w *reportWorkspace) publishAI(job *DocReportJob) error {
	row := &job.Suggestion
	if len(job.Bindings) > 0 {
		allowed, err := w.bindings(true)
		if err != nil {
			return err
		}
		for _, b := range job.Bindings {
			if !slices.ContainsFunc(allowed, func(v DocReportBinding) bool { return v.ID == b.ID && v.RowVersion == b.RowVersion }) {
				return drError(403, "ai_access_changed")
			}
		}
	}
	result := w.tx.Model(&DocReportSuggestion{}).Where("id=? AND report_id=? AND requested_by=? AND status='running' AND expires_at>?", row.ID, w.report.ID, w.actor.ID, time.Now().UTC()).Select("status", "model", "output", "prompt_hash", "reads", "evidence", "error", "tokens_in", "tokens_out").Updates(row)
	if result.Error == nil && result.RowsAffected != 1 {
		return drError(409, "ai_expired")
	}
	return result.Error
}
func (w *reportWorkspace) decideAI(row *DocReportSuggestion, q DocReportRequest) (any, error) {
	if row.RequestedBy != w.actor.ID {
		return nil, drError(403, "forbidden")
	}
	if !slices.Contains(w.actions(), row.Kind) {
		return nil, drError(403, "forbidden")
	}
	if row.Status != "pending" {
		return nil, drError(409, "suggestion_decided")
	}
	now := time.Now().UTC()
	row.DecidedAt = &now
	if q.Decision == "dismiss" {
		row.Status = "dismissed"
		row.DismissReason = docreport.Clip(q.Reason, 2000)
	} else if q.Decision == "accept" {
		if row.Kind == "write" {
			if err := w.acceptText(row, q); err != nil {
				return nil, err
			}
		} else {
			if err := w.acceptReview(row, q); err != nil {
				return nil, err
			}
		}
		row.Status = "accepted"
	} else {
		return nil, drError(400, "invalid_decision")
	}
	return row, w.tx.Save(row).Error
}
func (w *reportWorkspace) acceptText(row *DocReportSuggestion, q DocReportRequest) error {
	final := row.Output.Text
	if q.FinalText != nil {
		final = *q.FinalText
	}
	if strings.TrimSpace(final) == "" || len(final) > 240000 || !slices.Contains([]string{"", "replace_section", "append"}, q.Placement) {
		return drError(400, "invalid_decision")
	}
	var sec DocReportSection
	if err := w.tx.Where("report_id=? AND section_id=?", row.ReportID, row.SectionID).Take(&sec).Error; err != nil {
		return err
	}
	if q.BaseVersion != row.BaseSectionVersion || sec.Version != row.BaseSectionVersion {
		return drConflict("section_conflict", sec)
	}
	var previous []docReportCitation
	if err := w.tx.Where("report_id=? AND section_id=?", row.ReportID, row.SectionID).Find(&previous).Error; err != nil {
		return err
	}
	known := slices.Clone(row.Evidence)
	for _, ref := range previous {
		known = append(known, ref.Source)
	}
	clean, _, _ := docreport.FilterCitations(final, known)
	if strings.TrimSpace(clean) == "" {
		return drError(400, "invalid_decision")
	}
	row.FinalText = clean
	row.EditRatio = docreport.EditRatio(row.Output.Text, clean)
	body := clean
	if q.Placement == "append" && sec.Body != "" {
		body = sec.Body + "\n\n" + clean
	}
	if _, err := w.editSections("section", DocReportRequest{SectionID: sec.SectionID, BaseVersion: sec.Version, Body: &body}); err != nil {
		return err
	}
	source := "ai_accepted"
	if clean != row.Output.Text {
		source = "ai_edited"
	}
	if err := w.tx.Model(&sec).Update("last_edit_source", source).Error; err != nil {
		return err
	}
	_, sources, _ := docreport.FilterCitations(body, known)
	active := map[string]bool{}
	for _, s := range sources {
		active[s.Marker] = true
		if err := w.putCitation(row.SectionID, s); err != nil {
			return err
		}
	}
	for owner, reads := range row.Reads {
		for i := range reads {
			for j := range reads[i].Evidences {
				ev := &reads[i].Evidences[j]
				ev.Cited = active[ev.ID]
				if ev.Cited {
					reads[i].Cited = true
					row.CitationWritebackPending = true
				}
			}
		}
		row.Reads[owner] = reads
	}
	return nil
}
func (w *reportWorkspace) acceptReview(row *DocReportSuggestion, q DocReportRequest) error {
	if len(q.CommentIndexes) == 0 {
		return drError(400, "select_comments")
	}
	seen := map[int]bool{}
	for _, idx := range q.CommentIndexes {
		if idx < 0 || idx >= len(row.Output.Comments) || seen[idx] {
			return drError(400, "invalid_decision")
		}
		seen[idx] = true
		c := row.Output.Comments[idx]
		body := c.Body
		if edit, ok := q.CommentEdits[idx]; ok {
			body = edit
		}
		out, err := w.comments("comment", DocReportRequest{SectionID: c.SectionID, RevisionRef: row.RevisionRef, Quote: c.Quote, Body: &body})
		if err != nil {
			return err
		}
		if err = w.tx.Model(out).Update("source", "ai_accepted").Error; err != nil {
			return err
		}
	}
	return nil
}

func (w *reportWorkspace) putCitation(section string, s docreport.Source) error {
	s.Text = ""
	row := docReportCitation{ReportID: w.report.ID, SectionID: section, Marker: s.Marker, Source: s, AddedBy: w.actor.ID}
	return w.tx.Clauses(clause.OnConflict{UpdateAll: true}).Create(&row).Error
}
func (w *reportWorkspace) citationSources(sections []domain.DocReportSectionContent) (map[string][]docreport.Source, error) {
	var rows []docReportCitation
	if err := w.tx.Where("report_id=?", w.report.ID).Order("section_id,marker").Find(&rows).Error; err != nil {
		return nil, err
	}
	refs := map[string][]docreport.Source{}
	for _, r := range rows {
		refs[r.SectionID] = append(refs[r.SectionID], r.Source)
	}
	result := map[string][]docreport.Source{}
	for _, s := range sections {
		if len(refs[s.ID]) == 0 {
			continue
		}
		_, used, _ := docreport.FilterCitations(s.Body, refs[s.ID])
		if len(used) > 0 {
			result[s.ID] = used
		}
	}
	return result, nil
}
func (w *reportWorkspace) pruneCitations(section, body string) error {
	var rows []docReportCitation
	if err := w.tx.Where("report_id=? AND section_id=?", w.report.ID, section).Find(&rows).Error; err != nil {
		return err
	}
	if len(rows) == 0 {
		return nil
	}
	var known []docreport.Source
	for _, r := range rows {
		known = append(known, r.Source)
	}
	_, used, _ := docreport.FilterCitations(body, known)
	ids := []string{}
	for _, s := range used {
		ids = append(ids, s.Marker)
	}
	db := w.tx.Where("report_id=? AND section_id=?", w.report.ID, section)
	if len(ids) > 0 {
		db = db.Where("marker NOT IN ?", ids)
	}
	return db.Delete(&docReportCitation{}).Error
}

// Idempotent usage counters are retried on the next authorized suggestion read.
func (r *DocReportsRepo) ReportCitationWritebackDone(ctx context.Context, id string) error {
	return r.DB.WithContext(ctx).Model(&DocReportSuggestion{}).Where("id=? AND status='accepted' AND citation_writeback_pending=?", id, true).Update("citation_writeback_pending", false).Error
}
