package httpapi

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"agentflow/internal/domain"
	"agentflow/internal/repo"
)

// Simulate the worker boundary only. The actual report routes, run controls,
// revision ingestion, review gates and signed snapshots use the normal DB.
func (f *pipelineFixture) stoppedReport(gate, key string) (string, string) {
	f.Helper()
	f.deps.engine.ConfigureExecution("test-api", "", 0, false)
	base := "/api/doc-report-spaces/" + f.project
	cfg := f.call("author", "GET", base+"/ai-config", nil, 200)
	cfg["reviewerExecutor"] = map[string]string{"executorId": "claude"}
	cfg["gates"] = map[string]bool{"outline": gate != "merge_review"}
	f.call("author", "PUT", base+"/ai-config", cfg, 200)
	q := f.taskBody()
	q["start"], q["idempotencyKey"], q["title"] = false, key, key
	res := f.call("author", "POST", base+"/tasks", q, 201)
	p := res["pipeline"].(map[string]any)["pipeline"].(map[string]any)
	id := p["reportId"].(string)
	var stored struct{ DefinitionJSON string }
	if err := f.st.DB.Table("doc_report_pipelines").Select("definition_json").Where("report_id=?", id).Take(&stored).Error; err != nil {
		f.Fatal(err)
	}
	var wf domain.WorkflowDefinition
	if err := json.Unmarshal([]byte(stored.DefinitionJSON), &wf); err != nil {
		f.Fatal(err)
	}
	run := domain.Run{ID: "run-" + id, WorkflowID: wf.ID, WorkflowSnapshot: wf, CreatedAt: time.Now().UTC(), Status: "waiting", ExecutionContext: domain.TelemetryContext{IssueID: p["issueId"].(string), ProjectID: f.project, ResponsibleUserID: f.users["author"].ID}, Nodes: map[string]*domain.NodeRun{}}
	reached := false
	for _, node := range wf.Nodes {
		n := &domain.NodeRun{NodeID: node.ID, Status: "succeeded", Attempt: 1}
		if reached {
			n.Status, n.Attempt = "pending", 0
		}
		if node.ID == gate || gate == "merge_review" && node.ID == "review" {
			reached = true
			n.Status = "waiting_approval"
			if gate == "gaps_check" {
				n.Error = "exit status 3"
				n.Status, run.Status = "failed", "failed"
			}
			if gate == "draft" {
				n.Activity = "用户暂停"
				run.PauseRequested = true
			}
			if gate == "merge_review" {
				n.Status, run.Status, n.Attempt = "running", "running", 2
				run.Nodes["draft"].ReworkCount = 1
				run.Nodes["draft"].Attempt = 2
				run.Nodes["cite_check"].Attempt = 2
			}
			if gate == "review" {
				n.Status, run.Status = "failed", "failed"
			}
		}
		run.Nodes[node.ID] = n
	}
	if !reached {
		f.Fatal("unknown gate", gate)
	}
	files, err := f.st.ReportContextFiles(f.Context(), *wf.ReportContext)
	if err != nil {
		f.Fatal(err)
	}
	baseJSON := files["base/draft.json"]
	addFixtureArtifact(&run, "report-context", "base/draft.json", "base/draft.json", 1, baseJSON)
	if gate == "gaps_check" {
		addFixtureArtifact(&run, "organize", "gaps", "report/gaps.json", 1, `{"gaps":[{"blocking":true}]}`)
	}
	if gate == "review" || gate == "signoff" || gate == "merge_review" {
		draft := fixtureDraft(f.T, baseJSON, wf.ReportContext.SnapshotID)
		if gate == "signoff" || gate == "merge_review" {
			draft["baseRevisionId"] = "stale"
		}
		raw, _ := json.Marshal(draft)
		addFixtureArtifact(&run, "draft", "draft", "report/draft.json", run.Nodes["draft"].Attempt, string(raw))
		if gate == "signoff" {
			run.Nodes["review"].GateResult = &domain.GateResult{Decision: "pass"}
		}
	}
	if err := f.st.PutRun(run); err != nil {
		f.Fatal(err)
	}
	if err := f.st.DB.Table("doc_report_pipelines").Where("report_id=?", id).Updates(map[string]any{"run_id": run.ID, "status": "running"}).Error; err != nil {
		f.Fatal(err)
	}
	return "/api/doc-reports/" + id, run.ID
}

func addFixtureArtifact(run *domain.Run, node, name, path string, attempt int, body string) {
	run.Artifacts = append(run.Artifacts, domain.Artifact{ID: fmt.Sprintf("%s-art-%d", run.ID, len(run.Artifacts)), RunID: run.ID, NodeID: node, Name: name, Path: path, Attempt: attempt, Content: body, Size: int64(len(body)), SHA256: fmt.Sprintf("%x", sha256.Sum256([]byte(body))), CreatedAt: time.Now().UTC()})
}
func fixtureDraft(t *testing.T, base, snapshot string) map[string]any {
	t.Helper()
	var d struct {
		BaseRevisionID       string
		BaseStructureVersion int
		Sections             []repo.DocReportSection
	}
	if err := json.Unmarshal([]byte(base), &d); err != nil {
		t.Fatal(err)
	}
	sections := []map[string]string{}
	for i, s := range d.Sections {
		body := s.Body
		if body == "" {
			body = fmt.Sprintf("合成初稿 %d", i+1)
		}
		sections = append(sections, map[string]string{"key": fmt.Sprint(i + 1), "sectionId": s.SectionID, "heading": s.Heading, "body": body})
	}
	return map[string]any{"schema": "loopforge.report.draft/v1", "contextSnapshotId": snapshot, "baseRevisionId": d.BaseRevisionID, "baseStructureVersion": d.BaseStructureVersion, "title": "合成审核稿", "sections": sections}
}

func (f *pipelineFixture) assertDerivedControls(path, runID, issueID string) {
	f.Helper()
	f.g.Use(f.deps.runWriteGuard())
	runs := &runsHandlers{deps: f.deps}
	f.g.GET("/api/runs/:id", runs.run)
	f.g.POST("/api/runs/:id/pause", runs.run)
	issues := &issuesHandlers{deps: f.deps}
	f.g.GET("/api/issues/:id", issues.issue)
	for _, u := range []string{path, path + "/revisions", path + "/revisions/draft/export?format=md", "/api/runs/" + runID, "/api/issues/" + issueID} {
		f.call("outside", "GET", u, nil, 404)
	}
	if got := f.call("author", "POST", "/api/runs/"+runID+"/pause", nil, 409); got["code"] != "report_run_managed" {
		f.Fatal(got)
	}
}

func TestReportInterventionReviewFence(t *testing.T) {
	for _, scenario := range []struct{ gate, action string }{{"outline_gate", "approve"}, {"outline_gate", "return"}, {"gaps_check", "continue"}, {"draft", "resume"}, {"review", "retry"}, {"signoff", "merge_ai"}, {"signoff", "merge_choose"}, {"merge_review", "merge_ai"}, {"merge_review", "merge_choose"}} {
		gate := scenario.gate
		t.Run(gate+"/"+scenario.action, func(t *testing.T) {
			f := newPipelineFixture(t, false)
			path, runID := f.stoppedReport(gate, "合成验收")
			if gate == "merge_review" {
				// Exercise the assigned writer independently of the owner override.
				project, _ := f.st.Project(f.project)
				owner, err := f.st.CreateLocalAccount("pipe-owner", "Synthetic-Only-Report", false)
				if err != nil {
					t.Fatal(err)
				}
				project.OwnerID = owner.ID
				project.Members = append(project.Members, domain.ProjectMember{UserID: f.users["author"].ID, Role: "member"})
				if err := f.st.PutProject(project); err != nil {
					t.Fatal(err)
				}
			}
			detail := f.call("author", "GET", path, nil, 200)
			first := detail["sections"].([]any)[0].(map[string]any)
			editPath := path + "/sections/" + first["sectionId"].(string)
			runBefore, _ := f.st.RunState(runID)
			f.assertDerivedControls(path, runID, runBefore.ExecutionContext.IssueID)
			deniedBody := "非交互修改"
			_, botErr := f.st.DocReportOperation(t.Context(), repo.DocReportActor{ID: f.users["author"].ID}, "section", repo.DocReportRequest{ReportID: strings.TrimPrefix(path, "/api/doc-reports/"), SectionID: first["sectionId"].(string), BaseVersion: int(first["version"].(float64)), Body: &deniedBody})
			if e, ok := botErr.(*repo.DocReportError); !ok || e.Status != 403 {
				t.Fatalf("noninteractive edit: %v", botErr)
			}
			edit := map[string]any{"baseVersion": first["version"], "body": "人工核实后的文字"}
			for _, name := range []string{"signer", "reader"} {
				f.call(name, "PUT", editPath, edit, 403)
			}
			f.call("outside", "PUT", editPath, edit, 404)
			f.call("author", "POST", path+"/sections", edit, 403)
			f.call("author", "PUT", path+"/structure", edit, 403)
			f.call("author", "DELETE", editPath, edit, 403)
			// Two tabs saving the same version have precisely one winner.
			start := make(chan struct{})
			results := make(chan int, 2)
			for range 2 {
				go func() {
					<-start
					res := f.request("author", "PUT", editPath, edit)
					if res.Code == 409 && !strings.Contains(res.Body.String(), "section_conflict") {
						t.Error(res.Body.String())
					}
					results <- res.Code
				}()
			}
			close(start)
			a, b := <-results, <-results
			if !(a == 200 && b == 409 || a == 409 && b == 200) {
				t.Fatalf("concurrent results %d %d", a, b)
			}
			v := f.call("author", "GET", path+"/pipeline", nil, 200)
			d, _ := v["decision"].(map[string]any)
			p := v["pipeline"].(map[string]any)
			if v["caps"].(map[string]any)["edit"] != true {
				t.Fatal(v["caps"])
			}
			ctl := map[string]any{"idempotencyKey": "continue", "expectedRunRevision": p["runRevision"], "gate": d["gate"], "decisionId": d["id"]}
			controlPath := path + "/pipeline/decide"
			ctl["action"] = scenario.action
			switch scenario.action {
			case "return":
				ctl["targetNodeId"], ctl["note"] = "outline", "复核提纲"
			case "resume":
				controlPath = path + "/pipeline/resume"
			case "retry":
				controlPath = path + "/pipeline/retry"
				ctl["nodeId"], ctl["expectedAttempt"] = "review", 1
			case "merge_choose":
				queue := f.request("author", "GET", "/api/doc-report-spaces/"+f.project+"/decisions", nil)
				if queue.Code != 200 || !strings.Contains(queue.Body.String(), p["reportId"].(string)) {
					t.Fatal("missing merge decision", queue.Body)
				}
				if d["gate"] != "needs_merge" {
					t.Fatal(d)
				}
				ctl["action"] = "merge_choose"
				for _, choices := range []any{nil, []map[string]string{{"sectionId": "missing", "keep": "ai"}}} {
					ctl["sections"] = choices
					f.call("author", "POST", controlPath, ctl, 422)
				}
				var choices []map[string]string
				for i, s := range d["merge"].(map[string]any)["sections"].([]any) {
					keep := "ai"
					if i == 0 {
						keep = "current"
					}
					choices = append(choices, map[string]string{"sectionId": s.(map[string]any)["sectionId"].(string), "keep": keep})
				}
				ctl["sections"] = choices
				f.call("reader", "POST", controlPath, ctl, 403)
			}
			if gate == "merge_review" {
				if hold, err := f.st.ReportReviewNeedsMerge(t.Context(), runBefore); err != nil || !hold {
					t.Fatalf("stale review admission: hold=%v err=%v", hold, err)
				}
				if p["status"] != "needs_merge" || p["writing"] != false || d["nodeId"] != "draft" || runBefore.Nodes["review"].Status != "running" ||
					v["caps"].(map[string]any)["merge"] != true {
					t.Fatal("missing writer merge decision", p["status"], d, v["caps"])
				}
				for _, member := range []string{"signer", "reader"} {
					caps := f.call(member, "GET", path+"/pipeline", nil, 200)["caps"].(map[string]any)
					if caps["edit"] != false || caps["merge"] != false {
						t.Fatalf("%s: %v", member, caps)
					}
					f.call(member, "POST", controlPath, ctl, 403)
				}
				f.call("outside", "POST", controlPath, ctl, 404)
			}
			f.call("author", "POST", controlPath, ctl, 200)
			if gate == "merge_review" {
				resumed := f.call("author", "GET", path+"/pipeline", nil, 200)
				caps := resumed["caps"].(map[string]any)
				pipeline := resumed["pipeline"].(map[string]any)
				if pipeline["status"] != "running" || pipeline["writing"] != true || caps["edit"] != false || caps["merge"] != false {
					t.Fatal("resumed draft editable", resumed)
				}
			}
			edited := f.call("reader", "GET", path, nil, 200)["latestRevision"].(map[string]any)
			if edited["kind"] != "edit" || edited["reviewId"] != "" {
				t.Fatal(edited)
			}
			label := edited["label"].(string)
			for _, member := range []string{"author", "signer", "reader"} {
				f.call(member, "GET", path, nil, 200)
				f.call(member, "GET", path+"/revisions/"+label, nil, 200)
				f.call(member, "GET", path+"/diff?from="+label+"&to=draft", nil, 200)
			}
			f.call("outside", "GET", path+"/revisions/"+label, nil, 404)
			if audit := f.request("author", "GET", path+"/events", nil); strings.Count(audit.Body.String(), `"action":"section"`) != 1 {
				t.Fatal("unexpected section audit", audit.Body)
			}
			run, ok := f.st.RunState(runID)
			if !ok || run.Nodes["draft"].Status != "pending" || run.Nodes["review"].Status != "pending" {
				t.Fatal("draft and review must run again", run.Nodes)
			}
			var baseline, notes string
			for _, art := range run.Artifacts {
				if strings.HasPrefix(art.Path, "handoff/draft-after-human-") {
					baseline = art.Content
				}
				if art.Path == "handoff/human-edits.md" {
					notes = art.Content
				}
			}
			if !strings.Contains(baseline, "人工核实后的文字") || !strings.Contains(notes, "人工核实后的文字") || !strings.Contains(notes, fmt.Sprintf("修改人 #%d", f.users["author"].ID)) {
				t.Fatal("missing handoff", notes)
			}
			if scenario.action == "merge_choose" && !strings.Contains(baseline, "合成初稿 2") {
				t.Fatal("missing chosen AI chapter")
			}
			if got := f.call("author", "PUT", editPath, edit, 409); got["code"] != "report_run_managed" {
				t.Fatal(got)
			}
			f.call("signer", "POST", path+"/actions/sign", map[string]any{"idempotencyKey": "early", "expectedRunRevision": run.Revision}, 409)
			raw, _ := json.Marshal(fixtureDraft(t, baseline, run.WorkflowSnapshot.ReportContext.SnapshotID))
			run.Nodes["draft"].Attempt++
			addFixtureArtifact(&run, "draft", "draft", "report/draft.json", run.Nodes["draft"].Attempt, string(raw))
			for _, n := range run.WorkflowSnapshot.Nodes {
				if n.ID == "review" {
					break
				}
				run.Nodes[n.ID].Status = "succeeded"
			}
			run.Nodes["review"].Status = "running"
			if err := f.st.PutRun(run); err != nil {
				t.Fatal(err)
			}
			if hold, err := f.st.ReportReviewNeedsMerge(t.Context(), run); err != nil || hold {
				t.Fatalf("current review admission: hold=%v err=%v", hold, err)
			}
			v = f.call("author", "GET", path+"/pipeline", nil, 200)
			if v["pipeline"].(map[string]any)["writing"] != true || v["caps"].(map[string]any)["edit"] != false {
				t.Fatal("active review must lock the draft", v)
			}
			if out := f.call("author", "PUT", editPath, edit, 409); out["code"] != "report_run_managed" {
				t.Fatal(out)
			}
			v = f.call("signer", "GET", path+"/pipeline", nil, 200)
			if v["caps"].(map[string]any)["sign"] != false {
				t.Fatal("review still running")
			}
			run, _ = f.st.RunState(runID)
			run.Status = "waiting"
			run.Nodes["review"].Attempt++
			run.Nodes["review"].Status, run.Nodes["review"].GateResult = "succeeded", &domain.GateResult{Decision: "pass"}
			run.Nodes["signoff"].Status = "waiting_approval"
			if err := f.st.PutRun(run); err != nil {
				t.Fatal(err)
			}
			v = f.call("signer", "GET", path+"/pipeline", nil, 200)
			d = v["decision"].(map[string]any)
			if v["caps"].(map[string]any)["edit"] != false {
				t.Fatal("signoff manuscript editable")
			}
			f.call("author", "PUT", editPath, edit, 403)
			sign := map[string]any{"idempotencyKey": "reviewed-release", "expectedRunRevision": v["pipeline"].(map[string]any)["runRevision"], "expectedDraftRevisionId": d["draftRevisionId"], "expectedStateVersion": d["stateVersion"], "expectedStructureVersion": d["structureVersion"], "expectedOpenComments": 0, "bump": "major"}
			f.call("signer", "POST", path+"/actions/sign", sign, 200)
			frozen := f.call("reader", "GET", path+"/revisions/v1", nil, 200)
			if frozen["sections"].([]any)[0].(map[string]any)["body"] != "人工核实后的文字" {
				t.Fatal("unsigned text in v1")
			}
		})
	}
}

func TestReportSectionAccessAtGate(t *testing.T) {
	f := newPipelineFixture(t, false)
	path, runID := f.stoppedReport("outline_gate", "停在提纲")
	project, _ := f.st.Project(f.project)
	project.OwnerID = f.users["signer"].ID
	project.Members = append(project.Members, domain.ProjectMember{UserID: f.users["author"].ID, Role: "member"})
	if err := f.st.PutProject(project); err != nil {
		t.Fatal(err)
	}
	// One assigned writer, one project administrator with no writer assignment.
	for _, member := range []string{"author", "signer"} {
		v := f.call(member, "GET", path+"/pipeline", nil, 200)
		if v["caps"].(map[string]any)["edit"] != true {
			t.Fatalf("%s cannot edit", member)
		}
	}
	detail := f.call("author", "GET", path, nil, 200)
	s := detail["sections"].([]any)[0].(map[string]any)
	endpoint := path + "/sections/" + s["sectionId"].(string)
	edit := map[string]any{"body": "已核对", "baseVersion": s["version"]}
	bare := httptest.NewRequest("PUT", endpoint, strings.NewReader(`{"body":"relay","baseVersion":1}`))
	bare.Header.Set("Authorization", "Relay synthetic-isolated-fixture")
	res := httptest.NewRecorder()
	f.g.ServeHTTP(res, bare)
	if res.Code < 400 {
		t.Fatal("relay-only request edited a section", res.Code)
	}
	run, _ := f.st.RunState(runID)
	for _, state := range []string{"running", "queued"} {
		run.Nodes["draft"].Status = state
		if err := f.st.PutRun(run); err != nil {
			t.Fatal(err)
		}
		v := f.call("author", "GET", path+"/pipeline", nil, 200)
		if v["caps"].(map[string]any)["edit"] != false {
			t.Fatal("active node", state)
		}
		if out := f.call("author", "PUT", endpoint, edit, 409); out["code"] != "report_run_managed" {
			t.Fatal(out)
		}
		run, _ = f.st.RunState(runID)
	}
	run.Nodes["draft"].Status = "pending"
	if err := f.st.PutRun(run); err != nil {
		t.Fatal(err)
	}
	f.call("signer", "PUT", endpoint, edit, 200)
}

func TestReportActiveNodeAtMergeGate(t *testing.T) {
	f := newPipelineFixture(t, false)
	path, runID := f.stoppedReport("merge_review", "合并时仍有活动节点")
	section := f.call("author", "GET", path, nil, 200)["sections"].([]any)[0].(map[string]any)
	for _, active := range []struct{ node, status string }{{"signoff", "running"}, {"signoff", "queued"}, {"review", "queued"}} {
		run, _ := f.st.RunState(runID)
		run.Nodes["signoff"].Status = "pending"
		run.Nodes[active.node].Status = active.status
		if err := f.st.PutRun(run); err != nil {
			t.Fatal(err)
		}
		v := f.call("author", "GET", path+"/pipeline", nil, 200)
		p, caps := v["pipeline"].(map[string]any), v["caps"].(map[string]any)
		if p["status"] != "needs_merge" || p["writing"] != true || caps["merge"] != false || caps["edit"] != false {
			t.Fatalf("%+v: %+v", active, v)
		}
		edit := map[string]any{"body": "不应写入", "baseVersion": section["version"]}
		if got := f.call("author", "PUT", path+"/sections/"+section["sectionId"].(string), edit, 409); got["code"] != "report_run_managed" {
			t.Fatal(got)
		}
		d := v["decision"].(map[string]any)
		f.call("author", "POST", path+"/pipeline/decide", map[string]any{"action": "merge_ai", "gate": d["gate"], "decisionId": d["id"], "expectedRunRevision": p["runRevision"], "idempotencyKey": "active-node"}, 403)
	}
}

func TestReportMergeAfterLastReviewRework(t *testing.T) {
	f := newPipelineFixture(t, false)
	path, runID := f.stoppedReport("merge_review", "最后一次自动返工交回过期稿")
	run, _ := f.st.RunState(runID)
	for _, node := range run.WorkflowSnapshot.Nodes {
		if node.ID == "draft" {
			run.Nodes["draft"].ReworkCount = node.MaxReworks
		}
	}
	if err := f.st.PutRun(run); err != nil {
		t.Fatal(err)
	}
	v := f.call("author", "GET", path+"/pipeline", nil, 200)
	d := v["decision"].(map[string]any)
	if d["gate"] != "needs_merge" || v["caps"].(map[string]any)["merge"] != true {
		t.Fatal(v)
	}
	f.call("author", "POST", path+"/pipeline/decide", map[string]any{"action": "merge_ai", "gate": d["gate"], "decisionId": d["id"], "expectedRunRevision": v["pipeline"].(map[string]any)["runRevision"], "idempotencyKey": "merge-after-last-rework"}, 200)
	after, _ := f.st.RunState(runID)
	if after.Nodes["draft"].Status != "pending" || after.Nodes["draft"].ReworkCount < run.Nodes["draft"].ReworkCount {
		t.Fatal("merge must restart drafting with the automatic budget still exhausted", after.Nodes["draft"])
	}
}
