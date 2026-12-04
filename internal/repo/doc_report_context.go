package repo

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"
	"strings"

	"agentflow/internal/domain"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type reportContextInput struct {
	id, title, path, body string
	auth                  map[string]any
}

func (w *reportWorkspace) freezeContext(q DocReportRequest, seq int, inherited ...reportContextInput) (reportContextSnapshot, error) {
	snap := reportContextSnapshot{ID: drID("ctx"), ProjectID: w.project.ID, ReportID: w.report.ID, Seq: seq, CreatedBy: w.actor.ID, Reason: q.Note}
	cfg := w.pipelineConfig()
	ids := slices.Compact(slices.Sorted(slices.Values(q.MaterialIDs)))
	if cfg.RequireMaterials && len(ids) == 0 {
		return snap, drError(422, "materials_required")
	}
	if len(q.KnowledgeBindingIDs) > 0 {
		return snap, drError(422, "knowledge_unavailable")
	}
	limits := cfg.ContextLimits
	add := func(kind, id, title, path, body string, auth map[string]any) error {
		item := reportSnapshotItem{Kind: kind, ID: id, Title: title, Path: path, SHA256: digest(body), Bytes: len(body), Authorization: auth}
		if len(body) > 1<<20 || len(snap.Items) >= limits.MaxItems || snap.Bytes+len(body) > limits.MaxBytes {
			largest := append(slices.Clone(snap.Items), item)
			slices.SortStableFunc(largest, func(a, b reportSnapshotItem) int { return b.Bytes - a.Bytes })
			return &DocReportError{Status: 422, Code: "context_too_large", Current: map[string]any{"largest": largest[:min(5, len(largest))]}}
		}
		blob := docReportBlob{Hash: item.SHA256, Content: body, Size: len(body)}
		if err := w.tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&blob).Error; err != nil {
			return err
		}
		snap.Items = append(snap.Items, item)
		snap.Bytes += len(body)
		return nil
	}
	brief := fmt.Sprintf("# %s\n\n目标：%s\n范围：%s\n读者：%s\n期限：%s\n", w.report.Title, q.Goal, q.Scope, q.Audience, q.Deadline)
	if err := add("brief", "brief", "目标与范围", "brief.md", brief, nil); err != nil {
		return snap, err
	}
	sections, err := w.sections()
	if err != nil {
		return snap, err
	}
	base, err := json.Marshal(map[string]any{"baseRevisionId": w.report.LatestRevisionID, "baseStructureVersion": w.report.StructureVersion, "sections": sections})
	if err != nil {
		return snap, err
	}
	if err := add("base", "base", "基准稿", "base/draft.json", string(base), nil); err != nil {
		return snap, err
	}
	var sourceIDs []reportSourceIdentity
	for _, id := range ids {
		var row docReportMaterial
		err := w.tx.Omit("content").Where("project_id=? AND (report_id='' OR report_id=?) AND id=? AND deleted_at IS NULL", w.project.ID, w.report.ID, id).Take(&row).Error
		if err != nil {
			return snap, err
		}
		if row.TextStatus != "ok" || strings.TrimSpace(row.TextContent) == "" {
			return snap, drError(422, "text_unsupported")
		}
		kind := "material"
		if row.Purpose == "glossary" || row.Purpose == "template" {
			kind = row.Purpose
		}
		if q.RerunFrom == "draft" || q.RerunFrom == "outline" {
			sourceIDs = append(sourceIDs, contextSourceIDs(id, row.Name, row.TextContent)...)
		}
		if err := add(kind, id, row.Name, "materials/"+id+".txt", row.TextContent, map[string]any{"source": "project_material", "originalSha256": row.SHA256}); err != nil {
			return snap, err
		}
	}
	if q.RerunFrom == "draft" || q.RerunFrom == "outline" {
		index, err := json.Marshal(map[string]any{"sources": sourceIDs})
		if err != nil {
			return snap, err
		}
		if err = add("handoff", "source-index", "本轮冻结资料引用目录", "handoff/source-index.json", string(index), map[string]any{"source": "snapshot_manifest"}); err != nil {
			return snap, err
		}
	}
	for _, item := range inherited {
		if err := add("handoff", item.id, item.title, item.path, item.body, item.auth); err != nil {
			return snap, err
		}
	}
	raw, err := json.Marshal(snap.Items)
	if err != nil {
		return snap, err
	}
	snap.SHA256 = digest(string(raw))
	return snap, w.tx.Create(&snap).Error
}

// ReportContextFiles resolves only immutable blobs listed by this exact report
// and project snapshot. The engine calls it during report dispatch.
func (r *DocReportsRepo) ReportContextFiles(ctx context.Context, ref domain.ReportContextRef) (map[string]string, error) {
	var snap reportContextSnapshot
	db := r.DB.WithContext(ctx)
	if err := db.Where("id=? AND project_id=? AND report_id=?", ref.SnapshotID, ref.ProjectID, ref.ReportID).Take(&snap).Error; err != nil {
		return nil, err
	}
	raw, err := json.Marshal(snap.Items)
	if err != nil {
		return nil, err
	}
	if digest(string(raw)) != snap.SHA256 || snap.SHA256 != ref.ManifestSHA256 {
		return nil, drError(500, "integrity_error")
	}
	files := map[string]string{"manifest.json": string(raw)}
	for _, item := range snap.Items {
		var b docReportBlob
		if err := db.Where("hash=?", item.SHA256).Take(&b).Error; err != nil {
			return nil, err
		}
		if len(b.Content) != item.Bytes || digest(b.Content) != item.SHA256 {
			return nil, drError(500, "integrity_error")
		}
		files[item.Path] = b.Content
	}
	return files, nil
}

func (w *reportWorkspace) snapshots(id string) (any, error) {
	list := []reportContextSnapshot{}
	db := w.tx.Where("project_id=? AND report_id=?", w.project.ID, w.report.ID)
	if id != "" {
		db = db.Where("id=?", id)
	}
	if err := db.Order("seq DESC").Find(&list).Error; err != nil {
		return nil, err
	}
	out := make([]map[string]any, 0, len(list))
	for _, s := range list {
		v := w.snapshotView(s)
		if id == "" {
			delete(v, "items")
		}
		out = append(out, v)
	}
	if id == "" {
		return out, nil
	}
	if len(out) != 1 {
		return nil, gorm.ErrRecordNotFound
	}
	return out[0], nil
}
func (w *reportWorkspace) snapshotView(s reportContextSnapshot) map[string]any {
	return map[string]any{"id": s.ID, "seq": s.Seq, "sha256": s.SHA256, "createdAt": s.CreatedAt, "createdBy": w.person(s.CreatedBy), "itemCount": len(s.Items), "bytes": s.Bytes, "reason": s.Reason, "items": s.Items}
}
