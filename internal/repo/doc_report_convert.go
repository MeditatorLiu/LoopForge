package repo

import (
	"encoding/json"
	"slices"
	"strings"
)

func (w *reportWorkspace) canRequestConversion() bool {
	return w.caps.Interactive && w.caps.Member && (w.caps.AssignedWriter || w.caps.Admin)
}

// Convert under the same project/report locks as manual review. The new issue,
// assignments, base, receipt and optional dispatch reservation commit together.
func (w *reportWorkspace) convertPipeline(q DocReportRequest) (any, error) {
	if q.ReportPipelineRequest == nil || strings.TrimSpace(q.Goal) == "" {
		return nil, drError(422, "invalid_task")
	}
	if q.IdempotencyKey == "" || len(q.IdempotencyKey) > 80 {
		return nil, drError(400, "idempotency_key_required")
	}
	scope := w.report.ID + "/pipeline_convert"
	hash := requestDigest(q)
	if replay, err := w.pipelineReceipt(scope, q.IdempotencyKey, hash); err != nil || replay != nil {
		return replay, err
	}
	if w.pipeline != nil {
		return nil, drError(409, "pipeline_exists")
	}
	switch w.report.State {
	case "drafting", "released":
	case "in_review", "reviewed", "returned":
		return nil, drError(409, "manual_review_in_progress")
	default:
		return nil, drError(409, "invalid_transition")
	}
	if w.round.State == "open" || w.round.State == "claimed" {
		return nil, drError(409, "manual_review_in_progress")
	}
	if q.ExpectedStateVersion != w.report.StateVersion {
		return nil, drConflict("state_conflict", w.report)
	}
	if q.ExpectedStructureVersion != w.report.StructureVersion {
		return nil, drConflict("structure_conflict", w.report)
	}
	if q.BaseRevisionID != w.report.LatestRevisionID {
		return nil, drConflict("draft_changed", w.report.LatestRevisionID)
	}
	if q.SeedReleaseID != "" && (w.report.State != "released" || q.SeedReleaseID != w.report.LatestReleaseID) {
		return nil, drError(409, "state_conflict")
	}

	cfg := w.pipelineConfig()
	if cfg.Gates.HumanReview && !slices.ContainsFunc(w.participants, func(p docReportParticipant) bool {
		return p.Role == "reviewer" && w.assigned(p.UserID, "reviewer") && (p.UserID != w.actor.ID || w.space.Settings.AllowSelfReview)
	}) {
		return nil, drError(422, "participants_required")
	}
	if len(q.SignerIDs) == 0 {
		return nil, drError(422, "participants_required")
	}
	for _, uid := range slices.Compact(slices.Sorted(slices.Values(q.SignerIDs))) {
		if !w.granted(uid, "signer") {
			return nil, drError(422, "invalid_participant")
		}
		if uid == w.actor.ID && !w.space.Settings.AllowSelfReview {
			return nil, drError(403, "self_signoff_forbidden")
		}
		if !w.assigned(uid, "signer") {
			if err := w.tx.Create(&docReportParticipant{ReportID: w.report.ID, Role: "signer", UserID: uid, AddedBy: w.actor.ID, AddedAt: w.tx.NowFunc().UTC()}).Error; err != nil {
				return nil, err
			}
		}
	}
	if err := w.loadParticipants(); err != nil {
		return nil, err
	}
	if w.report.State == "released" {
		if err := w.startDraftFromRelease(w.report.LatestReleaseID); err != nil {
			return nil, err
		}
		if err := w.tx.Save(&w.report).Error; err != nil {
			return nil, err
		}
		if err := w.event("start_draft", w.report.LatestReleaseID, "released", "drafting"); err != nil {
			return nil, err
		}
	}
	wf, err := w.taskDefinition(cfg)
	if err != nil {
		return nil, err
	}
	q.Origin = json.RawMessage(`{"kind":"report_page"}`)
	if err = w.initPipeline(q, cfg, wf); err != nil {
		return nil, err
	}
	var result any
	status := 201
	if q.Start && w.pipeline.Status == "ready" {
		q.ExpectedRowVersion = w.pipeline.RowVersion
		result, err = w.reserveReportStart(q)
		status = 102
	} else {
		result, err = w.pipelineView()
	}
	if err != nil {
		return nil, err
	}
	raw := []byte("{}")
	if status != 102 {
		raw, err = json.Marshal(result)
		if err != nil {
			return nil, err
		}
	}
	return result, w.tx.Create(&docReportReceipt{ActorID: w.actor.ID, IdemKey: q.IdempotencyKey, ScopeKey: scope, RequestHash: hash, StatusCode: status, ResponseJSON: string(raw)}).Error
}
