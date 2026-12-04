package httpapi

import (
	"agentflow/internal/auth"
	"agentflow/internal/domain"
	"agentflow/internal/engine"
	"agentflow/internal/repo"
	"agentflow/internal/runtime"
	"bytes"
	"encoding/json"
	"github.com/gin-gonic/gin"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"
	"time"
)

type pipelineFixture struct {
	*testing.T
	st      *repo.Store
	deps    *deps
	g       *gin.Engine
	project string
	users   map[string]domain.User
	cookies map[string]string
}

func newPipelineFixture(t *testing.T, relay bool) *pipelineFixture {
	t.Helper()
	t.Setenv("AGENTFLOW_AUTH_REQUIRED", "true")
	t.Setenv("AGENTFLOW_SESSION_SECRET", "synthetic-pipeline-local-only")
	st, err := repo.OpenReportPipelineTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	f := &pipelineFixture{T: t, st: st, project: "synthetic-transport-smoke", g: gin.New(), users: map[string]domain.User{}, cookies: map[string]string{}}
	e := engine.New(st, runtime.NewManagerWithLimit(t.TempDir(), 2))
	f.deps = &deps{repo: st, engine: e}
	for _, n := range []string{"author", "signer", "reader", "outside"} {
		u, err := st.CreateLocalAccount("pipe-"+n, "Synthetic-Only-Report", false)
		if err != nil {
			t.Fatal(err)
		}
		f.users[n] = u
		f.cookies[n], err = auth.NewClientFromEnv().SignUser(&auth.User{ID: u.ID, LoginName: u.LoginName, AuthTime: time.Now().UTC()})
		if err != nil {
			t.Fatal(err)
		}
	}
	if err := st.PutProject(domain.Project{ID: f.project, Name: "合成专项", OwnerID: f.users["author"].ID, Members: []domain.ProjectMember{{UserID: f.users["signer"].ID, Role: "viewer"}, {UserID: f.users["reader"].ID, Role: "viewer"}}}); err != nil {
		t.Fatal(err)
	}
	if relay {
		t.Setenv("AGENTFLOW_DEPLOYMENT_PROFILE", "isolated-acceptance")
		t.Setenv("AGENTFLOW_TEST_AI_RELAY", "enabled")
		t.Setenv("AGENTFLOW_TEST_AI_RELAY_PROJECTS", f.project)
		t.Setenv("AGENTFLOW_TEST_AI_RELAY_TOKEN", "synthetic-in-memory-test-only-token-value")
		if !registerReportRelay(f.g, f.deps) {
			t.Fatal("isolated relay missing")
		}
		wf, ok := st.Workflow("report-ai-first")
		if !ok {
			t.Fatal("template missing")
		}
		wf.SandboxProfileID = repo.TestNativeSandboxID
		if _, err := st.UpdateGenericWorkflow(wf); err != nil {
			t.Fatal(err)
		}
	}
	f.g.Use((&tokenHandlers{deps: f.deps}).userAccessAuth())
	registerDocReportRoutes(f.g, &docReportsHandlers{deps: f.deps})
	base := "/api/doc-report-spaces/" + f.project
	f.call("author", "PUT", base, map[string]any{"enabled": true, "rowVersion": 0}, 200)
	for name, role := range map[string]string{"author": "writer", "signer": "signer"} {
		_, err := st.DocReportOperation(t.Context(), repo.DocReportActor{ID: f.users["author"].ID, Interactive: true}, "roles", repo.DocReportRequest{ProjectID: f.project, UserID: f.users[name].ID, Roles: []string{role}})
		if err != nil {
			t.Fatal(err)
		}
	}
	if relay {
		cfg := f.call("author", "GET", base+"/ai-config", nil, 200)
		cfg["writerExecutor"], cfg["reviewerExecutor"] = map[string]string{"executorId": "relay-test"}, map[string]string{"executorId": "relay-test"}
		f.call("author", "PUT", base+"/ai-config", cfg, 200)
	}
	return f
}
func (f *pipelineFixture) request(actor, method, path string, body any) *httptest.ResponseRecorder {
	f.Helper()
	raw, _ := json.Marshal(body)
	req := httptest.NewRequest(method, path, bytes.NewReader(raw))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", "http://"+req.Host)
	req.AddCookie(&http.Cookie{Name: authCookieName, Value: f.cookies[actor]})
	res := httptest.NewRecorder()
	f.g.ServeHTTP(res, req)
	return res
}
func (f *pipelineFixture) call(actor, method, path string, body any, status int) map[string]any {
	f.Helper()
	res := f.request(actor, method, path, body)
	if res.Code != status {
		f.Fatalf("%s %s: %d %s", method, path, res.Code, res.Body.String())
	}
	var out map[string]any
	_ = json.Unmarshal(res.Body.Bytes(), &out)
	return out
}
func (f *pipelineFixture) taskBody() map[string]any {
	f.Helper()
	data, err := f.st.DocReportOperation(f.Context(), repo.DocReportActor{ID: f.users["author"].ID}, "upload", repo.DocReportRequest{ProjectID: f.project, Upload: &repo.DocReportUpload{Name: "运输记录.txt", Mime: "text/plain", Content: []byte("合成记录：两箱样品已入库。")}})
	if err != nil {
		f.Fatal(err)
	}
	raw, _ := json.Marshal(data)
	var mat struct{ ID string }
	json.Unmarshal(raw, &mat)
	return map[string]any{"title": "合成运输简报", "goal": "核对两箱入库记录", "materialIds": []string{mat.ID}, "writerIds": []int64{f.users["author"].ID}, "signerIds": []int64{f.users["signer"].ID}, "start": true, "idempotencyKey": "6227d97b-345f-4ec2-bcbf-0309357260c7"}
}
func TestDocReportPipelineBlockedWithoutProvider(t *testing.T) {
	f := newPipelineFixture(t, false)
	base := "/api/doc-report-spaces/" + f.project
	ready := f.call("reader", "GET", base+"/ai-readiness", nil, 200)
	if ready["ready"] != false || len(ready["blockers"].([]any)) != 2 {
		t.Fatal(ready)
	}
	body := f.taskBody()
	f.call("outside", "POST", base+"/tasks", body, 404)
	f.call("reader", "POST", base+"/tasks", body, 403)
	out := f.call("author", "POST", base+"/tasks", body, 201)
	p := out["pipeline"].(map[string]any)["pipeline"].(map[string]any)
	if p["status"] != "blocked_no_ai" || p["runId"] != "" {
		t.Fatal(p)
	}
	id := p["reportId"].(string)
	detail := f.call("signer", "GET", "/api/doc-reports/"+id, nil, 200)
	if detail["caps"].(map[string]any)["assignedSigner"] != true {
		t.Fatal(detail["caps"])
	}
	f.call("outside", "GET", "/api/doc-reports/"+id+"/pipeline", nil, 404)
	replay := f.call("author", "POST", base+"/tasks", body, 201)
	if replay["report"].(map[string]any)["id"] != id {
		t.Fatal("duplicate report")
	}
	body["goal"] = "修改了目标"
	f.call("author", "POST", base+"/tasks", body, 409)
}

func (f *pipelineFixture) historicalReport() map[string]any {
	f.Helper()
	reviewer := f.users["signer"].ID
	_, err := f.st.DocReportOperation(f.Context(), repo.DocReportActor{ID: f.users["author"].ID, Interactive: true}, "roles", repo.DocReportRequest{ProjectID: f.project, UserID: reviewer, Roles: []string{"reviewer", "signer"}})
	if err != nil {
		f.Fatal(err)
	}
	return f.call("author", "POST", "/api/doc-report-spaces/"+f.project+"/reports", map[string]any{"title": "旧运输报告", "writers": []int64{f.users["author"].ID}, "reviewers": []int64{reviewer}}, 201)
}

func TestHistoricalReportPipelineConversion(t *testing.T) {
	f := newPipelineFixture(t, false)
	created := f.historicalReport()
	report := created["report"].(map[string]any)
	id := report["id"].(string)
	path := "/api/doc-reports/" + id
	section := created["sections"].([]any)[0].(map[string]any)["sectionId"]
	before := f.call("author", "GET", path, nil, 200)
	q := f.taskBody()
	q["expectedStateVersion"] = report["stateVersion"]
	q["expectedStructureVersion"] = report["structureVersion"]
	q["idempotencyKey"] = "historical-conversion"
	f.call("reader", "POST", path+"/pipeline", q, 403)
	q["expectedStructureVersion"] = 0
	f.call("author", "POST", path+"/pipeline", q, 409)
	q["expectedStructureVersion"] = report["structureVersion"]
	q["baseRevisionId"] = "outdated"
	f.call("author", "POST", path+"/pipeline", q, 409)
	q["baseRevisionId"] = ""
	materialIDs := q["materialIds"]
	delete(q, "materialIds")
	f.call("author", "POST", path+"/pipeline", q, 422)
	q["materialIds"] = materialIDs
	out := f.call("author", "POST", path+"/pipeline", q, 201)
	pipe := out["pipeline"].(map[string]any)
	if pipe["reportId"] != id || pipe["status"] != "blocked_no_ai" || pipe["runId"] != "" || pipe["contextSnapshot"].(map[string]any)["seq"] != float64(1) {
		t.Fatal(pipe)
	}
	again := f.call("author", "POST", path+"/pipeline", q, 201)
	if !reflect.DeepEqual(out, again) {
		t.Fatal("conversion receipt changed")
	}
	q["idempotencyKey"] = "second-conversion"
	f.call("author", "POST", path+"/pipeline", q, 409)
	after := f.call("author", "GET", path, nil, 200)
	if !reflect.DeepEqual(before["sections"], after["sections"]) || after["sections"].([]any)[0].(map[string]any)["sectionId"] != section {
		t.Fatal("existing draft sections changed")
	}
	if len(pipe["signers"].([]any)) != 1 {
		t.Fatal("missing signer")
	}
	var events int64
	if err := f.st.DB.Table("doc_report_events").Where("report_id=? AND action=?", id, "pipeline_convert").Count(&events).Error; err != nil || events != 1 {
		t.Fatal("duplicate conversion event", events, err)
	}
}

func TestHistoricalConversionPreservesRelease(t *testing.T) {
	f := newPipelineFixture(t, false)
	data := f.historicalReport()
	r := data["report"].(map[string]any)
	path := "/api/doc-reports/" + r["id"].(string)
	section := data["sections"].([]any)[0].(map[string]any)["sectionId"].(string)
	f.call("author", "PUT", path+"/sections/"+section, map[string]any{"baseVersion": 1, "body": "原签收两箱"}, 200)
	data = f.call("author", "POST", path+"/actions/submit", map[string]any{"idempotencyKey": "old-submit", "expectedStateVersion": r["stateVersion"]}, 200)
	q := f.taskBody()
	for _, step := range []struct{ actor, op string }{{"signer", "claim"}, {"signer", "complete_review"}, {"author", "release"}} {
		r = data["report"].(map[string]any)
		q["expectedStateVersion"] = r["stateVersion"]
		q["expectedStructureVersion"] = r["structureVersion"]
		q["baseRevisionId"] = r["latestRevisionId"]
		if got := f.call("author", "POST", path+"/pipeline", q, 409); got["code"] != "manual_review_in_progress" {
			t.Fatal(got)
		}
		data = f.call(step.actor, "POST", path+"/actions/"+step.op, map[string]any{"expectedStateVersion": r["stateVersion"], "expectedRevisionId": r["latestRevisionId"], "idempotencyKey": "old-" + step.op, "acknowledgeOpenComments": true}, 200)
	}
	r = data["report"].(map[string]any)
	frozen := f.call("author", "GET", path+"/revisions/v1", nil, 200)
	q["expectedStateVersion"] = r["stateVersion"]
	q["expectedStructureVersion"] = r["structureVersion"]
	q["seedReleaseId"] = r["latestReleaseId"]
	q["baseRevisionId"] = r["latestRevisionId"]
	ids := q["materialIds"]
	delete(q, "materialIds")
	f.call("author", "POST", path+"/pipeline", q, 422)
	if actual := f.call("author", "GET", path, nil, 200)["report"].(map[string]any); actual["state"] != "released" || actual["structureVersion"] != r["structureVersion"] {
		t.Fatal("failed conversion mutated release", actual)
	}
	q["materialIds"] = ids
	f.call("author", "POST", path+"/pipeline", q, 201)
	current := f.call("author", "GET", path, nil, 200)
	sec := current["sections"].([]any)[0].(map[string]any)
	if sec["sectionId"] != section || sec["body"] != "原签收两箱" || current["report"].(map[string]any)["state"] != "drafting" {
		t.Fatal("release continuation lost content", current)
	}
	if !reflect.DeepEqual(frozen, f.call("author", "GET", path+"/revisions/v1", nil, 200)) {
		t.Fatal("conversion rewrote frozen release")
	}
}
