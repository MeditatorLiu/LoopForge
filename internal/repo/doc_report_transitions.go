package repo

import (
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"time"

	"agentflow/internal/docreport"
	"agentflow/internal/domain"

	"gorm.io/gorm"
)

var reportTransitions = []string{"submit", "withdraw", "claim", "unclaim", "complete_review", "return", "revise", "release", "start_draft", "archive", "unarchive"}

func isReportTransition(action string) bool { return slices.Contains(reportTransitions, action) }
func (w *reportWorkspace) loadRound() error {
	if w.report.LatestRevisionID == "" || w.pipeline != nil {
		return nil
	}
	return w.tx.Where("report_id=?", w.report.ID).Order("round DESC").Take(&w.round).Error
}
func (w *reportWorkspace) claimer() bool {
	return w.caps.AssignedReviewer && w.round.State == "claimed" && w.round.ReviewerID == w.actor.ID
}
func (w *reportWorkspace) transitionRole(action string) bool {
	switch action {
	case "submit", "release", "revise":
		return w.caps.AssignedWriter
	case "withdraw", "start_draft":
		return w.caps.AssignedWriter || w.caps.Admin
	case "claim":
		return w.caps.AssignedReviewer
	case "complete_review", "return":
		return w.caps.AssignedReviewer
	case "unclaim":
		return w.caps.AssignedReviewer || w.caps.Admin
	case "archive", "unarchive":
		return w.caps.Admin
	}
	return false
}
func (w *reportWorkspace) reviewActions() []string {
	actions := []string{}
	if w.report.State != "archived" && (w.caps.Writer || w.caps.Reviewer || w.caps.Admin) {
		actions = append(actions, "upload", "delete_material")
		if w.report.ID != "" {
			actions = append(actions, "comment", "comment_status")
		}
	}
	if w.report.State == "in_review" && w.claimer() {
		actions = append(actions, "edit")
	}
	if !w.caps.Interactive || w.report.ID == "" {
		return actions
	}
	for _, op := range reportTransitions[1:] {
		if !w.transitionRole(op) {
			continue
		}
		if _, ok := docreport.NextState(w.report.State, op, w.report.ArchivedFromState); !ok {
			continue
		}
		switch op {
		case "withdraw", "claim":
			if w.round.State != "open" || (op == "claim" && w.round.SubmittedBy == w.actor.ID && !w.space.Settings.AllowSelfReview) {
				continue
			}
		case "unclaim":
			if w.round.State != "claimed" || !(w.caps.Admin || w.claimer()) {
				continue
			}
		case "complete_review", "return":
			if !w.claimer() {
				continue
			}
		case "release":
			if w.report.State == "returned" && w.space.Settings.ReleaseRequiresReviewed {
				continue
			}
		}
		actions = append(actions, op)
	}
	return actions
}
func (w *reportWorkspace) transition(op string, q DocReportRequest) (any, error) {
	if q.ExpectedStateVersion != w.report.StateVersion {
		return nil, drConflict("state_conflict", w.report)
	}
	next, ok := docreport.NextState(w.report.State, op, w.report.ArchivedFromState)
	if !ok {
		return nil, drError(409, "invalid_transition")
	}
	now := time.Now().UTC()
	var err error
	switch op {
	case "submit":
		err = w.submit(q)
	case "withdraw":
		w.round.State = "withdrawn"
		w.round.DecidedAt = &now
		err = w.tx.Save(&w.round).Error
	case "claim":
		w.round.State = "claimed"
		w.round.ReviewerID = w.actor.ID
		w.round.ClaimedAt = &now
		err = w.tx.Save(&w.round).Error
	case "unclaim":
		w.round.State = "open"
		w.round.ReviewerID = 0
		w.round.ClaimedAt = nil
		err = w.tx.Save(&w.round).Error
	case "return", "complete_review":
		err = w.decideReview(op, q.Summary, now)
	case "release":
		err = w.release(q)
	case "start_draft":
		id := q.SeedReleaseID
		if id == "" {
			id = w.report.LatestReleaseID
		}
		err = w.seed(id)
		w.report.StructureVersion++
	case "archive":
		w.report.ArchivedFromState = w.report.State
	case "unarchive":
		w.report.ArchivedFromState = ""
	}
	if err != nil {
		return nil, err
	}
	w.report.State = next
	w.report.StateVersion++
	if err = w.tx.Save(&w.report).Error; err != nil {
		return nil, err
	}
	result, err := w.detail()
	if err != nil {
		return nil, err
	}
	raw, err := json.Marshal(result)
	if err != nil {
		return nil, err
	}
	rec := docReportReceipt{ActorID: w.actor.ID, IdemKey: q.IdempotencyKey, ScopeKey: w.report.ID + "/" + op, RequestHash: requestDigest(q), StatusCode: 200, ResponseJSON: string(raw)}
	if err = w.tx.Create(&rec).Error; errors.Is(err, gorm.ErrDuplicatedKey) {
		return nil, drError(409, "idempotency_key_reused")
	}
	return result, err
}
func (w *reportWorkspace) decideReview(op, summary string, now time.Time) error {
	if op == "return" && strings.TrimSpace(summary) == "" {
		var count int64
		if err := w.tx.Model(&docReportComment{}).Where("review_id=? AND status='open'", w.round.ID).Count(&count).Error; err != nil {
			return err
		}
		if count == 0 {
			return drError(400, "return_feedback_required")
		}
	}
	var submitted docReportRevision
	if err := w.tx.Where("id=? AND report_id=?", w.round.RevisionID, w.report.ID).Take(&submitted).Error; err != nil {
		return err
	}
	if _, err := w.blobSections(submitted.ContentHash); err != nil {
		return err
	}
	revised, err := w.freeze("reviewer_edit", w.round.ID, summary, submitted.ContentHash)
	if err != nil {
		return err
	}
	if revised != nil {
		w.round.EditRevisionID = revised.ID
	}
	w.round.State = "completed"
	if op == "return" {
		w.round.State = "returned"
	}
	w.round.Summary = summary
	w.round.DecidedAt = &now
	return w.tx.Save(&w.round).Error
}
func (w *reportWorkspace) release(q DocReportRequest) error {
	if q.ExpectedRevisionID == "" || w.report.LatestRevisionID != q.ExpectedRevisionID {
		return drConflict("revision_conflict", w.report)
	}
	major, minor, ok := docreport.NextReleaseVersion(w.report.ReleaseMajor, w.report.ReleaseMinor, q.Bump)
	if !ok {
		return drError(400, "invalid_bump")
	}
	var open int64
	if err := w.tx.Model(&docReportComment{}).Where("report_id=? AND status='open'", w.report.ID).Count(&open).Error; err != nil {
		return err
	}
	if q.ExpectedOpenComments != nil && *q.ExpectedOpenComments != open {
		return drConflict("comment_count_changed", open)
	}
	returned := w.report.State == "returned"
	if (returned || open > 0) && !q.AcknowledgeOpenComments {
		return drError(409, "acknowledgement_required")
	}
	snap, err := w.snapshot(q.ExpectedRevisionID)
	if err != nil {
		return err
	}
	bump := "major"
	if minor != 0 {
		bump = "minor"
	}
	release := docReportRelease{ID: drID("rel"), ProjectID: w.project.ID, ReportID: w.report.ID, Title: snap.Title, Writers: snap.Writers, Reviewers: snap.Reviewers, Major: major, Minor: minor, Label: docreport.FormatReleaseLabel(major, minor), Bump: bump, SourceRevisionID: q.ExpectedRevisionID, ContentHash: snap.Hash, ReleasedBy: w.actor.ID, Note: q.Note, ReleasedOverReturn: returned, OpenCommentsAtRelease: open}
	if w.pipeline != nil {
		release.PipelineRunID = w.pipeline.RunID
		release.SignoffNote = q.Note
	}
	if err = w.tx.Create(&release).Error; err != nil {
		return err
	}
	w.report.ReleaseMajor = major
	w.report.ReleaseMinor = minor
	w.report.LatestReleaseID = release.ID
	return nil
}
func (w *reportWorkspace) blobSections(hash string) ([]domain.DocReportSectionContent, error) {
	content, err := w.blobContent(hash)
	return content.Sections, err
}
func (w *reportWorkspace) blobContent(hash string) (reportContent, error) {
	var content reportContent
	var blob docReportBlob
	if err := w.tx.Where("hash=?", hash).Take(&blob).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return content, drError(500, "integrity_error")
		}
		return content, err
	}

	if digest(blob.Content) != hash || json.Unmarshal([]byte(blob.Content), &content) != nil || len(content.Sections) == 0 {
		return content, drError(500, "integrity_error")
	}
	return content, nil
}
func (w *reportWorkspace) startDraftFromRelease(id string) error {
	if err := w.seed(id); err != nil {
		return err
	}
	w.report.State = "drafting"
	w.report.StructureVersion++
	w.report.StateVersion++
	return nil
}

func (w *reportWorkspace) seed(id string) error {
	var release docReportRelease
	if err := w.tx.Where("id=? AND project_id=?", id, w.project.ID).Take(&release).Error; err != nil {
		return err
	}
	source, err := w.blobContent(release.ContentHash)
	if err != nil {
		return err
	}
	old, err := w.sections()
	if err != nil {
		return err
	}
	versions := map[string]int{}
	for _, s := range old {
		versions[s.SectionID] = s.Version
	}
	if err = w.tx.Where("report_id=?", w.report.ID).Delete(&DocReportSection{}).Error; err != nil {
		return err
	}
	if err = w.tx.Where("report_id=?", w.report.ID).Delete(&docReportCitation{}).Error; err != nil {
		return err
	}
	editSource := "seeded"
	if w.report.LatestReleaseID != "" {
		editSource = "reset"
	}
	for i, s := range source.Sections {
		sid, version := s.ID, versions[s.ID]+1
		// An absent ID on a continuing report may have outstanding old requests.
		if version == 1 && w.report.LatestReleaseID != "" {
			sid = drID("sec")
		}
		row := DocReportSection{ReportID: w.report.ID, SectionID: sid, Position: i, Heading: s.Heading, Body: s.Body, Version: version, UpdatedBy: w.actor.ID, LastEditSource: editSource}
		if err = w.tx.Create(&row).Error; err != nil {
			return err
		}
		for _, ref := range source.Sources[s.ID] {
			if err = w.putCitation(sid, ref); err != nil {
				return err
			}
		}
	}
	w.report.SeededFromReleaseID = id
	return nil
}
