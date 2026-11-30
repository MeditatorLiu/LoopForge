package httpapi

import (
	"context"
	"crypto/sha256"
	"fmt"
	"log"
	"os"
	"slices"
	"strconv"
	"strings"
	"sync"

	"agentflow/internal/docreport"
	"agentflow/internal/domain"
	"agentflow/internal/knowledge"
	"agentflow/internal/repo"

	"github.com/gin-gonic/gin"
)

type reportAIFunc func(context.Context, string, string, string, string, domain.User) (string, domain.TokenUsage, error)

var reportAIOverride struct {
	sync.RWMutex
	fn reportAIFunc
} // injected only by the local test harness
type reportJobSlots struct {
	sync.Mutex
	total int
	users map[int64]int
}

func (s *reportJobSlots) reserve(uid int64) bool {
	s.Lock()
	defer s.Unlock()
	if s.total >= 6 || s.users[uid] >= 2 {
		return false
	}
	if s.users == nil {
		s.users = map[int64]int{}
	}
	s.total++
	s.users[uid]++
	return true
}
func (s *reportJobSlots) release(uid int64) {
	s.Lock()
	defer s.Unlock()
	s.total--
	s.users[uid]--
	if s.users[uid] == 0 {
		delete(s.users, uid)
	}
}
func reportModel(ctx context.Context, kind, model, system, prompt string, user domain.User) (string, domain.TokenUsage, error) {
	var usage domain.TokenUsage
	out, _, err := runAssistantCLI(ctx, assistantCLIRequest{UserID: user.ID, Model: model, SystemPrompt: system, Prompt: prompt, ReviewOnly: true, OnUsage: func(u domain.TokenUsage) { usage = u }}, user, nil)
	return out, usage, err
}
func (h *docReportsHandlers) reportCredentials(ctx context.Context, user domain.User, project string, q repo.DocReportRequest) (context.Context, domain.User, string, string) {
	requested, err := normalizeFeatureModel(q.Model)
	if err != nil {
		return ctx, user, "", "invalid_ai_model"
	}
	runnerID := q.RunnerID
	if runnerID == "" {
		runnerID = h.repo.DefaultRunner(user.ID)
	}
	var target *domain.AssistantExecutionTarget
	if runnerID != "" {
		runner, ok := h.repo.Runner(runnerID)
		if !ok || runner.OwnerUserID != user.ID || h.assistant == nil {
			return ctx, user, "", "runner_unavailable"
		}
		target, err = h.assistant.newExecutionTarget(user.ID, project, &domain.AssistantExecutionTarget{Pool: domain.ExecutionModeRunner, RunnerID: runnerID})
		if err != nil {
			return ctx, user, "", "runner_unavailable"
		}
		ctx = h.assistant.helperExecutionContext(ctx, user.ID, project, target)
	}
	model, err := resolveFeatureModel(user, requested)
	if err != nil {
		engine, id := assistantModelEngine(requested)
		if target != nil && h.assistant.assistantUsesRunnerLogin(user.ID, target, engine) {
			model = requested
		} else if engine == assistantEngineCodeBuddy {
			shared, ok := h.repo.SharedCodeBuddyKey()
			if target != nil || shared.SponsorID != 0 || !ok || strings.TrimSpace(shared.APIKey) == "" || len(shared.Models) == 0 {
				return ctx, user, "", "ai_credentials_required"
			}
			if id == "default" {
				id = shared.Models[0]
			}
			chosen, ok := shared.Model(id)
			if !ok {
				return ctx, user, "", "invalid_ai_model"
			}
			user.CodeBuddyAPIKey = shared.APIKey
			user.CodeBuddyBaseURL = ""
			user.CodeBuddyInternetEnvironment = shared.InternetEnvironment
			user.CodeBuddyModels = nil
			model = "codebuddy:" + chosen
		} else {
			return ctx, user, "", "ai_credentials_required"
		}
	}
	engine, _ := assistantModelEngine(model)
	allow, _ := strconv.ParseBool(os.Getenv("AGENTFLOW_DOC_REPORTS_ALLOW_AGENT_CLI"))
	if !slices.Contains([]string{assistantEngineCodeBuddy, assistantEngineClaude, assistantEngineCodex}, engine) && target == nil && !allow {
		return ctx, user, "", "ai_engine_restricted"
	}
	return ctx, user, model, ""
}
func (h *docReportsHandlers) launchReportAI(c *gin.Context, user domain.User, actor repo.DocReportActor, kind string, q repo.DocReportRequest) {
	data, err := h.repo.DocReportOperation(c.Request.Context(), actor, "get", repo.DocReportRequest{ReportID: q.ReportID})
	if err != nil {
		reportError(c, err)
		return
	}
	view := data.(map[string]any)
	if kind == "rsi" {
		if _, err := h.repo.DocReportOperation(c.Request.Context(), actor, "rsi_access", q); err != nil {
			reportError(c, err)
			return
		}
	} else if !slices.Contains(view["allowedActions"].([]string), kind) {
		c.JSON(403, gin.H{"code": "forbidden"})
		return
	}
	ctx := context.Background()
	reportAIOverride.RLock()
	modelFn := reportAIOverride.fn
	reportAIOverride.RUnlock()
	if modelFn == nil {
		modelFn = reportModel
		var code string
		ctx, user, q.Model, code = h.reportCredentials(ctx, user, view["report"].(repo.DocReport).ProjectID, q)
		if code != "" {
			c.JSON(422, gin.H{"code": code})
			return
		}
	} else if q.Model == "" {
		q.Model = "synthetic"
	}
	if !h.jobs.reserve(actor.ID) {
		c.JSON(429, gin.H{"code": "ai_busy"})
		return
	}
	result, err := h.repo.DocReportOperation(c.Request.Context(), actor, kind, q)
	if err != nil {
		h.jobs.release(actor.ID)
		reportError(c, err)
		return
	}
	if kind == "rsi" {
		run := result.(*repo.DocReportRSIRun)
		c.JSON(202, gin.H{"run": run})
		go h.runRSI(ctx, actor, user, *run, modelFn)
		return
	}
	job := result.(*repo.DocReportJob)
	c.JSON(202, gin.H{"suggestion": job.Suggestion})
	go h.runReportJob(ctx, actor, user, *job, modelFn)
}
func (h *docReportsHandlers) runReportJob(parent context.Context, actor repo.DocReportActor, user domain.User, job repo.DocReportJob, fn reportAIFunc) {
	defer h.jobs.release(actor.ID)
	row := job.Suggestion
	ctx, cancel := context.WithDeadline(parent, row.ExpiresAt)
	defer cancel()
	if !h.repo.StartReportJob(ctx, row.ID) {
		return
	}
	row.Status = "failed"
	row.Error = "ai_failed"
	defer func() {
		if recover() != nil {
			row.Status = "failed"
			row.Error = "ai_failed"
		}
		job.Suggestion = row
		if err := h.repo.FinishReportJob(context.Background(), actor, job); err != nil {
			log.Printf("report AI result could not be saved: %s", row.ID)
		}
	}()
	// Recheck the writer and every delegated binding before retrieval, before
	// model execution, and before publishing its output.
	check := func() (map[string]repo.DocReportBinding, error) {
		res, e := h.repo.DocReportOperation(ctx, actor, "ai_resources", repo.DocReportRequest{ReportID: row.ReportID, ActiveGuides: row.LearningIDs, DocReportAIFields: repo.DocReportAIFields{Mode: row.Kind, UseKnowledge: len(job.Bindings) > 0}})
		if e != nil {
			return nil, e
		}
		allowed := map[string]repo.DocReportBinding{}
		for _, b := range res.([]repo.DocReportBinding) {
			allowed[b.ID] = b
		}
		return allowed, nil
	}
	reads := map[int64][]domain.KnowledgeRead{}
	type bindingResult struct {
		sources []docreport.Source
		reads   []domain.KnowledgeRead
		failed  bool
	}
	results := make([]bindingResult, len(job.Bindings))
	var wg sync.WaitGroup
	for i, b := range job.Bindings {
		wg.Go(func() {
			defer func() {
				if recover() != nil {
					results[i].failed = true
				}
			}()
			stillAllowed := func() bool { live, e := check(); return e == nil && sameReportBinding(b, live[b.ID]) }
			if stillAllowed() {
				results[i].sources, results[i].reads = h.retrieveReportKnowledge(ctx, b, job, stillAllowed)
			}
		})
	}
	wg.Wait()
	// Keep prompt ordering deterministic irrespective of connector latency.
	var retrieved []docreport.Source
	for i, b := range job.Bindings {
		if results[i].failed {
			return
		}
		retrieved = append(retrieved, results[i].sources...)
		reads[b.OwnerUserID] = append(reads[b.OwnerUserID], results[i].reads...)
	}
	at := slices.IndexFunc(job.Input.Sources, func(s docreport.Source) bool { return s.Kind == "release" })
	if at < 0 {
		at = len(job.Input.Sources)
	}
	job.Input.Sources = slices.Insert(job.Input.Sources, at, retrieved...)
	valid := func() bool {
		allowed, e := check()
		if e != nil {
			return false
		}
		for _, b := range job.Bindings {
			if !sameReportBinding(b, allowed[b.ID]) {
				return false
			}
		}
		return true
	}
	if !valid() {
		row.Error = "ai_access_changed"
		return
	}
	system, prompt, used, learningIDs := docreport.Prompt(row.Kind, job.Input)
	row.LearningIDs = learningIDs
	row.PromptHash = fmt.Sprintf("%x", sha256.Sum256([]byte(system+"\n"+prompt)))
	raw, usage, e := fn(ctx, row.Kind, row.Model, system, prompt, user)
	row.TokensIn = usage.InputTokens
	row.TokensOut = usage.OutputTokens
	if e != nil {
		return
	}
	out, e := docreport.ParseOutput(row.Kind, raw, job.Input, used)
	if e != nil {
		row.Error = "invalid_ai_output"
		return
	}
	if !valid() {
		row.Error = "ai_access_changed"
		return
	}
	row.Output = out
	row.Evidence = used
	for i := range row.Evidence {
		row.Evidence[i].Text = ""
	}
	row.Reads = reads
	row.Status = "pending"
	row.Error = ""
}
func sameReportBinding(a, b repo.DocReportBinding) bool {
	return a.ID == b.ID && a.RowVersion == b.RowVersion
}
func (h *docReportsHandlers) markReportCitations(c *gin.Context, s *repo.DocReportSuggestion) {
	if !s.CitationWritebackPending || s.Status != "accepted" || h.knowledgeSvc == nil {
		return
	}
	ctx := knowledge.WithUsageCaller(c.Request.Context(), domain.KnowledgeUsageCaller{Kind: domain.KnowledgeCallerReport, SessionID: s.ReportID, ProjectID: s.ProjectID})
	for owner, reads := range s.Reads {
		if err := h.knowledgeSvc.MarkUsageCited(ctx, owner, reads); err != nil {
			log.Printf("report knowledge citation accounting failed: %s", s.ID)
			return
		}
	}
	if err := h.repo.ReportCitationWritebackDone(ctx, s.ID); err != nil {
		log.Printf("report citation accounting acknowledgment failed: %s", s.ID)
	}
}
