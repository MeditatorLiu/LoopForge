package repo

import (
	"strings"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"
)

func (w *reportWorkspace) comments(op string, q DocReportRequest) (any, error) {
	db := w.tx.Where("report_id=?", w.report.ID)
	ref := ""
	if q.RevisionRef != "" && q.RevisionRef != "draft" {
		snap, err := w.snapshot(q.RevisionRef)
		if err != nil {
			return nil, err
		}
		ref = snap.RevisionID
	}
	if op == "comments" {
		if q.Status != "" {
			db = db.Where("status=?", q.Status)
		}
		if q.RevisionRef != "" {
			db = db.Where("revision_id=?", ref)
		}
		var rows []docReportComment
		err := db.Order("created_at,id").Find(&rows).Error
		return rows, err
	}
	if op == "comment" {
		if q.Body == nil || strings.TrimSpace(*q.Body) == "" || utf8.RuneCountInString(*q.Body) > 16000 || utf8.RuneCountInString(q.Quote) > 1000 {
			return nil, drError(400, "invalid_comment")
		}
		if q.ParentID != "" {
			var parent docReportComment
			if err := db.Where("id=?", q.ParentID).Take(&parent).Error; err != nil {
				return nil, err
			}
		}
		if q.SectionID != "" {
			lookup := q.RevisionRef
			if lookup == "" {
				lookup = "draft"
			}
			snap, err := w.snapshot(lookup)
			if err != nil {
				return nil, err
			}
			found := false
			for _, s := range snap.Sections {
				if s.ID == q.SectionID {
					found = true
					break
				}
			}
			if !found {
				return nil, gorm.ErrRecordNotFound
			}
		}
		row := docReportComment{ID: drID("comment"), ProjectID: w.project.ID, ReportID: w.report.ID, RevisionID: ref, SectionID: q.SectionID, ParentID: q.ParentID, Body: strings.TrimSpace(*q.Body), Quote: q.Quote, AuthorID: w.actor.ID, Status: "open", RowVersion: 1}
		if w.report.State == "in_review" && w.claimer() && (ref == "" || ref == w.round.RevisionID || ref == w.round.EditRevisionID) {
			row.ReviewID = w.round.ID
		}
		return &row, w.tx.Create(&row).Error
	}
	var row docReportComment
	if err := db.Where("id=?", q.ResourceID).Take(&row).Error; err != nil {
		return nil, err
	}
	if !w.caps.Admin && !w.caps.AssignedWriter && !w.caps.AssignedReviewer && row.AuthorID != w.actor.ID {
		return nil, drError(403, "forbidden")
	}
	if q.RowVersion != row.RowVersion {
		return nil, drConflict("comment_conflict", row)
	}
	if q.Status != "open" && q.Status != "resolved" {
		return nil, drError(400, "invalid_status")
	}
	row.Status = q.Status
	row.RowVersion++
	row.ResolvedBy = 0
	row.ResolvedAt = nil
	if q.Status == "resolved" {
		now := time.Now().UTC()
		row.ResolvedAt = &now
		row.ResolvedBy = w.actor.ID
	}
	return &row, w.tx.Save(&row).Error
}
