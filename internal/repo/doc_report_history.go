package repo

import (
	"maps"
	"slices"
	"strconv"
	"strings"
	"time"

	"agentflow/internal/docreport"
	"agentflow/internal/domain"

	"gorm.io/gorm"
)

type reportContent struct {
	Sections []domain.DocReportSectionContent `json:"sections"`
	Sources  map[string][]docreport.Source    `json:"sources,omitempty"`
}

type DocReportSnapshot struct {
	PipelineRunID string                           `json:"pipelineRunId,omitempty"`
	SignoffNote   string                           `json:"signoffNote,omitempty"`
	Provenance    map[string]any                   `json:"provenance,omitempty"`
	Sources       map[string][]docreport.Source    `json:"sources,omitempty"`
	ProjectID     string                           `json:"projectId"`
	Title         string                           `json:"title"`
	Label         string                           `json:"label"`
	Hash          string                           `json:"contentHash"`
	RevisionID    string                           `json:"revisionId"`
	Released      bool                             `json:"released"`
	CreatedAt     time.Time                        `json:"createdAt"`
	Writers       string                           `json:"writers"`
	Reviewers     string                           `json:"reviewers"`
	Sections      []domain.DocReportSectionContent `json:"sections"`
}

// Preserve participant order and the published display names even after renames.
func (w *reportWorkspace) snapshotCredits(s *DocReportSnapshot) error {
	ids := make([]int64, 0, len(w.participants))
	for _, p := range w.participants {
		ids = append(ids, p.UserID)
	}
	var users []struct {
		ID   int64
		Name string
	}
	if err := w.tx.Model(&userRow{}).Select("id, COALESCE(NULLIF(chinese_name,''),login_name) AS name").Where("id IN ?", ids).Scan(&users).Error; err != nil {
		return err
	}
	names := map[int64]string{}
	for _, u := range users {
		names[u.ID] = u.Name
	}
	credits := map[string][]string{}
	for _, p := range w.participants {
		name := names[p.UserID]
		if name == "" {
			name = "#" + strconv.FormatInt(p.UserID, 10)
		}
		credits[p.Role] = append(credits[p.Role], name)
	}
	s.Writers = strings.Join(credits["writer"], "、")
	s.Reviewers = strings.Join(credits["reviewer"], "、")
	return nil
}

func (w *reportWorkspace) snapshot(ref string) (DocReportSnapshot, error) {
	s := DocReportSnapshot{ProjectID: w.project.ID, Title: w.report.Title, Label: ref}
	if !docreport.ValidVersionRef(ref) {
		return s, drError(400, "invalid_version")
	}
	if ref == "draft" || strings.HasPrefix(ref, "rev") {
		if err := w.snapshotCredits(&s); err != nil {
			return s, err
		}
	}
	if ref == "draft" {
		rows, err := w.sections()
		if err != nil {
			return s, err
		}
		for _, r := range rows {
			s.Sections = append(s.Sections, domain.DocReportSectionContent{ID: r.SectionID, Heading: r.Heading, Body: r.Body})
		}
		s.CreatedAt = w.report.UpdatedAt
		s.Sources, err = w.citationSources(s.Sections)
		return s, err
	}
	db := w.tx.Where("report_id = ?", w.report.ID)
	if strings.HasPrefix(ref, "rev") {
		var r docReportRevision
		if err := db.Where("id=? OR label=?", ref, ref).Take(&r).Error; err != nil {
			return s, err
		}
		s.Title = r.Title
		if s.Title == "" {
			s.Title = "历史送审稿（原始标题未记录）"
		}
		s.RevisionID = r.ID
		s.Provenance = r.Provenance
		s.Label = r.Label
		s.Hash = r.ContentHash
		s.CreatedAt = r.CreatedAt
	} else {
		ref = strings.TrimSuffix(ref, ".0")
		var r docReportRelease
		if err := db.Where("id=? OR label=?", ref, ref).Take(&r).Error; err != nil {
			return s, err
		}
		s.RevisionID = r.SourceRevisionID
		s.Label = r.Label
		s.Released = true
		s.Hash = r.ContentHash
		s.CreatedAt = r.CreatedAt
		s.Title = r.Title
		s.Writers = r.Writers
		s.Reviewers = r.Reviewers
		if r.PipelineRunID != "" {
			s.PipelineRunID, s.SignoffNote = r.PipelineRunID, r.SignoffNote
			var source docReportRevision
			if err := w.tx.Select("provenance_json").Where("id=? AND report_id=? AND project_id=?", r.SourceRevisionID, r.ReportID, r.ProjectID).Take(&source).Error; err != nil {
				return s, err
			}
			s.Provenance = source.Provenance
		}
	}
	content, err := w.blobContent(s.Hash)
	s.Sections = content.Sections
	s.Sources = content.Sources
	return s, err
}

type DocReportComparison struct{ From, To DocReportSnapshot }

func (w *reportWorkspace) readHistory(op string, q DocReportRequest) (any, error) {
	db := w.tx.Where("report_id=?", w.report.ID)
	switch op {
	case "history":
		var revisions []docReportRevision
		var releases []docReportRelease
		var rounds []docReportReview
		if err := db.Session(&gorm.Session{}).Order("seq DESC").Find(&revisions).Error; err != nil {
			return nil, err
		}
		if err := db.Session(&gorm.Session{}).Order("major DESC,minor DESC").Find(&releases).Error; err != nil {
			return nil, err
		}
		if err := db.Session(&gorm.Session{}).Order("round DESC").Find(&rounds).Error; err != nil {
			return nil, err
		}
		ids := map[int64]bool{}
		for _, r := range revisions {
			ids[r.AuthorID] = true
		}
		for _, r := range releases {
			ids[r.ReleasedBy] = true
		}
		delete(ids, 0)
		if len(ids) > 0 {
			var people []struct {
				ID   int64
				Name string
			}
			if err := w.tx.Model(&userRow{}).Select("id,COALESCE(NULLIF(chinese_name,''),login_name) AS name").Where("id IN ?", slices.Collect(maps.Keys(ids))).Scan(&people).Error; err != nil {
				return nil, err
			}
			names := map[int64]string{}
			for _, u := range people {
				names[u.ID] = u.Name
			}
			for i := range revisions {
				revisions[i].AuthorName = names[revisions[i].AuthorID]
			}
			for i := range releases {
				releases[i].ReleasedByName = names[releases[i].ReleasedBy]
			}
		}
		return map[string]any{"revisions": revisions, "releases": releases, "rounds": rounds}, nil
	case "events":
		var rows []docReportEvent
		limit := q.Limit
		if limit <= 0 || limit > 200 {
			limit = 100
		}
		err := db.Where("id>?", q.After).Order("id").Limit(limit).Find(&rows).Error
		return rows, err
	case "diff":
		a, err := w.snapshot(q.From)
		if err != nil {
			return nil, err
		}
		b, err := w.snapshot(q.To)
		return DocReportComparison{From: a, To: b}, err
	}
	if op == "export" && q.Format == "docx" && (q.Ref == "draft" || strings.HasPrefix(q.Ref, "rev")) {
		return nil, drError(400, "word_release_required")
	}
	s, err := w.snapshot(q.Ref)
	if err != nil {
		return nil, err
	}
	if op == "snapshot" {
		return s, nil
	}
	if q.Format == "docx" && !s.Released {
		return nil, drError(400, "word_release_required")
	}
	if q.Format != "html" && q.Format != "md" && q.Format != "docx" {
		return nil, drError(400, "invalid_format")
	}
	if q.Format == "docx" {
		// Convert the authorized, frozen snapshot after this transaction closes.
		return s, nil
	}
	if err = w.event("export", s.Label, "", ""); err != nil {
		return nil, err
	}
	data, mime := docreport.ExportWithSources(s.Title, s.Label, s.CreatedAt, s.Writers, s.Reviewers, s.Released, s.Sections, q.Format, s.Sources)
	return DocReportDownload{Name: w.report.ID + "-" + s.Label + "." + q.Format, Mime: mime, Data: []byte(data)}, nil
}
