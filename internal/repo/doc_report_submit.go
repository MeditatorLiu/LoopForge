package repo

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"agentflow/internal/domain"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func digest(s string) string                  { sum := sha256.Sum256([]byte(s)); return hex.EncodeToString(sum[:]) }
func requestDigest(q DocReportRequest) string { b, _ := json.Marshal(q); return digest(string(b)) }
func (w *reportWorkspace) replayAction(action string, q DocReportRequest) (any, bool, error) {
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
	if receipt.ScopeKey != w.report.ID+"/"+action || receipt.RequestHash != requestDigest(q) {
		return nil, false, drError(409, "idempotency_key_reused")
	}
	return json.RawMessage(receipt.ResponseJSON), true, nil
}
func (w *reportWorkspace) submit(q DocReportRequest) error {
	eligible := false
	for _, p := range w.participants {
		if p.Role == "reviewer" && w.granted(p.UserID, "reviewer") && (p.UserID != w.actor.ID || w.space.Settings.AllowSelfReview) {
			eligible = true
			break
		}
	}
	if !eligible {
		return drError(409, "eligible_reviewer_required")
	}
	var roundNumber int
	if err := w.tx.Model(&docReportReview{}).Where("report_id = ?", w.report.ID).Select("COALESCE(MAX(round),0) + 1").Scan(&roundNumber).Error; err != nil {
		return err
	}
	reviewID := drID("review")
	rev, err := w.freeze("submission", reviewID, q.Note, "")
	if err != nil {
		return err
	}
	round := docReportReview{ID: rev.ReviewID, ReportID: w.report.ID, Round: roundNumber, RevisionID: rev.ID, State: "open", SubmittedBy: w.actor.ID, OpenedAt: time.Now().UTC()}
	if err = w.tx.Create(&round).Error; err != nil {
		return err
	}
	w.round = round
	return nil
}
func (w *reportWorkspace) freeze(kind, reviewID, note, originalHash string) (*docReportRevision, error) {
	sections, err := w.sections()
	if err != nil {
		return nil, err
	}
	var snapshot reportContent
	nonempty := false
	for _, s := range sections {
		if kind != "edit" && strings.TrimSpace(s.Heading) == "" {
			return nil, drError(409, "empty_heading")
		}
		nonempty = nonempty || strings.TrimSpace(s.Body) != ""
		snapshot.Sections = append(snapshot.Sections, domain.DocReportSectionContent{ID: s.SectionID, Heading: s.Heading, Body: s.Body})
	}
	if !nonempty && kind != "edit" {
		return nil, drError(409, "empty_submission")
	}
	snapshot.Sources, err = w.citationSources(snapshot.Sections)
	if err != nil {
		return nil, err
	}
	raw, err := json.Marshal(snapshot)
	if err != nil {
		return nil, err
	}
	blob := docReportBlob{Hash: digest(string(raw)), Content: string(raw), Size: len(raw)}
	if kind == "reviewer_edit" && blob.Hash == originalHash {
		return nil, nil
	}
	if err = w.tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&blob).Error; err != nil {
		return nil, err
	}
	seq := w.report.LastRevisionSeq + 1
	rev := docReportRevision{Title: w.report.Title, ID: drID("rev"), ProjectID: w.project.ID, ReportID: w.report.ID, Seq: seq, Label: fmt.Sprintf("rev-%d", seq), Kind: kind, ParentRevisionID: w.report.LatestRevisionID, ContentHash: blob.Hash, ReviewID: reviewID, AuthorID: w.actor.ID, Note: note}
	if err = w.tx.Create(&rev).Error; err != nil {
		return nil, err
	}
	w.report.LastRevisionSeq = seq
	w.report.LatestRevisionID = rev.ID
	return &rev, nil
}
