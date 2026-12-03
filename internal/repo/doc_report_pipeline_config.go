package repo

import (
	"cmp"
	"encoding/json"
	"slices"
	"strings"
	"time"

	"agentflow/internal/domain"
)

type reportMaterialChange struct {
	Kind string `json:"kind"`
	ID   string `json:"id"`
}
type reportMergeChoice struct {
	SectionID string `json:"sectionId"`
	Keep      string `json:"keep"`
}
type ReportPipelineRequest struct {
	Sections                 []reportMergeChoice        `json:"sections,omitempty"`
	ReleaseID                string                     `json:"releaseId"`
	DecisionEventID          int64                      `json:"decisionEventId"`
	BaseRevisionID           string                     `json:"baseRevisionId"`
	BaseSnapshotID           string                     `json:"baseSnapshotId"`
	RerunFrom                string                     `json:"rerunFrom"`
	Add                      []reportMaterialChange     `json:"add"`
	Remove                   []reportMaterialChange     `json:"remove"`
	ExpectedRowVersion       int                        `json:"expectedRowVersion"`
	ExpectedRunRevision      int                        `json:"expectedRunRevision"`
	ExpectedAttempt          int                        `json:"expectedAttempt"`
	ExpectedStructureVersion int                        `json:"expectedStructureVersion"`
	ExpectedDraftRevisionID  string                     `json:"expectedDraftRevisionId"`
	DecisionID               string                     `json:"decisionId"`
	Gate                     string                     `json:"gate"`
	Action                   string                     `json:"action"`
	NodeID                   string                     `json:"nodeId"`
	TargetNodeID             string                     `json:"targetNodeId"`
	Goal                     string                     `json:"goal"`
	Deadline                 string                     `json:"deadline"`
	KnowledgeBindingIDs      []string                   `json:"knowledgeBindingIds"`
	WriterIDs                []int64                    `json:"writerIds"`
	ReviewerIDs              []int64                    `json:"reviewerIds"`
	SignerIDs                []int64                    `json:"signerIds"`
	Start                    bool                       `json:"start"`
	Origin                   json.RawMessage            `json:"origin"`
	WriterExecutor           domain.ReportExecutorPin   `json:"writerExecutor"`
	ReviewerExecutor         domain.ReportExecutorPin   `json:"reviewerExecutor"`
	Gates                    domain.ReportGates         `json:"gates"`
	RequireMaterials         *bool                      `json:"requireMaterials"`
	ContextLimits            domain.ReportContextLimits `json:"contextLimits"`
}

func (w *reportWorkspace) pipelineConfig() domain.ReportPipelineConfig {
	if cfg := w.space.Settings.Pipeline; cfg != nil {
		return *cfg
	}
	return domain.ReportPipelineConfig{
		WriterExecutor:   domain.ReportExecutorPin{ExecutorID: "codex"},
		ReviewerExecutor: domain.ReportExecutorPin{ExecutorID: "claude-code"},
		RequireMaterials: true, ContextLimits: domain.ReportContextLimits{MaxBytes: 8 << 20, MaxItems: 200},
	}
}

type reportExecutorOption struct {
	ID          string `json:"executorId"`
	Label       string `json:"label"`
	IsTestRelay bool   `json:"isTestRelay"`
}

func reportExecutorOptions(projectID string) []reportExecutorOption {
	var out []reportExecutorOption
	for _, ex := range BuiltInExecutors() {
		out = append(out, reportExecutorOption{ID: ex.ID, Label: ex.Name})
	}
	if reportRelayEnabled(projectID) {
		out = append(out, reportExecutorOption{ID: "relay-test", Label: "测试中继（非模型）", IsTestRelay: true})
	}
	return out
}

func (w *reportWorkspace) configView() any {
	return struct {
		domain.ReportPipelineConfig
		Executors []reportExecutorOption `json:"availableExecutors"`
	}{w.pipelineConfig(), reportExecutorOptions(w.project.ID)}
}

func (w *reportWorkspace) savePipelineConfig(q DocReportRequest) (any, error) {
	old := w.pipelineConfig()
	if q.RowVersion != old.RowVersion {
		return nil, drConflict("row_version_conflict", w.configView())
	}
	if q.ReportPipelineRequest == nil || q.RequireMaterials == nil || q.ContextLimits.MaxBytes < 1 || q.ContextLimits.MaxBytes > 8<<20 || q.ContextLimits.MaxItems < 1 || q.ContextLimits.MaxItems > 200 {
		return nil, drError(422, "invalid_config")
	}
	options := reportExecutorOptions(w.project.ID)
	for _, pin := range []domain.ReportExecutorPin{q.WriterExecutor, q.ReviewerExecutor} {
		if !slices.ContainsFunc(options, func(e reportExecutorOption) bool { return e.ID == pin.ExecutorID }) {
			return nil, drError(422, "executor_unavailable")
		}
		if pin.Model != "" && domain.ValidateCLIModelID(pin.Model) != nil || len(pin.Effort) > 32 || strings.ContainsAny(pin.Effort, "\r\n\u0000") {
			return nil, drError(422, "invalid_config")
		}
	}
	w.space.Settings.Pipeline = &domain.ReportPipelineConfig{RowVersion: q.RowVersion + 1, WriterExecutor: q.WriterExecutor, ReviewerExecutor: q.ReviewerExecutor, Gates: q.Gates, RequireMaterials: *q.RequireMaterials, ContextLimits: q.ContextLimits}
	w.space.RowVersion++
	w.space.UpdatedBy = w.actor.ID
	if err := w.tx.Save(&w.space).Error; err != nil {
		return nil, err
	}
	return w.configView(), nil
}

type reportBlocker struct {
	Code    string `json:"code"`
	Role    string `json:"role,omitempty"`
	Message string `json:"message"`
	Owner   string `json:"ownerRole"`
	Href    string `json:"fixHref,omitempty"`
}
type reportReadiness struct {
	Ready            bool             `json:"ready"`
	CheckedAt        time.Time        `json:"checkedAt"`
	RequireMaterials bool             `json:"requireMaterials"`
	Executors        map[string]any   `json:"executors"`
	Budget           map[string]int64 `json:"budget"`
	Blockers         []reportBlocker  `json:"blockers"`
}

func (w *reportWorkspace) readiness(responsible int64) (reportReadiness, error) {
	cfg := w.pipelineConfig()
	now := time.Now().UTC()
	out := reportReadiness{CheckedAt: now, RequireMaterials: cfg.RequireMaterials, Executors: map[string]any{}, Blockers: []reportBlocker{}}
	if flag := w.space.Settings.AIEnabled; flag != nil && !*flag {
		out.Blockers = append(out.Blockers, reportBlocker{"ai_disabled", "", "项目未开启 AI", "admin", ""})
	}
	// Resolve credentials and runner preferences against the same transaction as
	// project membership. Only the public display identity leaves this function.
	var account userWithConfig
	if err := w.tx.Raw("SELECT "+userSelectColumns+" FROM users u LEFT JOIN user_configs c ON c.user_id=u.id WHERE u.id=?", responsible).Scan(&account).Error; err != nil {
		return out, err
	}
	user := account.toDomain()
	subject := map[string]any{"userId": responsible, "name": cmp.Or(user.ChineseName, user.LoginName)}
	if !w.project.HasMember(responsible) {
		out.Blockers = append(out.Blockers, reportBlocker{"responsible_user_invalid", "", "负责人已不属于本项目", "admin", ""})
	}
	runners := RunnersRepo{deps: &deps{DB: w.tx}, projects: &ProjectsRepo{deps: &deps{DB: w.tx}}}
	target := runners.ResolveRunnerDefaults(responsible, w.project.ID)
	for _, role := range []string{"writer", "reviewer"} {
		pin := cfg.WriterExecutor
		if role == "reviewer" {
			pin = cfg.ReviewerExecutor
		}
		item := map[string]any{"executorId": pin.ExecutorID, "model": pin.Model, "credentialSubject": subject, "runner": nil, "isTestRelay": false}
		before := len(out.Blockers)
		ex, exists := BuiltInExecutor(pin.ExecutorID)
		if pin.ExecutorID == "relay-test" && reportRelayEnabled(w.project.ID) {
			item["label"], item["isTestRelay"], item["credentialSubject"] = "测试中继（非模型）", true, nil
			if target.Runner.ID != "" || target.ProjectRunnerID != "" {
				out.Blockers = append(out.Blockers, reportBlocker{"relay_requires_platform_execution", role, "中继需要本机执行", "responsible", ""})
			}
		} else if !exists {
			out.Blockers = append(out.Blockers, reportBlocker{"executor_unavailable", role, "执行器不可用", "admin", ""})
		} else {
			item["label"] = ex.Name
			if !user.HasExecutorCredential(ex.Kind) {
				out.Blockers = append(out.Blockers, reportBlocker{"credential_missing", role, "负责人尚未保存执行器凭据", "responsible", "#/settings/profile"})
			}
			if r := target.Runner; r.ID != "" {
				online := r.Status == domain.RunnerStatusOnline
				item["runner"] = map[string]any{"id": r.ID, "name": r.Name, "online": online}
				if !online || !r.SupportsProvider(ex.Kind) {
					out.Blockers = append(out.Blockers, reportBlocker{"runner_offline", role, "执行机器离线或未提供所选执行器", "responsible", "#/settings/runners"})
				}
			}
		}
		item["ready"] = before == len(out.Blockers)
		out.Executors[role] = item
	}
	day := now.Truncate(24 * time.Hour)
	ai, err := w.tokenUsage(&DocReportSuggestion{}, day)
	if err != nil {
		return out, err
	}
	rsi, err := w.tokenUsage(&DocReportRSIRun{}, day)
	if err != nil {
		return out, err
	}
	limit := w.space.Settings.AIDailyTokenLimit
	out.Budget = map[string]int64{"dailyTokenLimit": limit, "usedToday": ai + rsi}
	if limit > 0 && ai+rsi >= limit {
		out.Blockers = append(out.Blockers, reportBlocker{"budget_exhausted", "", "项目当日 AI 额度已用完", "admin", ""})
	}
	out.Ready = len(out.Blockers) == 0
	return out, nil
}

// ReportRelayAvailable is false in all ordinary builds.
func (r *DocReportsRepo) ReportRelayAvailable(projectID string) bool {
	return reportRelayEnabled(projectID)
}
