package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"agentflow/internal/auth"
	"agentflow/internal/docreport"
	"agentflow/internal/domain"
	"agentflow/internal/knowledge"
	"agentflow/internal/mcpclient"
	"agentflow/internal/repo"

	"github.com/gin-gonic/gin"
)

func setDocReportAIForTest(t *testing.T, fn reportAIFunc) {
	t.Helper()
	reportAIOverride.Lock()
	old := reportAIOverride.fn
	reportAIOverride.fn = fn
	reportAIOverride.Unlock()
	t.Cleanup(func() { reportAIOverride.Lock(); defer reportAIOverride.Unlock(); reportAIOverride.fn = old })
}
func syntheticReportAI(ctx context.Context, kind, model, system, prompt string, user domain.User) (string, domain.TokenUsage, error) {
	usage := domain.TokenUsage{InputTokens: 12, OutputTokens: 8}
	if kind == "rsi" {
		var ev []docreport.CycleEvidence
		if err := json.Unmarshal([]byte(prompt), &ev); err != nil || len(ev) == 0 {
			return "", usage, fmt.Errorf("missing synthetic release evidence")
		}
		raw, err := json.Marshal(docreport.RSIOutput{Skills: []docreport.LearningCandidate{{Title: "核对来源的步骤", Description: "合成校审方法", Body: "逐项核对来源并保留确认记录。", Audience: "both", Rationale: "本轮校审补充了来源。", EvidenceRefs: []string{ev[0].Ref}, SuggestedScope: "project"}}})
		return string(raw), usage, err
	}
	out := docreport.AIOutput{Text: "合成写作建议"}
	for _, line := range strings.Split(prompt, "\n") {
		key, body, _ := strings.Cut(line, " ")
		if key == "approved_learning" {
			var guide docreport.Guidance
			if json.Unmarshal([]byte(body), &guide) == nil {
				out.Text += " " + guide.Body
			}
		}
		if key == "source" {
			var s docreport.Source
			if json.Unmarshal([]byte(body), &s) == nil {
				out.Text += " [[cite:" + s.Marker + "]]"
			}
		}
		if kind == "review" && key == "section" && len(out.Comments) == 0 {
			var sec domain.DocReportSectionContent
			if json.Unmarshal([]byte(body), &sec) == nil {
				out.Summary = "合成校审摘要"
				out.Comments = []docreport.ReviewFinding{{SectionID: sec.ID, Quote: "未匹配的合成引语", Body: "合成校审意见", Severity: "should", Category: "clarity"}}
			}
		}
	}
	raw, err := json.Marshal(out)
	return string(raw), usage, err
}

type reportTestConnector struct {
	knowledge.Connector
	mu     sync.Mutex
	calls  []string
	scopes []knowledge.SourceScope
}
type reportTestFactory struct {
	knowledge.ConnectorFactory
	conn *reportTestConnector
}

func (f reportTestFactory) Meta() domain.ConnectorTypeMeta {
	return domain.ConnectorTypeMeta{Type: "synthetic"}
}
func (f reportTestFactory) New(knowledge.ConnectorSpec) (knowledge.Connector, error) {
	return f.conn, nil
}
func (f *reportTestConnector) Tools(context.Context) ([]mcpclient.Tool, error) {
	return []mcpclient.Tool{{Name: "update_search", InputSchema: json.RawMessage(`{"properties":{"query":{}}}`), Annotations: json.RawMessage(`{"destructiveHint":true}`)}, {Name: "search_knowledge", InputSchema: json.RawMessage(`{"properties":{"query":{}}}`), Annotations: json.RawMessage(`{"readOnlyHint":true}`)}, {Name: "read_document", InputSchema: json.RawMessage(`{"properties":{"document_id":{},"source_id":{}}}`), Annotations: json.RawMessage(`{"readOnlyHint":true}`)}}, nil
}
func (f *reportTestConnector) CallTool(ctx context.Context, tool string, args map[string]any, scope knowledge.SourceScope) (knowledge.CallResult, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls = append(f.calls, tool)
	f.scopes = append(f.scopes, scope)
	return knowledge.CallResult{Text: "合成知识摘录", Status: domain.KnowledgeStatusHit, Citeable: true, Evidences: []domain.KnowledgeEvidence{{SourceID: "manual", DocumentID: "sample", Title: "合成手册"}}}, nil
}

func TestDocReportAIKnowledge(t *testing.T) {
	t.Setenv("AGENTFLOW_AUTH_REQUIRED", "true")
	t.Setenv("AGENTFLOW_SESSION_SECRET", "synthetic-report-session")
	st, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	stub := &reportTestConnector{}
	reg := knowledge.NewRegistry()
	reg.Register(reportTestFactory{conn: stub})
	svc := knowledge.NewServiceWithRegistry(st, reg, randomID)
	h := &docReportsHandlers{deps: &deps{repo: st, knowledgeSvc: svc, knowledgeExec: knowledge.NewExecutor(svc)}}
	g := gin.New()
	registerDocReportRoutes(g, h)
	cookies := map[int64]string{}
	for _, u := range []domain.User{{ID: 871, LoginName: "owner"}, {ID: 872, LoginName: "writer"}, {ID: 873, LoginName: "reviewer"}, {ID: 874, LoginName: "outside"}} {
		if err = st.PutUser(u); err != nil {
			t.Fatal(err)
		}
		cookies[u.ID], err = auth.NewClientFromEnv().SignUser(&auth.User{ID: u.ID, LoginName: u.LoginName, AuthTime: time.Now().UTC()})
		if err != nil {
			t.Fatal(err)
		}
	}
	req := func(actor int64, method, path string, body any, want int) []byte {
		t.Helper()
		raw, _ := json.Marshal(body)
		r := httptest.NewRequest(method, path, strings.NewReader(string(raw)))
		r.Header.Set("Origin", "http://"+r.Host)
		r.Header.Set("Content-Type", "application/json")
		r.AddCookie(&http.Cookie{Name: authCookieName, Value: cookies[actor]})
		rec := httptest.NewRecorder()
		g.ServeHTTP(rec, r)
		if rec.Code != want {
			t.Fatalf("%s %s: %d want %d %s", method, path, rec.Code, want, rec.Body.String())
		}
		return rec.Body.Bytes()
	}
	type m = map[string]any
	project := domain.Project{ID: "ai-project", Name: "合成", OwnerID: 871, Members: []domain.ProjectMember{{UserID: 872, Role: "member"}, {UserID: 873, Role: "member"}}}
	if err = st.PutProject(project); err != nil {
		t.Fatal(err)
	}
	space := "/api/doc-report-spaces/ai-project"
	req(871, "PUT", space, m{"enabled": true}, 200)
	req(871, "PUT", space+"/roles/872", m{"roles": []string{"writer"}}, 200)
	req(871, "PUT", space+"/roles/873", m{"roles": []string{"reviewer"}}, 200)
	var doc struct {
		Report   repo.DocReport
		Sections []repo.DocReportSection
	}
	err = json.Unmarshal(req(871, "POST", space+"/reports", m{"title": "合成报告", "template": "blank", "writers": []int{872}, "reviewers": []int{873}}, 201), &doc)
	if err != nil {
		t.Fatal(err)
	}
	path := "/api/doc-reports/" + doc.Report.ID
	sec := doc.Sections[0].SectionID
	if err = st.PutKnowledgeConnector(domain.KnowledgeConnector{ID: "fixture", OwnerUserID: 873, Type: "synthetic", Name: "合成", Enabled: true}); err != nil {
		t.Fatal(err)
	}
	bind := m{"connectorId": "fixture", "mode": "all", "sharing": "personal"}
	req(872, "POST", space+"/knowledge", bind, 404)
	req(873, "POST", space+"/knowledge", bind, 200)
	if string(req(872, "GET", space+"/knowledge", nil, 200)) != "[]" {
		t.Fatal("personal binding visible")
	}
	started, finish := make(chan struct{}, 2), make(chan struct{})
	setDocReportAIForTest(t, func(ctx context.Context, k, model, sys, p string, u domain.User) (string, domain.TokenUsage, error) {
		if strings.Contains(p, "WAIT_FIXTURE") {
			started <- struct{}{}
			select {
			case <-finish:
			case <-ctx.Done():
				return "", domain.TokenUsage{}, ctx.Err()
			}
		}
		if strings.Contains(p, "INVALID_RESULT") {
			return "invalid", domain.TokenUsage{}, nil
		}
		return syntheticReportAI(ctx, k, model, sys, p, u)
	})
	job := func(actor int64, kind string, p m) repo.DocReportSuggestion {
		t.Helper()
		var accepted struct{ Suggestion repo.DocReportSuggestion }
		if err := json.Unmarshal(req(actor, "POST", path+"/ai/"+kind, p, 202), &accepted); err != nil {
			t.Fatal(err)
		}
		until := time.Now().Add(6 * time.Second)
		for time.Now().Before(until) {
			var s repo.DocReportSuggestion
			if err := json.Unmarshal(req(actor, "GET", "/api/doc-report-suggestions/"+accepted.Suggestion.ID, nil, 200), &s); err != nil {
				t.Fatal(err)
			}
			if s.Status == "pending" || s.Status == "failed" {
				return s
			}
			time.Sleep(time.Millisecond * 10)
		}
		t.Fatal("job timeout")
		return accepted.Suggestion
	}
	write := m{"sectionId": sec, "mode": "draft", "useKnowledge": true}
	personal := job(872, "write", write)
	if personal.Status != "pending" || len(personal.Evidence) != 0 {
		t.Fatal(personal)
	}
	kbpath := space + "/knowledge"
	bind["sharing"] = "project"
	req(873, "POST", kbpath, bind, 403)
	req(871, "PUT", space, m{"rowVersion": 1, "enabled": true, "settings": m{"allowSharedKnowledge": true}}, 200)
	req(873, "POST", kbpath, bind, 403)
	bind["mode"] = "allowlist"
	bind["sources"] = []string{"manual"}
	var b repo.DocReportBinding
	if err = json.Unmarshal(req(873, "POST", kbpath, bind, 200), &b); err != nil {
		t.Fatal(err)
	}
	if b.Status != "pending_approval" {
		t.Fatal(b)
	}
	before := job(872, "write", write)
	if len(before.Evidence) != 0 {
		t.Fatal(before)
	}
	req(872, "POST", "/api/doc-report-knowledge/"+b.ID+"/approve", m{}, 403)
	req(871, "POST", "/api/doc-report-knowledge/"+b.ID+"/approve", m{}, 409)
	req(871, "POST", "/api/doc-report-knowledge/"+b.ID+"/approve", m{"rowVersion": b.RowVersion}, 200)
	s := job(872, "write", write)
	if s.Status != "pending" || len(s.Evidence) != 1 {
		t.Fatalf("knowledge job: %+v", s)
	}
	decision := "/api/doc-report-suggestions/" + s.ID + "/decide"
	final := "我核对了 " + s.Output.Text
	arg := m{"decision": "accept", "baseVersion": 1, "finalText": final}
	req(874, "GET", "/api/doc-report-suggestions/"+s.ID, nil, 404)
	req(873, "POST", decision, arg, 403)
	req(872, "POST", decision, arg, 200)
	req(872, "POST", decision, arg, 409)
	stats := svc.Usage().Summary(nil, 873, "fixture", 20)
	if !strings.Contains(string(req(872, "GET", path+"/revisions/draft/export?format=md", nil, 200)), "合成手册") {
		t.Fatal("missing readable citation")
	}
	if stats.TotalCitedCount != 1 {
		t.Fatal(stats)
	}
	events := svc.Usage().Events(nil, 873, domain.KnowledgeUsageEventFilter{})
	buf, _ := json.Marshal(events)
	if !strings.Contains(string(buf), `"kind":"report"`) {
		t.Fatal(string(buf))
	}
	for _, scope := range stub.scopes {
		if scope.Mode != "allowlist" || len(scope.Sources) != 1 || scope.Sources[0] != "manual" {
			t.Fatal(scope)
		}
	}
	for _, tool := range stub.calls {
		if tool != "search_knowledge" && tool != "read_document" {
			t.Fatal(tool)
		}
	}
	var current struct {
		Report   repo.DocReport
		Sections []repo.DocReportSection
	}
	json.Unmarshal(req(872, "GET", path, nil, 200), &current)
	if current.Sections[0].Body != final || current.Sections[0].LastEditSource != "ai_edited" || current.Report.StateVersion != 1 {
		t.Fatal(current)
	}
	req(872, "POST", "/api/doc-report-suggestions/"+before.ID+"/decide", arg, 409)
	req(872, "POST", "/api/doc-report-suggestions/"+before.ID+"/decide", m{"decision": "dismiss", "reason": "已更新"}, 200)
	req(872, "POST", path+"/actions/submit", m{"idempotencyKey": "send", "expectedStateVersion": 1}, 200)
	frozen := string(req(872, "GET", path+"/revisions/rev-1/export?format=md", nil, 200))
	review := job(873, "review", m{"revisionRef": "rev-1"})
	if len(review.Output.Comments) != 1 || review.Output.Comments[0].Quote != "" {
		t.Fatal(review)
	}
	req(873, "POST", "/api/doc-report-suggestions/"+review.ID+"/decide", m{"decision": "accept", "commentIndexes": []int{0}, "commentEdits": m{"0": "人工核对意见"}}, 200)
	comments := string(req(872, "GET", path+"/comments", nil, 200))
	if !strings.Contains(comments, "人工核对意见") || !strings.Contains(comments, "ai_accepted") {
		t.Fatal(comments)
	}
	req(872, "POST", path+"/actions/withdraw", m{"idempotencyKey": "back", "expectedStateVersion": 2}, 200)
	project, _ = st.Project(project.ID)
	project.Members = project.Members[:1]
	if err = st.PutProject(project); err != nil {
		t.Fatal(err)
	}
	after := job(872, "write", write)
	if len(after.Evidence) > 0 || !strings.Contains(string(req(871, "GET", kbpath, nil, 200)), "suspended") {
		t.Fatal(after)
	}
	write["instruction"] = "INVALID_RESULT"
	bad := job(872, "write", write)
	if bad.Error != "invalid_ai_output" {
		t.Fatal(bad)
	}
	if bad.Status != "failed" {
		t.Fatal(bad)
	}
	req(872, "PUT", path+"/sections/"+sec, m{"baseVersion": 2, "body": "手工重新编写"}, 200)
	if strings.Contains(string(req(872, "GET", path+"/revisions/draft/export?format=md", nil, 200)), "合成手册") || string(req(872, "GET", path+"/revisions/rev-1/export?format=md", nil, 200)) != frozen {
		t.Fatal("draft or frozen source changed incorrectly")
	}
	// Issue two deliberately slow jobs. Revoke the writer role while the
	// controlled provider is running and confirm the output stays unpublished.
	write["instruction"] = "WAIT_FIXTURE"
	var ids []string
	for range 2 {
		var launch struct{ Suggestion repo.DocReportSuggestion }
		if err := json.Unmarshal(req(872, "POST", path+"/ai/write", write, 202), &launch); err != nil {
			t.Fatal(err)
		}
		ids = append(ids, launch.Suggestion.ID)
		select {
		case <-started:
		case <-time.After(5 * time.Second):
			t.Fatal("provider did not start")
		}
	}
	req(872, "POST", path+"/ai/write", write, 429)
	req(871, "PUT", space+"/roles/872", m{"roles": []string{}}, 200)
	close(finish)
	for _, id := range ids {
		var v repo.DocReportSuggestion
		for range 200 {
			if err := json.Unmarshal(req(872, "GET", "/api/doc-report-suggestions/"+id, nil, 200), &v); err != nil {
				t.Fatal(err)
			}
			if v.Status == "failed" {
				break
			}
			time.Sleep(10 * time.Millisecond)
		}
		if v.Error != "ai_access_changed" || v.Output.Text != "" || len(v.Evidence) > 0 {
			t.Fatal(v)
		}
	}
	req(871, "PUT", space+"/roles/872", m{"roles": []string{"writer"}}, 200)
	req(871, "PUT", space, m{"rowVersion": 2, "enabled": true, "settings": m{"aiDailyTokenLimit": 1}}, 200)
	req(872, "POST", path+"/ai/write", write, 429)
	if err := st.DB.Model(&repo.DocReportSuggestion{}).Where("id=?", bad.ID).Updates(map[string]any{"status": "running", "expires_at": time.Now().UTC().Add(-time.Hour)}).Error; err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(req(872, "GET", "/api/doc-report-suggestions/"+bad.ID, nil, 200)), "ai_expired") {
		t.Fatal("expiry missing")
	}
	req(871, "PUT", space, m{"rowVersion": 3, "enabled": true, "settings": m{"aiEnabled": false}}, 200)
	req(872, "POST", path+"/ai/write", write, 403)

}

func TestDocReportAICredentials(t *testing.T) {
	st, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	h := &docReportsHandlers{deps: &deps{repo: st}}
	h.assistant = &assistantHandlers{deps: h.deps}
	if err := st.SetPlatformCodeBuddyKey(repo.PlatformCodeBuddyKeyUpdate{APIKey: "synthetic-shared", Models: []string{"glm-5.1"}}, 0); err != nil {
		t.Fatal(err)
	}
	user := domain.User{ID: 881, AgentCLICredentials: map[string]domain.AgentCLICredential{"opencode": {APIKey: "synthetic-personal"}}}
	if err := st.PutProject(domain.Project{ID: "fixture-project", Name: "synthetic", OwnerID: user.ID}); err != nil {
		t.Fatal(err)
	}
	if err := st.PutRunner(domain.Runner{ID: "fixture-runner", OwnerUserID: user.ID, RunnerVersion: domain.RunnerVersionConversationCLI, Status: domain.RunnerStatusOnline}); err != nil {
		t.Fatal(err)
	}
	t.Setenv("AGENTFLOW_DOC_REPORTS_ALLOW_AGENT_CLI", "false")
	for _, tc := range []struct{ model, runner, wantCode string }{
		{"codebuddy:glm-5.1", "", ""}, {"codebuddy:unknown-model", "", "invalid_ai_model"},
		{"opencode:sample", "", "ai_engine_restricted"}, {"opencode:sample", "fixture-runner", ""},
		{"codex:sample", "", "ai_credentials_required"}, {"codebuddy:glm-5.1", "absent", "runner_unavailable"},
	} {
		ctx, res, model, code := h.reportCredentials(t.Context(), user, "fixture-project", repo.DocReportRequest{DocReportAIFields: repo.DocReportAIFields{Model: tc.model, RunnerID: tc.runner}})
		if code != tc.wantCode {
			t.Fatalf("%v code=%s", tc, code)
		}
		if code == "" && tc.runner != "" {
			if _, ok := ctx.Value(assistantHelperExecutionKey{}).(assistantHelperExecution); !ok {
				t.Fatal("missing bound execution target")
			}
		}
		if code == "" && tc.model == "codebuddy:glm-5.1" && (res.CodeBuddyAPIKey != "synthetic-shared" || model != tc.model) {
			t.Fatal("shared model resolution")
		}
	}
	t.Setenv("AGENTFLOW_DOC_REPORTS_ALLOW_AGENT_CLI", "true")
	_, _, _, code := h.reportCredentials(t.Context(), user, "fixture-project", repo.DocReportRequest{DocReportAIFields: repo.DocReportAIFields{Model: "opencode:sample"}})
	if code != "" {
		t.Fatal(code)
	}
	var slots reportJobSlots
	for i := int64(1); i <= 3; i++ {
		if !slots.reserve(i) || !slots.reserve(i) || slots.reserve(i) {
			t.Fatal("per-user limit")
		}
	}
	if slots.reserve(4) {
		t.Fatal("server limit")
	}
	slots.release(3)
	if !slots.reserve(4) {
		t.Fatal("slot was not reusable")
	}
}
