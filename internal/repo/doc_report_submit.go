package repo

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"agentflow/internal/docreport"
	"agentflow/internal/domain"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func digest(s string) string                  { sum := sha256.Sum256([]byte(s)); return hex.EncodeToString(sum[:]) }
func requestDigest(q DocReportRequest) string { b, _ := json.Marshal(q); return digest(string(b)) }
func (w *reportWorkspace) replaySubmit(q DocReportRequest) (any, bool, error) {
	if strings.TrimSpace(q.IdempotencyKey) == "" || len(q.IdempotencyKey) > 80 {
		return nil, false, drError(400, "idempotency_key_required")
	}
	var receipt docReportReceipt
	err := w.tx.Where("actor_id = ? AND idem_key = ?", w.actor.ID, q.IdempotencyKey).Take(&receipt).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	if time.Since(receipt.CreatedAt) > 24*time.Hour {
		return nil, false, w.tx.Delete(&receipt).Error
	}
	if receipt.ScopeKey != w.report.ID+"/submit" || receipt.RequestHash != requestDigest(q) {
		return nil, false, drError(409, "idempotency_key_reused")
	}
	return json.RawMessage(receipt.ResponseJSON), true, nil
}
func (w *reportWorkspace) submit(q DocReportRequest) (any, error) {
	if w.report.StateVersion != q.ExpectedStateVersion {
		return nil, drConflict("state_conflict", w.report)
	}
	next, ok := docreport.NextState(w.report.State, "submit", "")
	if !ok {
		return nil, drError(409, "invalid_transition")
	}
	eligible := false
	for _, p := range w.participants {
		if p.Role == "reviewer" && w.granted(p.UserID, "reviewer") && (p.UserID != w.actor.ID || w.space.Settings.AllowSelfReview) {
			eligible = true
			break
		}
	}
	if !eligible {
		return nil, drError(409, "eligible_reviewer_required")
	}
	sections, err := w.sections()
	if err != nil {
		return nil, err
	}
	snapshot := struct {
		Sections []domain.DocReportSectionContent `json:"sections"`
	}{}
	nonempty := false
	for _, s := range sections {
		if strings.TrimSpace(s.Heading) == "" {
			return nil, drError(409, "empty_heading")
		}
		nonempty = nonempty || strings.TrimSpace(s.Body) != ""
		snapshot.Sections = append(snapshot.Sections, domain.DocReportSectionContent{ID: s.SectionID, Heading: s.Heading, Body: s.Body})
	}
	if !nonempty {
		return nil, drError(409, "empty_submission")
	}
	raw, err := json.Marshal(snapshot)
	if err != nil {
		return nil, err
	}
	blob := docReportBlob{Hash: digest(string(raw)), Content: string(raw), Size: len(raw)}
	if err = w.tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&blob).Error; err != nil {
		return nil, err
	}
	var roundNumber int
	if err = w.tx.Model(&docReportReview{}).Where("report_id = ?", w.report.ID).Select("COALESCE(MAX(round),0) + 1").Scan(&roundNumber).Error; err != nil {
		return nil, err
	}
	seq := w.report.LastRevisionSeq + 1
	rev := docReportRevision{ID: drID("rev"), ProjectID: w.project.ID, ReportID: w.report.ID, Seq: seq, Label: fmt.Sprintf("rev-%d", seq), Kind: "submission", ParentRevisionID: w.report.LatestRevisionID, ContentHash: blob.Hash, ReviewID: drID("review"), AuthorID: w.actor.ID, Note: q.Note}
	if err = w.tx.Create(&rev).Error; err != nil {
		return nil, err
	}
	round := docReportReview{ID: rev.ReviewID, ReportID: w.report.ID, Round: roundNumber, RevisionID: rev.ID, State: "open", SubmittedBy: w.actor.ID, OpenedAt: time.Now().UTC()}
	if err = w.tx.Create(&round).Error; err != nil {
		return nil, err
	}
	w.report.State = next
	w.report.StateVersion++
	w.report.LastRevisionSeq = seq
	w.report.LatestRevisionID = rev.ID
	if err = w.tx.Save(&w.report).Error; err != nil {
		return nil, err
	}
	response, err := w.detail()
	if err != nil {
		return nil, err
	}
	out, err := json.Marshal(response)
	if err != nil {
		return nil, err
	}
	receipt := docReportReceipt{ActorID: w.actor.ID, IdemKey: q.IdempotencyKey, ScopeKey: w.report.ID + "/submit", RequestHash: requestDigest(q), StatusCode: 200, ResponseJSON: string(out)}
	if err = w.tx.Create(&receipt).Error; errors.Is(err, gorm.ErrDuplicatedKey) {
		// Another report in another project may have won this actor's key
		// while this project was locked. Roll back the whole submission.
		return nil, drError(409, "idempotency_key_reused")
	}
	return response, err
}
