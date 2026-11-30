package repo

import (
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"agentflow/internal/docreport"
	"agentflow/internal/domain"
	"agentflow/internal/evolution"
	"gorm.io/gorm"
)

// Freeze the bounded cycle evidence before invoking any provider. Only IDs
// present in this bundle can be cited by the proposed learnings.
func (w *reportWorkspace) cycleEvidence(release docReportRelease) ([]docreport.CycleEvidence, error) {
	out := []docreport.CycleEvidence{}
	budget := 79998
	add := func(ref, kind, text string) {
		item := docreport.CycleEvidence{Ref: ref, Kind: kind, Text: docreport.Clip(text, 3500)}
		raw, _ := json.Marshal(item)
		cost := utf8.RuneCount(raw) + 1
		if cost <= budget {
			out = append(out, item)
			budget -= cost
		}
	}
	current, err := w.blobContent(release.ContentHash)
	if err != nil {
		return nil, err
	}
	add(release.ID, "release", release.Label+" · "+release.Title+" · "+release.ContentHash)
	start := w.report.CreatedAt
	var previous []docReportRelease
	if err = w.tx.Where("report_id=? AND (major<? OR (major=? AND minor<?))", w.report.ID, release.Major, release.Major, release.Minor).Order("major DESC,minor DESC").Limit(1).Find(&previous).Error; err != nil {
		return nil, err
	}
	// Sequence numbers and event IDs disambiguate releases written in the same millisecond.
	revisionSequence := func(id string) (int, error) {
		var rev docReportRevision
		err := w.tx.Select("seq").Where("report_id=? AND id=?", w.report.ID, id).Take(&rev).Error
		return rev.Seq, err
	}
	endSeq, err := revisionSequence(release.SourceRevisionID)
	if err != nil {
		return nil, err
	}
	startSeq := 0
	var last []domain.DocReportSectionContent
	if len(previous) > 0 {
		start = previous[0].CreatedAt
		startSeq, err = revisionSequence(previous[0].SourceRevisionID)
		if err != nil {
			return nil, err
		}
		last, err = w.blobSections(previous[0].ContentHash)
		if err != nil {
			return nil, err
		}
	}
	// Use per-revision events for seed ancestry; the working report may already
	// have been reseeded since the selected release.
	cycle := func(model any) *gorm.DB {
		return w.timeWindow(w.tx.Model(model).Where("report_id=?", w.report.ID), "created_at", start, release.CreatedAt)
	}
	var revs []docReportRevision
	cycleRevisions := w.tx.Model(&docReportRevision{}).Where("report_id=? AND seq>? AND seq<=?", w.report.ID, startSeq, endSeq)
	if err = cycleRevisions.Session(&gorm.Session{}).Order("seq").Find(&revs).Error; err != nil {
		return nil, err
	}
	for _, r := range revs {
		next, err := w.blobSections(r.ContentHash)
		if err != nil {
			return nil, err
		}
		add(r.ID, "revision", r.Label+" "+r.Kind+" "+revisionDelta(last, next))
		last = next
	}
	var rounds []docReportReview
	if err = w.tx.Where("report_id=? AND revision_id IN (?) AND decided_at IS NOT NULL", w.report.ID, cycleRevisions.Select("id")).Order("round").Find(&rounds).Error; err != nil {
		return nil, err
	}
	for _, r := range rounds {
		add(r.ID, "review", r.State+" "+r.Summary)
	}
	var comments []docReportComment
	if err = cycle(&docReportComment{}).Order("created_at,id").Find(&comments).Error; err != nil {
		return nil, err
	}
	for _, c := range comments {
		status := c.Status
		if c.ResolvedAt != nil && c.ResolvedAt.After(release.CreatedAt) {
			status = "open"
		}
		add(c.ID, "comment", status+" "+c.Body)
	}
	var suggestions []DocReportSuggestion
	if err = cycle(&DocReportSuggestion{}).Omit("reads", "evidence").Order("created_at,id").Find(&suggestions).Error; err != nil {
		return nil, err
	}
	// Include before/after text for the five largest human edits in the selected cycle.
	ranked := append([]DocReportSuggestion(nil), suggestions...)
	sort.SliceStable(ranked, func(i, j int) bool { return ranked[i].EditRatio > ranked[j].EditRatio })
	topEdits := map[string]bool{}
	for _, s := range ranked {
		if len(topEdits) == 5 || s.EditRatio <= 0 {
			break
		}
		if s.DecidedAt != nil && !s.DecidedAt.After(release.CreatedAt) {
			topEdits[s.ID] = true
		}
	}
	for _, s := range suggestions {
		if s.DecidedAt == nil || s.DecidedAt.After(release.CreatedAt) {
			continue
		}
		detail := fmt.Sprintf("%s %s edit_ratio=%.3f %s learnings=%v", s.Kind, s.Status, s.EditRatio, s.DismissReason, s.LearningIDs)
		if topEdits[s.ID] {
			detail += "\n原建议 " + docreport.Clip(s.Output.Text, 450) + "\n人工定稿 " + docreport.Clip(s.FinalText, 450)
		}
		add(s.ID, "suggestion", detail)
	}
	var events []docReportEvent
	releaseEvent := func(id string) (int64, error) {
		var event docReportEvent
		err := w.tx.Select("id").Where("report_id=? AND action='release' AND subject_id=?", w.report.ID, id).Order("id").Take(&event).Error
		return event.ID, err
	}
	endEvent, err := releaseEvent(release.ID)
	if err != nil {
		return nil, err
	}
	var priorEvent int64
	if len(previous) > 0 {
		priorEvent, err = releaseEvent(previous[0].ID)
		if err != nil {
			return nil, err
		}
	}
	if err = w.tx.Where("report_id=? AND id>? AND id<=?", w.report.ID, priorEvent, endEvent).Order("id").Find(&events).Error; err != nil {
		return nil, err
	}
	for _, v := range events {
		if v.Action == "create_seeded" || v.Action == "start_draft" {
			var seed docReportRelease
			if err = w.tx.Where("project_id=? AND id=?", w.project.ID, v.SubjectID).Take(&seed).Error; err != nil {
				return nil, err
			}
			initial, err := w.blobSections(seed.ContentHash)
			if err != nil {
				return nil, err
			}
			add(seed.ID, "seed_release", seed.Label+" "+revisionDelta(initial, current.Sections))
		}
		add("event-"+strconv.FormatInt(v.ID, 10), "event", v.Action+" "+v.FromState+" "+v.ToState+" "+v.SubjectID)
	}
	var learning []DocReportLearning
	if err = w.tx.Where("project_id=? AND (status='rejected' OR (status='approved' AND (scope<>'report' OR scope_report_id=?)))", w.project.ID, w.report.ID).Order("created_at DESC,id").Limit(24).Find(&learning).Error; err != nil {
		return nil, err
	}
	for _, v := range learning {
		if v.Status == "rejected" {
			add(v.ID, "avoid", "[avoid] "+v.Title+" "+v.ReviewNote)
		} else {
			add(v.ID, "active_learning", v.Title+" "+v.Description)
		}
	}
	return out, nil
}

func revisionDelta(old, next []domain.DocReportSectionContent) string {
	previous := map[string]domain.DocReportSectionContent{}
	for _, s := range old {
		previous[s.ID] = s
	}
	var lines []string
	add := func(id, heading, before, after string) {
		if before == after || len(lines) > 80 {
			return
		}
		diff := evolution.BuildAssetDiffFile("section", id, heading, docreport.Clip(before, 1800), docreport.Clip(after, 1800))
		if diff == nil {
			return
		}
		lines = append(lines, heading)
		for _, line := range diff.Lines {
			if line[0] != "ctx" {
				lines = append(lines, line[0]+" "+docreport.Clip(line[1], 500))
				if len(lines) > 80 {
					break
				}
			}
		}
	}
	for _, s := range next {
		p := previous[s.ID]
		add(s.ID, s.Heading, p.Heading+"\n"+p.Body, s.Heading+"\n"+s.Body)
		delete(previous, s.ID)
	}
	for _, p := range old {
		if _, ok := previous[p.ID]; ok {
			add(p.ID, p.Heading, p.Heading+"\n"+p.Body, "")
		}
	}
	return strings.Join(lines, "\n")
}

// SQLite preserves each input timestamp offset; compare instants, not the text
// of a local creation time with the text of an explicitly UTC review decision.
func (w *reportWorkspace) timeWindow(db *gorm.DB, column string, start, end time.Time) *gorm.DB {
	if db.Dialector.Name() == "sqlite" {
		return db.Where("julianday("+column+") BETWEEN julianday(?) AND julianday(?)", start, end)
	}
	return db.Where(column+" BETWEEN ? AND ?", start, end)
}
