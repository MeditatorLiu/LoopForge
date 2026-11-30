package repo

import (
	"slices"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"
)

func (w *reportWorkspace) editSections(op string, q DocReportRequest) (any, error) {
	if q.Heading != nil && utf8.RuneCountInString(*q.Heading) > 300 {
		return nil, drError(400, "heading_too_long")
	}
	if op == "section" {
		var section DocReportSection
		if err := w.tx.Where("report_id = ? AND section_id = ?", w.report.ID, q.SectionID).Take(&section).Error; err != nil {
			return nil, err
		}
		if section.Version != q.BaseVersion {
			return nil, drConflict("section_conflict", section)
		}
		if q.Heading != nil {
			section.Heading = *q.Heading
		}
		if q.Body != nil {
			section.Body = *q.Body
			if err := w.pruneCitations(section.SectionID, section.Body); err != nil {
				return nil, err
			}
		}
		section.Version++
		section.UpdatedBy = w.actor.ID
		section.LastEditSource = "human"
		section.UpdatedAt = time.Now().UTC()
		upd := w.tx.Model(&DocReportSection{}).Where("report_id = ? AND section_id = ? AND version = ?", w.report.ID, q.SectionID, q.BaseVersion).Select("heading", "body", "version", "updated_by", "last_edit_source", "updated_at").Updates(section)
		if upd.Error != nil {
			return nil, upd.Error
		}
		if upd.RowsAffected != 1 {
			return nil, drError(409, "section_conflict")
		}
		return section, w.tx.Model(&w.report).Update("updated_at", section.UpdatedAt).Error
	}
	if q.BaseStructureVersion != w.report.StructureVersion {
		return nil, drConflict("structure_conflict", w.report)
	}
	sections, err := w.sections()
	if err != nil {
		return nil, err
	}
	order := make([]string, len(sections))
	for i, s := range sections {
		order[i] = s.SectionID
	}
	switch op {
	case "add":
		at := len(order)
		if q.AfterSectionID != "" {
			idx := slices.Index(order, q.AfterSectionID)
			if idx < 0 {
				return nil, gorm.ErrRecordNotFound
			}
			at = idx + 1
		}
		section := DocReportSection{ReportID: w.report.ID, SectionID: drID("sec"), Version: 1, Heading: "新章节", LastEditSource: "human", UpdatedBy: w.actor.ID}
		if q.Heading != nil {
			section.Heading = *q.Heading
		}
		if q.Body != nil {
			section.Body = *q.Body
		}
		if err := w.tx.Create(&section).Error; err != nil {
			return nil, err
		}
		order = slices.Insert(order, at, section.SectionID)
	case "remove":
		i := slices.Index(order, q.SectionID)
		if i < 0 {
			return nil, gorm.ErrRecordNotFound
		}
		if sections[i].Version != q.BaseVersion {
			return nil, drConflict("section_conflict", sections[i])
		}
		if len(order) <= 1 {
			return nil, drError(409, "last_section")
		}
		if err := w.tx.Where("report_id = ? AND section_id = ?", w.report.ID, q.SectionID).Delete(&DocReportSection{}).Error; err != nil {
			return nil, err
		}
		if err := w.pruneCitations(q.SectionID, ""); err != nil {
			return nil, err
		}
		order = slices.Delete(order, i, i+1)
	case "order":
		if !slices.Equal(slices.Sorted(slices.Values(order)), slices.Sorted(slices.Values(q.Order))) {
			return nil, drError(400, "invalid_order")
		}
		order = q.Order
	}
	for i, id := range order {
		if err := w.tx.Model(&DocReportSection{}).Where("report_id = ? AND section_id = ?", w.report.ID, id).UpdateColumn("position", i).Error; err != nil {
			return nil, err
		}
	}
	w.report.StructureVersion++
	if err := w.tx.Save(&w.report).Error; err != nil {
		return nil, err
	}
	return w.detail()
}
