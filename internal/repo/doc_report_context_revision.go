package repo

import (
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"time"

	"gorm.io/gorm"
)

func materialItem(kind string) bool {
	return kind == "material" || kind == "glossary" || kind == "template"
}

func (w *reportWorkspace) pendingContext(s reportContextSnapshot) ([]map[string]string, error) {
	var materials []docReportMaterial
	err := w.tx.Select("id,name,created_at,deleted_at").Where("project_id=? AND (report_id='' OR report_id=?)", w.project.ID, w.report.ID).Order("created_at,id").Find(&materials).Error
	if err != nil {
		return nil, err
	}
	selected := map[string]bool{}
	for _, i := range s.Items {
		if materialItem(i.Kind) {
			selected[i.ID] = true
		}
	}
	changes := []map[string]string{}
	for _, m := range materials {
		kind := ""
		if selected[m.ID] && m.DeletedAt != nil {
			kind = "material_removed"
		}
		if !selected[m.ID] && m.DeletedAt == nil && m.CreatedAt.After(s.CreatedAt) {
			kind = "material_added"
		}
		if kind != "" {
			changes = append(changes, map[string]string{"kind": kind, "id": m.ID, "title": m.Name})
		}
	}
	return changes, nil
}

// reviseContext never rebinds a live run. The old native run and its release
// keep C1. Admitting the successor reserves its new snapshot in one transaction.
func (w *reportWorkspace) reviseContext(q DocReportRequest) (any, error) {
	p := w.pipeline
	if p == nil {
		return nil, gorm.ErrRecordNotFound
	}
	if q.ReportPipelineRequest == nil || q.IdempotencyKey == "" || len(q.IdempotencyKey) > 80 {
		return nil, drError(400, "idempotency_key_required")
	}
	hash := requestDigest(q)
	scope := p.ReportID + "/pipeline_context"
	var rec docReportReceipt
	err := w.tx.Where("actor_id=? AND idem_key=?", w.actor.ID, q.IdempotencyKey).Take(&rec).Error
	if err == nil && time.Since(rec.CreatedAt) <= 24*time.Hour {
		if rec.ScopeKey != scope || rec.RequestHash != hash {
			return nil, drError(409, "idempotency_mismatch")
		}
		if rec.StatusCode == 102 {
			return nil, drError(409, "dispatch_in_progress")
		}
		return json.RawMessage(rec.ResponseJSON), nil
	}
	if err == nil {
		if err = w.tx.Delete(&rec).Error; err != nil {
			return nil, err
		}
	} else if !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	if q.BaseSnapshotID != p.ContextSnapshotID {
		return nil, drConflict("snapshot_conflict", p.ContextSnapshotID)
	}
	if !slices.Contains([]string{"organize", "outline", "draft"}, q.RerunFrom) {
		return nil, drError(422, "invalid_return")
	}
	run, err := w.reconcileRun()
	if err != nil {
		return nil, err
	}
	if run.Revision != q.ExpectedRunRevision {
		view, viewErr := w.pipelineView()
		if viewErr != nil {
			return nil, viewErr
		}
		return nil, drConflict("run_revision_conflict", view)
	}
	if p.Status != "released" || w.report.State != "released" || run.Status != "succeeded" {
		return nil, drError(409, "run_active")
	}
	var prior reportContextSnapshot
	if err = w.tx.Where("id=? AND report_id=? AND project_id=?", p.ContextSnapshotID, p.ReportID, p.ProjectID).Take(&prior).Error; err != nil {
		return nil, err
	}
	selected := map[string]bool{}
	for _, i := range prior.Items {
		if materialItem(i.Kind) {
			selected[i.ID] = true
		}
	}
	for _, change := range q.Remove {
		if change.Kind != "material" || !selected[change.ID] {
			return nil, drError(422, "invalid_material")
		}
		delete(selected, change.ID)
	}
	for _, change := range q.Add {
		if change.Kind != "material" || change.ID == "" || selected[change.ID] {
			return nil, drError(422, "invalid_material")
		}
		selected[change.ID] = true
	}
	q.MaterialIDs = nil
	for id := range selected {
		q.MaterialIDs = append(q.MaterialIDs, id)
	}
	q.Goal, q.Scope, q.Audience, q.Deadline = p.Brief.Goal, p.Brief.Scope, p.Brief.Audience, p.Brief.Deadline
	// Only inherit artifacts from this report's verified predecessor. Refresh
	// the citation identities from the new set of frozen material bytes.
	var inherited []reportContextInput
	for _, name := range []string{"gaps", "outline"} {
		if q.RerunFrom == "organize" || name == "outline" && q.RerunFrom != "draft" {
			continue
		}
		node := map[string]string{"gaps": "organize", "outline": "outline"}[name]
		a, err := w.artifact(run, node, name)
		if err != nil {
			return nil, err
		}
		inherited = append(inherited, reportContextInput{name, "上一轮 " + name, "handoff/" + name + ".json", a.Content, map[string]any{"runId": run.ID, "artifactId": a.ID, "artifactSha256": a.SHA256}})
	}
	if err = reopenReportIssue(w.tx, p.ProjectID, p.IssueID); err != nil {
		return nil, err
	}
	if err = w.startDraftFromRelease(w.report.LatestReleaseID); err != nil {
		return nil, err
	}
	if err = w.tx.Save(&w.report).Error; err != nil {
		return nil, err
	}
	if err = w.event("start_draft", w.report.LatestReleaseID, "released", "drafting"); err != nil {
		return nil, err
	}
	snap, err := w.freezeContext(q, prior.Seq+1, inherited...)
	if err != nil {
		return nil, err
	}
	ref := p.Definition.ReportContext
	if ref == nil {
		return nil, drError(500, "integrity_error")
	}
	ref.SnapshotID, ref.ManifestSHA256, ref.RerunFrom = snap.ID, snap.SHA256, q.RerunFrom
	definition, err := json.Marshal(p.Definition)
	if err != nil {
		return nil, err
	}
	p.DefinitionSHA256 = digest(string(definition))
	p.ContextSnapshotID = snap.ID
	p.LastArtifactID, p.LastArtifactSHA, p.SignEventID, p.RunID, p.Status = "", "", 0, "", "ready"
	q.ExpectedRowVersion = p.RowVersion
	ticket, err := w.reserveReportStart(q)
	if err != nil {
		return nil, err
	}
	err = w.tx.Create(&docReportReceipt{ActorID: w.actor.ID, IdemKey: q.IdempotencyKey, ScopeKey: scope, RequestHash: hash, StatusCode: 102, ResponseJSON: "{}"}).Error
	return ticket, err
}

type reportSourceIdentity struct {
	ID    string `json:"id"`
	Title string `json:"title"`
}

func contextSourceIDs(id, title, body string) []reportSourceIdentity {
	rows := []reportSourceIdentity{}
	for i, n := 0, len([]rune(body)); i < n; i += 1500 {
		rows = append(rows, reportSourceIdentity{fmt.Sprintf("%s_%d", id, i/1500+1), title})
	}
	return rows
}
