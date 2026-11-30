package httpapi

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"agentflow/internal/auth"
	"agentflow/internal/domain"
	"agentflow/internal/repo"

	"github.com/gin-gonic/gin"
)

func TestDocReportRoutesHaveACLCases(t *testing.T) {
	t.Setenv("AGENTFLOW_AUTH_REQUIRED", "true")
	t.Setenv("AGENTFLOW_SESSION_SECRET", "report-synthetic-session")
	t.Setenv("AGENTFLOW_DOC_REPORTS_ADMIN_READ", "false")
	st, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	users := map[string]domain.User{}
	cookies := map[string]string{}
	for _, name := range []string{"owner", "writer", "reviewer", "viewer", "outsider", "platform"} {
		u, err := st.CreateLocalAccount("report-"+name, "Synthetic-Report-Test-2026", name == "platform")
		if err != nil {
			t.Fatal(err)
		}
		users[name] = u
		cookies[name], err = auth.NewClientFromEnv().SignUser(&auth.User{ID: u.ID, LoginName: u.LoginName, AuthTime: time.Now().UTC()})
		if err != nil {
			t.Fatal(err)
		}
	}
	p := domain.Project{ID: "report-synthetic", Name: "Synthetic", OwnerID: users["owner"].ID}
	for _, n := range []string{"writer", "reviewer", "viewer"} {
		p.Members = append(p.Members, domain.ProjectMember{UserID: users[n].ID, Role: "viewer"})
	}
	if err := st.PutProject(p); err != nil {
		t.Fatal(err)
	}
	g := gin.New()
	d := &deps{repo: st}
	g.Use((&tokenHandlers{deps: d}).userAccessAuth())
	registerDocReportRoutes(g, &docReportsHandlers{deps: d})
	req := func(actor, method, path string, body any, want int) map[string]any {
		t.Helper()
		buf, _ := json.Marshal(body)
		r := httptest.NewRequest(method, path, bytes.NewReader(buf))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Origin", "http://"+r.Host)
		if actor == "token" {
			r.Header.Set("Authorization", "Bearer afp_synthetic_docreport")
		} else {
			r.AddCookie(&http.Cookie{Name: authCookieName, Value: cookies[actor]})
		}
		rec := httptest.NewRecorder()
		g.ServeHTTP(rec, r)
		if rec.Code != want {
			t.Fatalf("%s %s %s: %d want %d: %s", actor, method, path, rec.Code, want, rec.Body.String())
		}
		var out map[string]any
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		return out
	}
	space := "/api/doc-report-spaces/" + p.ID
	t.Setenv("AGENTFLOW_AUTH_REQUIRED", "false")
	req("owner", "GET", space, nil, 503)
	t.Setenv("AGENTFLOW_AUTH_REQUIRED", "true")
	req("outsider", "GET", space, nil, 404)
	req("platform", "GET", space, nil, 404)
	enable := map[string]any{"enabled": true, "rowVersion": 0}
	req("viewer", "PUT", space, enable, 403)
	if err := st.PutProject(domain.Project{ID: "orphan-doc", Name: "Orphan", Members: []domain.ProjectMember{{UserID: users["viewer"].ID, Role: "member"}}}); err != nil {
		t.Fatal(err)
	}
	req("viewer", "PUT", "/api/doc-report-spaces/orphan-doc", enable, 409)
	if err := st.PutAPIToken(domain.APIToken{ID: "doc-token", UserID: users["owner"].ID, TokenHash: tokenHashForDocTest()}); err != nil {
		t.Fatal(err)
	}
	req("token", "PUT", space, enable, 403)
	req("owner", "PUT", space, enable, 200)
	for _, n := range []string{"writer", "reviewer"} {
		route := space + "/roles/" + strconv.FormatInt(users[n].ID, 10)
		req("token", "PUT", route, map[string]any{"roles": []string{n}}, 403)
		req("owner", "PUT", route, map[string]any{"roles": []string{n}}, 200)
	}
	d0 := req("owner", "POST", space+"/reports", map[string]any{"title": "Synthetic", "writers": []int64{users["writer"].ID}, "reviewers": []int64{users["reviewer"].ID}}, 201)
	id := d0["report"].(map[string]any)["id"].(string)
	path := "/api/doc-reports/" + id
	section := path + "/sections/" + d0["sections"].([]any)[0].(map[string]any)["sectionId"].(string)
	req("viewer", "GET", path, nil, 200)
	req("outsider", "GET", path, nil, 404)
	req("outsider", "POST", "/api/doc-reports/preview", map[string]string{"projectId": p.ID, "markdown": "Sample"}, 404)
	edit := map[string]any{"baseVersion": 1, "body": "Synthetic draft"}
	req("viewer", "PUT", section, edit, 403)
	req("writer", "PUT", section, edit, 200)
	submit := map[string]any{"idempotencyKey": "submit-test", "expectedStateVersion": 1}
	got := req("writer", "POST", path+"/actions/submit", submit, 200)
	if got["latestRevision"].(map[string]any)["label"] != "rev-1" {
		t.Fatal(got)
	}
	req("writer", "POST", path+"/actions/submit", submit, 200)
	req("writer", "PUT", section, edit, 409)
	req("reviewer", "GET", path, nil, 200)
	comment := req("reviewer", "POST", path+"/comments", map[string]string{"body": "Synthetic comment"}, 200)
	state := got
	for _, step := range []struct{ actor, op string }{{"reviewer", "claim"}, {"reviewer", "complete_review"}, {"writer", "release"}} {
		state = req(step.actor, "POST", path+"/actions/"+step.op, map[string]any{"expectedStateVersion": state["report"].(map[string]any)["stateVersion"], "expectedRevisionId": state["latestRevision"].(map[string]any)["id"], "idempotencyKey": "matrix-" + step.op, "acknowledgeOpenComments": true}, 200)
	}
	t.Run("WordExportAudit", func(t *testing.T) {
		testReportWordAudit(t, st, id, cookies["reviewer"])
	})
	t.Run("AllReportRoutesIsolateProjectData", func(t *testing.T) {
		material, err := st.DocReportOperation(t.Context(), repo.DocReportActor{ID: users["writer"].ID}, "upload", repo.DocReportRequest{ProjectID: p.ID, ReportID: id, Upload: &repo.DocReportUpload{Name: "notes.txt", Mime: "text/plain", Content: []byte("Synthetic")}})
		if err != nil {
			t.Fatal(err)
		}
		buf, err := json.Marshal(material)
		if err != nil {
			t.Fatal(err)
		}
		var m struct{ ID string }
		if err = json.Unmarshal(buf, &m); err != nil || m.ID == "" {
			t.Fatal(err)
		}

		learning := repo.DocReportLearning{ID: "learning-fixture", ReportID: id, ProjectID: p.ID, Status: "proposed", Scope: "report", ScopeReportID: id, Kind: "experience", Title: "合成经验", Body: "核对数字与单位。", Audience: "both", RowVersion: 1, Version: 1}
		if err := st.DB.Create(&learning).Error; err != nil {
			t.Fatal(err)
		}
		suggestion := repo.DocReportSuggestion{ID: "suggest-fixture", ReportID: id, ProjectID: p.ID, RequestedBy: users["writer"].ID, Status: "pending", Kind: "write", ExpiresAt: time.Now().UTC().Add(time.Minute)}
		binding := repo.DocReportBinding{ID: "binding-fixture", ReportID: id, ProjectID: p.ID, OwnerUserID: users["writer"].ID, Sharing: "project", Mode: "allowlist", Status: "pending_approval", RowVersion: 1}
		if err := st.DB.Create(&suggestion).Error; err != nil {
			t.Fatal(err)
		}
		if err := st.DB.Create(&binding).Error; err != nil {
			t.Fatal(err)
		}
		// Every registered report route receives a request for an existing
		// resource in this synthetic project from a signed-in non-member.
		for _, route := range g.Routes() {
			resource := ""
			if strings.Contains(route.Path, ":resource") {
				collection := strings.Split(route.Path, "/")[2]
				resource = map[string]string{"doc-report-materials": m.ID, "doc-report-suggestions": suggestion.ID, "doc-report-knowledge": binding.ID, "doc-report-comments": comment["id"].(string), "doc-report-learnings": learning.ID}[collection]
				if resource == "" {
					t.Fatalf("missing resource fixture for %s", route.Path)
				}
			}
			target := strings.NewReplacer(":projectId", p.ID, ":id", id, ":userId", strconv.FormatInt(users["writer"].ID, 10), ":sid", d0["sections"].([]any)[0].(map[string]any)["sectionId"].(string), ":ref", "v1", ":resource", resource).Replace(route.Path)
			if strings.Contains(target, ":") {
				t.Fatalf("missing fixture for %s", route.Path)
			}
			req("platform", route.Method, target, map[string]string{"projectId": p.ID, "markdown": "Synthetic"}, 404)
			req("outsider", route.Method, target, map[string]string{"projectId": p.ID, "markdown": "Synthetic"}, 404)
		}
		approve := map[string]any{"rowVersion": 1, "scope": "platform", "audience": "both", "decision": "approve"}
		decision := "/api/doc-report-learnings/" + learning.ID + "/decide"
		req("owner", "POST", decision, approve, 403)
		req("token", "POST", decision, approve, 403)
		req("reviewer", "POST", path+"/releases/v1/rsi", map[string]string{}, 403)
		req("token", "POST", path+"/releases/v1/rsi", map[string]string{}, 403)
		if err := st.SetUserPlatformRole(users["owner"].ID, domain.PlatformRoleAdmin); err != nil {
			t.Fatal(err)
		}
		req("owner", "POST", decision, approve, 400)
		approve["confirmNoConfidentialData"] = true
		req("owner", "POST", decision, approve, 200)
	})
	t.Setenv("AGENTFLOW_DOC_REPORTS_ADMIN_READ", "true")
	req("platform", "GET", path, nil, 200)
	req("platform", "POST", path+"/actions/submit", submit, 403)
	var count int64
	if err := st.DB.Table("doc_report_events").Where("action = ? AND report_id = ?", "admin_read", id).Count(&count).Error; err != nil || count != 1 {
		t.Fatal(count, err)
	}
	current, _ := st.Project(p.ID)
	current.Members = current.Members[1:]
	if err := st.PutProject(current); err != nil {
		t.Fatal(err)
	}
	req("writer", "GET", path, nil, 404)
}
func tokenHashForDocTest() string {
	return fmt.Sprintf("%x", sha256.Sum256([]byte("afp_synthetic_docreport")))
}
