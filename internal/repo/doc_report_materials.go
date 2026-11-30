package repo

import (
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"

	"agentflow/internal/docreport"

	"gorm.io/gorm"
)

const MaxReportUpload = 15 << 20

type DocReportUpload struct {
	Name, Mime string
	Content    []byte
}
type DocReportDownload struct {
	Name, Mime string
	Data       []byte
}

func (w *reportWorkspace) materials(op string, q DocReportRequest) (any, error) {
	scope := w.tx.Model(&docReportMaterial{}).Where("project_id=?", w.project.ID)
	switch op {
	case "materials":
		if w.report.ID != "" {
			scope = scope.Where("report_id='' OR report_id=?", w.report.ID)
		}
		var rows []docReportMaterial
		err := scope.Omit("content", "text_content").Where("deleted_at IS NULL").Order("created_at DESC,id").Find(&rows).Error
		return rows, err
	case "upload":
		f := q.Upload
		if f == nil || f.Name == "" || utf8.RuneCountInString(f.Name) > 255 || filepath.Base(f.Name) != f.Name || strings.ContainsAny(f.Name, "\\\r\n\x00") {
			return nil, drError(400, "invalid_file")
		}
		limit := w.space.Settings.MaxMaterialBytes
		if limit == 0 {
			limit = 10 << 20
		}
		size := int64(len(f.Content))
		if size > limit || size > MaxReportUpload {
			return nil, drError(413, "file_too_large")
		}
		quota := w.space.Settings.MaxProjectMaterialBytes
		if quota == 0 {
			quota = 500 << 20
		}
		var used int64
		if err := scope.Where("purged_at IS NULL").Select("COALESCE(SUM(size),0)").Scan(&used).Error; err != nil {
			return nil, err
		}
		if size > quota-used {
			return nil, drError(409, "project_quota_exceeded")
		}
		text, status := docreport.ExtractMaterial(f.Name, f.Mime, f.Content)
		row := docReportMaterial{ID: drID("mat"), ProjectID: w.project.ID, ReportID: w.report.ID, Name: f.Name, Mime: f.Mime, Size: size, SHA256: digest(string(f.Content)), Content: f.Content, TextContent: text, TextStatus: status, UploadedBy: w.actor.ID}
		return &row, w.tx.Create(&row).Error
	}
	var row docReportMaterial
	query := scope.Where("id=?", q.ResourceID)
	if op == "delete_material" {
		query = query.Omit("content", "text_content")
	}
	if err := query.Take(&row).Error; err != nil {
		return nil, err
	}
	if op == "download" {
		if row.DeletedAt != nil {
			return nil, gorm.ErrRecordNotFound
		}
		if q.Format == "text" {
			if row.TextStatus == "unsupported" {
				return nil, drError(422, "text_unsupported")
			}
			return DocReportDownload{Name: row.Name + ".txt", Mime: "text/plain; charset=utf-8", Data: []byte(row.TextContent)}, nil
		}
		if q.Format != "" && q.Format != "raw" {
			return nil, drError(400, "invalid_format")
		}
		if digest(string(row.Content)) != row.SHA256 {
			return nil, drError(500, "integrity_error")
		}
		return DocReportDownload{Name: row.Name, Mime: "application/octet-stream", Data: row.Content}, nil
	}
	if !w.caps.Admin && row.UploadedBy != w.actor.ID {
		return nil, drError(403, "forbidden")
	}
	if q.Purge && !(w.caps.Admin && w.actor.Interactive) {
		return nil, drError(403, "forbidden")
	}
	now := time.Now().UTC()
	upd := map[string]any{}
	if row.DeletedAt == nil {
		upd["deleted_at"] = now
		upd["deleted_by"] = w.actor.ID
	}
	if q.Purge {
		upd["purged_at"] = now
		upd["content"] = nil
		upd["text_content"] = ""
	}
	if len(upd) > 0 {
		if err := w.tx.Model(&row).Updates(upd).Error; err != nil {
			return nil, err
		}
	}
	return map[string]any{"id": row.ID, "deleted": true, "purged": q.Purge || row.PurgedAt != nil}, nil
}
