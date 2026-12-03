//go:build relay_test_adapter

package repo

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"agentflow/internal/domain"
	"gorm.io/gorm"
)

type TestRelayRepo struct{ *deps }
type relayStore struct{ *TestRelayRepo }

func newRelayStore(d *deps) relayStore { return relayStore{&TestRelayRepo{d}} }

type RelayContract struct {
	Path     string `json:"path"`
	Schema   string `json:"schema"`
	Required bool   `json:"required"`
}
type RelayInput struct {
	Path   string `json:"path"`
	SHA256 string `json:"sha256"`
	Bytes  int    `json:"bytes"`
}

type RelayGate struct {
	Required bool     `json:"required"`
	Allowed  []string `json:"allowedDecisions"`
}
type RelayEnvelope struct {
	ID             string          `json:"requestId"`
	RunID          string          `json:"runId"`
	NodeID         string          `json:"nodeId"`
	Attempt        int             `json:"attempt"`
	Generation     int             `json:"generation"`
	SessionID      string          `json:"sessionId"`
	SnapshotID     string          `json:"contextSnapshotId"`
	ManifestSHA    string          `json:"contextManifestSha256"`
	Role           string          `json:"role"`
	Prompt         string          `json:"prompt"`
	Inputs         []RelayInput    `json:"inputs"`
	Contract       []RelayContract `json:"contract"`
	Gate           RelayGate       `json:"gate"`
	Deadline       time.Time       `json:"deadline"`
	IdempotencyKey string          `json:"idempotencyKey"`
}

type RelayReply struct {
	IdempotencyKey string `json:"idempotencyKey"`
	Files          []struct {
		Path    string `json:"path"`
		Content string `json:"content"`
	} `json:"files"`
	Gate    domain.GateResult `json:"gate"`
	Code    string            `json:"code,omitempty"`
	Message string            `json:"message,omitempty"`
}

type testRelayRow struct {
	ID          string            `gorm:"size:64;primaryKey"`
	ProjectID   string            `gorm:"size:64;index:idx_test_relay_pending"`
	Status      string            `gorm:"size:24;index:idx_test_relay_pending"`
	RunID       string            `gorm:"size:64;index:idx_test_relay_run"`
	NodeID      string            `gorm:"size:64;index:idx_test_relay_run"`
	Envelope    RelayEnvelope     `gorm:"column:envelope_json;serializer:json;type:mediumtext"`
	InputBodies map[string]string `gorm:"column:inputs_json;serializer:json;type:longtext"`
	Reply       RelayReply        `gorm:"column:reply_json;serializer:json;type:mediumtext"`
	ReplyDigest string            `gorm:"size:64"`
	CreatedAt   time.Time
}

func (testRelayRow) TableName() string { return "test_ai_relay_requests" }
func (r *TestRelayRepo) InitRelay(project string) error {
	if !reportRelayEnabled(project) {
		return drError(404, "not_found")
	}
	return r.DB.AutoMigrate(&testRelayRow{})
}
func (r *TestRelayRepo) OpenRelay(ctx context.Context, project string, e RelayEnvelope, bodies map[string]string) (RelayEnvelope, error) {
	if !reportRelayEnabled(project) {
		return e, drError(404, "not_found")
	}
	e.ID = drID("req")
	e.SessionID = drID("session")
	e.IdempotencyKey = drID("reply")
	e.Deadline = time.Now().UTC().Add(20 * time.Minute)
	err := r.DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(&testRelayRow{}).Where("project_id=? AND run_id=? AND node_id=? AND status=?", project, e.RunID, e.NodeID, "pending").Update("status", "superseded").Error; err != nil {
			return err
		}
		return tx.Create(&testRelayRow{ID: e.ID, ProjectID: project, Status: "pending", RunID: e.RunID, NodeID: e.NodeID, Envelope: e, InputBodies: bodies}).Error
	})
	return e, err
}
func (r *TestRelayRepo) RelayPending(ctx context.Context, project string) ([]map[string]any, error) {
	if !reportRelayEnabled(project) {
		return nil, gorm.ErrRecordNotFound
	}
	var rows []testRelayRow
	if err := r.DB.WithContext(ctx).Select("envelope_json,created_at").Where("project_id=? AND status=?", project, "pending").Order("created_at").Find(&rows).Error; err != nil {
		return nil, err
	}
	out := []map[string]any{}
	for _, row := range rows {
		e := row.Envelope
		if time.Now().Before(e.Deadline) {
			out = append(out, map[string]any{"requestId": e.ID, "runId": e.RunID, "nodeId": e.NodeID, "attempt": e.Attempt, "role": e.Role, "deadline": e.Deadline, "createdAt": row.CreatedAt})
		}
	}
	return out, nil
}
func (r *TestRelayRepo) RelayRead(ctx context.Context, id, path string) (any, error) {
	var row testRelayRow
	// Inspect the project before loading either the prompt or frozen text.
	db := r.DB.WithContext(ctx)
	if err := db.Select("project_id").Where("id=?", id).Take(&row).Error; err != nil {
		return nil, err
	}
	if !reportRelayEnabled(row.ProjectID) {
		return nil, gorm.ErrRecordNotFound
	}
	cols := "envelope_json"
	if path != "" {
		cols = "inputs_json"
	}
	if err := db.Select(cols).Where("id=? AND project_id=?", id, row.ProjectID).Take(&row).Error; err != nil {
		return nil, err
	}
	if path == "" {
		return row.Envelope, nil
	}
	body, ok := row.InputBodies[path]
	if !ok {
		return nil, gorm.ErrRecordNotFound
	}
	return body, nil
}

func relayFileValid(c RelayContract, body string) bool {
	if len(body) == 0 || len(body) > 1<<20 || !utf8.ValidString(body) {
		return false
	}
	if !strings.HasSuffix(c.Path, ".json") {
		return true
	}
	var obj map[string]json.RawMessage
	if err := json.Unmarshal([]byte(body), &obj); err != nil || obj == nil {
		return false
	}
	key := map[string]string{"report/gaps.json": "gaps", "report/source-index.json": "sources", "report/outline.json": "sections", "report/draft.json": "sections"}[c.Path]
	if key != "" {
		var rows []map[string]any
		if json.Unmarshal(obj[key], &rows) != nil || rows == nil {
			return false
		}
		if c.Path == "report/draft.json" {
			var schema, snapshot, title string
			return json.Unmarshal(obj["schema"], &schema) == nil && schema == "loopforge.report.draft/v1" && json.Unmarshal(obj["contextSnapshotId"], &snapshot) == nil && snapshot != "" && json.Unmarshal(obj["title"], &title) == nil && title != "" && len(rows) > 0
		}
	}
	return true
}
func validateRelayReply(e RelayEnvelope, v RelayReply, fail bool) error {
	if fail {
		if v.Code == "" || len(v.Code) > 80 || len(v.Message) > 4000 {
			return drError(422, "invalid_failure")
		}
		return nil
	}
	if v.IdempotencyKey != e.IdempotencyKey {
		return drError(409, "idempotency_mismatch")
	}
	if !slices.Contains(e.Gate.Allowed, v.Gate.Decision) || strings.TrimSpace(v.Gate.Reason) == "" || len(v.Gate.Reason) > 4000 || len(v.Gate.Summary) > 4000 || len(v.Gate.ActionRequired) > 4000 || len(v.Gate.Findings) > 50 {
		return drError(422, "invalid_gate")
	}
	for _, f := range v.Gate.Findings {
		if !slices.Contains([]string{"blocker", "major", "minor"}, f.Severity) || f.Title == "" || len(f.Title) > 500 || len(f.Evidence) > 4000 {
			return drError(422, "invalid_gate")
		}
	}
	seen := map[string]bool{}
	total := 0
	for _, f := range v.Files {
		i := slices.IndexFunc(e.Contract, func(c RelayContract) bool { return c.Path == f.Path })
		if i < 0 || seen[f.Path] || !relayFileValid(e.Contract[i], f.Content) {
			return drError(422, "invalid_artifact")
		}
		seen[f.Path] = true
		total += len(f.Content)
	}
	if total > 4<<20 {
		return drError(422, "invalid_artifact")
	}
	if v.Gate.Decision == "pass" {
		for _, c := range e.Contract {
			if c.Required && !seen[c.Path] {
				return drError(422, "missing_artifact")
			}
		}
	}
	return nil
}
func (r *TestRelayRepo) ReplyRelay(ctx context.Context, id string, v RelayReply, fail bool) error {
	return r.DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var row testRelayRow
		if err := r.locking(tx).Omit("inputs_json").Where("id=?", id).Take(&row).Error; err != nil {
			return err
		}
		if !reportRelayEnabled(row.ProjectID) {
			return gorm.ErrRecordNotFound
		}
		raw, _ := json.Marshal(v)
		hash := digest(string(raw))
		if (row.Status == "answered" || row.Status == "failed") && row.ReplyDigest == hash {
			return nil
		}
		if row.Status != "pending" || !time.Now().Before(row.Envelope.Deadline) {
			return drError(409, "relay_request_superseded")
		}
		var run runRow
		if err := tx.Select("execution_generation,cancel_requested,pause_requested").Where("id=?", row.RunID).Take(&run).Error; err != nil {
			return err
		}
		if run.Generation != row.Envelope.Generation || run.CancelRequested || run.PauseRequested {
			return drError(409, "relay_request_superseded")
		}
		var n runNodeRow
		if err := tx.Where("run_id=? AND node_id=?", row.RunID, row.NodeID).Take(&n).Error; err != nil {
			return err
		}
		if n.Attempt != row.Envelope.Attempt || n.Status != "running" {
			return drError(409, "relay_request_superseded")
		}
		if err := validateRelayReply(row.Envelope, v, fail); err != nil {
			return err
		}
		status := "answered"
		if fail {
			status = "failed"
		}
		return tx.Model(&row).Updates(map[string]any{"status": status, "reply_json": string(raw), "reply_digest": hash}).Error
	})
}
func (r *TestRelayRepo) WaitRelay(ctx context.Context, project string, e RelayEnvelope) (RelayReply, error) {
	deadline, cancel := context.WithDeadline(ctx, e.Deadline)
	defer cancel()
	tick := time.NewTicker(250 * time.Millisecond)
	defer tick.Stop()
	defer r.DB.Model(&testRelayRow{}).Where("id=? AND status=?", e.ID, "pending").Update("status", "superseded")
	for {
		select {
		case <-deadline.Done():
			return RelayReply{}, deadline.Err()
		case <-tick.C:
			if !reportRelayEnabled(project) {
				return RelayReply{}, errors.New("executor_unavailable")
			}
			var row testRelayRow
			if err := r.DB.WithContext(deadline).Select("status,reply_json").Where("id=? AND project_id=?", e.ID, project).Take(&row).Error; err != nil {
				return RelayReply{}, err
			}
			switch row.Status {
			case "answered":
				return row.Reply, nil
			case "pending":
				continue
			case "failed":
				return RelayReply{}, errors.New(row.Reply.Code + ": " + row.Reply.Message)
			default:
				return RelayReply{}, errors.New("relay_request_superseded")
			}
		}
	}
}
