//go:build relay_test_adapter

package httpapi

import (
	"agentflow/internal/tracker"
	"bytes"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"os"
	"reflect"
	"strings"
	"testing"
	"time"
)

func (f *pipelineFixture) relay(method, path string, body any) (int, []byte) {
	f.Helper()
	raw, _ := json.Marshal(body)
	r := httptest.NewRequest(method, "/api/test-ai-relay/requests"+path, bytes.NewReader(raw))
	r.Header.Set("Authorization", "Relay "+os.Getenv("AGENTFLOW_TEST_AI_RELAY_TOKEN"))
	r.Header.Set("Content-Type", "application/json")
	res := httptest.NewRecorder()
	f.g.ServeHTTP(res, r)
	return res.Code, res.Body.Bytes()
}

// A developer smoke with an independent synthetic transport brief. The
// coordinated dot writing/review acceptance uses another project and session.
func TestReportRelayNativeDispatch(t *testing.T) {
	runNativeReportSmoke(t, false, "")
}
func TestReportMergeRedraftToSignoff(t *testing.T) { runNativeReportSmoke(t, true, "") }
func TestReportSignoffSettlement(t *testing.T) {
	for _, mode := range []string{"automatic", "manual"} {
		t.Run(mode, func(t *testing.T) { runNativeReportSmoke(t, false, mode) })
	}
}
func runNativeReportSmoke(t *testing.T, stale bool, recovery string) {
	f := newPipelineFixture(t, true)
	base := "/api/doc-report-spaces/" + f.project
	body := f.taskBody()
	var p map[string]any
	const human = "人工备注：冷藏柜位乙。"
	if stale {
		old := f.historicalReport()
		report := old["report"].(map[string]any)
		path := "/api/doc-reports/" + report["id"].(string)
		sid := old["sections"].([]any)[0].(map[string]any)["sectionId"].(string)
		f.call("author", "PUT", path+"/sections/"+sid, map[string]any{"baseVersion": 1, "body": human}, 200)
		body["expectedStateVersion"], body["expectedStructureVersion"] = report["stateVersion"], report["structureVersion"]
		p = f.call("author", "POST", path+"/pipeline", body, 201)["pipeline"].(map[string]any)
	} else {
		out := f.call("author", "POST", base+"/tasks", body, 201)
		p = out["pipeline"].(map[string]any)["pipeline"].(map[string]any)
		if replay := f.call("author", "POST", base+"/tasks", body, 201); !reflect.DeepEqual(replay, out) {
			t.Fatal("create replay differs")
		}
	}
	runID := p["runId"].(string)
	if runID == "" {
		t.Fatal("missing run")
	}
	path := "/api/doc-reports/" + p["reportId"].(string)
	drafts := 0
	merged := false
	var sessions = map[string]bool{}
	reviews := 0
	sawFeedback := false
	deadline := time.Now().Add(90 * time.Second)
	for time.Now().Before(deadline) {
		status, b := f.relay("GET", "?projectId="+f.project, nil)
		if status != 200 {
			t.Fatal(status, string(b))
		}
		var requests []map[string]any
		if err := json.Unmarshal(b, &requests); err != nil {
			t.Fatal(err)
		}
		if len(requests) == 0 {
			r, ok := f.st.RunProgress(runID)
			if !ok {
				t.Fatal("missing run")
			}
			if n := r.Nodes["signoff"]; n != nil && n.Status == "waiting_approval" {
				path := "/api/doc-reports/" + p["reportId"].(string)
				view := f.call("signer", "GET", path+"/pipeline", nil, 200)
				if stale && !merged {
					d := view["decision"].(map[string]any)
					if d["gate"] != "needs_merge" || d["merge"].(map[string]any)["sections"].([]any)[0].(map[string]any)["current"] != human || view["caps"].(map[string]any)["sign"] != false {
						t.Fatalf("unsafe merge projection: %v", d)
					}
					payload := map[string]any{"action": "merge_ai", "decisionId": d["id"], "gate": d["gate"], "expectedRunRevision": view["pipeline"].(map[string]any)["runRevision"], "idempotencyKey": "fresh-human-baseline"}
					f.call("reader", "POST", path+"/pipeline/decide", payload, 403)
					f.call("author", "POST", path+"/pipeline/decide", payload, 200)
					for _, member := range []string{"author", "signer", "reader"} {
						detail := f.call(member, "GET", path, nil, 200)
						edit := detail["latestRevision"].(map[string]any)
						if edit["kind"] != "edit" || edit["reviewId"] != "" || detail["openRound"] != nil || detail["sections"].([]any)[0].(map[string]any)["body"] != human {
							t.Fatalf("%s could not read the frozen merge baseline", member)
						}
					}
					f.call("outside", "GET", path, nil, 404)
					merged = true
					continue
				}
				dec, ok := view["decision"].(map[string]any)
				if !ok || dec["gate"] != "signoff" {
					t.Fatalf("expected signoff: %+v", view)
				}
				pipeline := view["pipeline"].(map[string]any)
				sign := map[string]any{"expectedDraftRevisionId": dec["draftRevisionId"], "expectedStateVersion": dec["stateVersion"], "expectedStructureVersion": dec["structureVersion"], "expectedOpenComments": dec["openComments"], "expectedRunRevision": pipeline["runRevision"], "idempotencyKey": "e3e785f8-ec6d-429c-9488-e3757241958f", "bump": "major", "note": "核对两箱合成运输记录"}
				f.call("author", "POST", path+"/actions/sign", sign, 403)
				f.call("reader", "POST", path+"/actions/sign", sign, 403)
				var issued map[string]any
				if recovery != "" {
					issued = f.signWithRevisionDrift(path, runID, sign, recovery)
				} else {
					issued = f.call("signer", "POST", path+"/actions/sign", sign, 200)
				}
				if recovery != "automatic" {
					f.deps.engine.StartClaimLoop(t.Context())
				}
				if issued["release"].(map[string]any)["label"] != "v1" {
					t.Fatal(issued)
				}
				frozen := f.call("signer", "GET", path+"/revisions/v1", nil, 200)
				history := f.call("signer", "GET", path+"/revisions", nil, 200)
				if history["releases"].([]any)[0].(map[string]any)["releasedByName"] != "pipe-signer" || history["revisions"].([]any)[0].(map[string]any)["authorName"] == "" {
					t.Fatal("missing history attribution")
				}
				if frozen["pipelineRunId"] != runID || frozen["signoffNote"] != sign["note"] || frozen["provenance"].(map[string]any)["isTestRelay"] != true {
					t.Fatal("missing frozen provenance")
				}
				if !strings.Contains(frozen["sections"].([]any)[0].(map[string]any)["body"].(string), "两箱") {
					t.Fatal(frozen)
				}
				replay := f.call("signer", "POST", path+"/actions/sign", sign, 200)
				if replay["release"].(map[string]any)["id"] != issued["release"].(map[string]any)["id"] {
					t.Fatal("duplicate release")
				}
				if dec["draftLabel"] != pipeline["draft"].(map[string]any)["label"] || !stale && dec["draftLabel"] != "rev-2" || dec["reviewSummary"].(map[string]any)["rounds"] != float64(reviews) {
					t.Fatalf("sign confirmation lacks draft/review: %v", dec)
				}
				sum := dec["reviewSummary"].(map[string]any)
				findings := view["findings"].([]any)
				if len(findings) != 3 || sum["open"] != float64(1) || findings[0].(map[string]any)["status"] != "resolved" || findings[1].(map[string]any)["status"] != "resolved" || findings[2].(map[string]any)["raw"] == nil || findings[0].(map[string]any)["resolvedIn"] != dec["draftLabel"] {
					t.Fatalf("signoff findings %v %v", sum, findings)
				}
				if stale && !strings.Contains(frozen["sections"].([]any)[0].(map[string]any)["body"].(string), human) {
					t.Fatal("lost human edit")
				}
				if (!stale && len(sessions) != 6) || (stale && len(sessions) != 8) || !sawFeedback {
					t.Fatal(sessions)
				}
				var released map[string]any
				deadline := time.Now().Add(27 * time.Second)
				for time.Now().Before(deadline) {
					v := f.call("author", "GET", path+"/pipeline", nil, 200)
					released = v["pipeline"].(map[string]any)
					if released["status"] == "released" && v["caps"].(map[string]any)["refreshContext"] == true {
						break
					}
					time.Sleep(100 * time.Millisecond)
				}
				if released["status"] != "released" {
					t.Fatalf("signed delivery did not settle: run=%s pipeline=%v native=%v", runID, released["status"], released["runStatus"])
				}
				ctxReq := map[string]any{"baseSnapshotId": released["contextSnapshot"].(map[string]any)["id"], "rerunFrom": "draft", "expectedRunRevision": released["runRevision"], "idempotencyKey": "synthetic-context-rerun", "note": "从已签发运输稿起草修订"}
				f.call("reader", "POST", path+"/pipeline/context", ctxReq, 403)
				if recovery == "automatic" {
					old := map[string]any{}
					for k, v := range ctxReq {
						old[k] = v
					}
					old["expectedRunRevision"] = 0
					conflict := f.call("author", "POST", path+"/pipeline/context", old, 409)
					current := conflict["current"].(map[string]any)["pipeline"].(map[string]any)
					if conflict["code"] != "run_revision_conflict" || current["runId"] != runID || current["status"] != "released" {
						t.Fatal("missing current released view")
					}
				}
				var revised map[string]any
				if recovery == "manual" {
					revised = f.recoverLegacyDispatch(path, runID, ctxReq)
				} else {
					revised = f.reviseSignedContext(path, ctxReq, runID)
				}
				child := revised["pipeline"].(map[string]any)
				if child["runId"] == runID || child["runId"] == "" || child["contextSnapshot"].(map[string]any)["seq"] != float64(2) {
					var reason string
					f.st.DB.Table("doc_report_events").Select("payload_json").Where("report_id=? AND action=?", p["reportId"], "pipeline_dispatch").Order("id DESC").Limit(1).Scan(&reason)
					t.Fatalf("successor %v: %s", child["status"], reason)
				}
				displayedDraft := child["draft"].(map[string]any)
				if displayedDraft["contextSnapshotId"] != ctxReq["baseSnapshotId"] || displayedDraft["contextSnapshotSeq"] != float64(1) || displayedDraft["revisionId"] != dec["draftRevisionId"] || displayedDraft["isTestRelay"] != true || displayedDraft["executorId"] != "relay-test" {
					t.Fatalf("C2 misattributes prior draft: %v", displayedDraft)
				}
				if got := f.call("author", "POST", path+"/pipeline/context", ctxReq, 200); recovery != "manual" && !reflect.DeepEqual(revised, got) {
					t.Fatal("replayed context differs")
				}
				if got := f.call("author", "GET", path+"/revisions/v1", nil, 200); !reflect.DeepEqual(got, frozen) {
					t.Fatal("revision changed the frozen release")
				}
				for range 50 {
					_, b = f.relay("GET", "?projectId="+f.project, nil)
					var jobs []map[string]any
					json.Unmarshal(b, &jobs)
					if len(jobs) > 0 {
						if jobs[0]["nodeId"] != "draft" {
							t.Fatal("wrong restart", jobs)
						}
						return
					}
					time.Sleep(50 * time.Millisecond)
				}
				t.Fatal("no draft on C2")

				return
			}
			if r.Status == "failed" || r.Status == "waiting" {
				for _, n := range r.Nodes {
					if n.Error != "" {
						t.Log(n.NodeID, n.Status, n.Error)
					}
				}
				t.Fatalf("unexpected run %s last event %v", r.Status, r.Events)
			}
			time.Sleep(100 * time.Millisecond)
			continue
		}
		id := requests[0]["requestId"].(string)
		node := requests[0]["nodeId"].(string)
		status, b = f.relay("GET", "/"+id, nil)
		if status != 200 {
			t.Fatal(status, string(b))
		}
		var env struct {
			IdempotencyKey, SessionID, ContextSnapshotID string
			Inputs                                       []struct{ Path, SHA256 string }
			Contract                                     []struct{ Path string }
		}
		if err := json.Unmarshal(b, &env); err != nil {
			t.Fatal(err)
		}
		if sessions[env.SessionID] {
			t.Fatal("session reused")
		}
		sessions[env.SessionID] = true
		source := ""
		var baseDraft struct {
			BaseRevisionID       string
			BaseStructureVersion int
			Sections             []struct{ SectionID, Body string }
		}
		for _, in := range env.Inputs {
			status, b = f.relay("GET", "/"+id+"/inputs?path="+in.Path, nil)
			if status != 200 {
				t.Fatal(status, in.Path, string(b))
			}
			if strings.Contains(in.Path, "/materials/") {
				if !strings.Contains(string(b), "两箱") {
					t.Fatal("material mismatch")
				}
				parts := strings.Split(in.Path, "/")
				source = strings.TrimSuffix(parts[len(parts)-1], ".txt") + "_1"
			}
			if strings.Contains(in.Path, "/review-feedback/") && strings.Contains(string(b), "箱数") {
				sawFeedback = true
			}
			if strings.HasSuffix(in.Path, "/base/draft.json") && baseDraft.BaseRevisionID == "" || strings.Contains(in.Path, "/handoff/draft-after-review-") || strings.Contains(in.Path, "/handoff/draft-after-merge-") && reviews < 2 {
				if err := json.Unmarshal(b, &baseDraft); err != nil {
					t.Fatal(err)
				}
			}
		}
		if source == "" {
			t.Fatal("no frozen material", node)
		}
		if node == "draft" {
			drafts++
			if stale && merged && drafts == 2 && (baseDraft.BaseRevisionID == "" || baseDraft.Sections[0].Body != human) {
				t.Fatalf("missing frozen human baseline %v", baseDraft)
			}
			if sawFeedback {
				v := f.call("signer", "GET", path+"/pipeline", nil, 200)
				items := v["findings"].([]any)
				if len(items) != 3 {
					t.Fatal(items)
				}
				for _, item := range items {
					if item.(map[string]any)["status"] != "open" {
						t.Fatal("resolved before edit", item)
					}
				}
			}
		}
		files := []map[string]string{}
		for _, contract := range env.Contract {
			var content string
			switch contract.Path {
			case "report/source-index.json":
				content = fmt.Sprintf(`{"sources":[{"id":%q,"title":"运输记录"}]}`, source)
			case "report/gaps.json":
				content = `{"gaps":[]}`
			case "report/outline.json":
				content = `{"sections":[{"key":"s1","heading":"运输"}]}`
			case "report/draft.md":
				content = "合成运输简报。两箱入库。"
			case "report/draft.json":
				if stale && !merged {
					baseDraft.BaseRevisionID = "obsolete-synthetic-revision"
				}
				text := "三箱暂计"
				if sawFeedback {
					text = "两箱已入库"
				}
				if stale && merged {
					text = human + text
				}
				sections := []map[string]any{}
				for i, s := range baseDraft.Sections {
					sections = append(sections, map[string]any{"key": fmt.Sprintf("s%d", i+1), "sectionId": s.SectionID, "heading": "运输记录", "body": text + "[[cite:" + source + "]]。", "gaps": []string{}})
				}
				data, _ := json.Marshal(map[string]any{"schema": "loopforge.report.draft/v1", "contextSnapshotId": env.ContextSnapshotID, "baseRevisionId": baseDraft.BaseRevisionID, "baseStructureVersion": baseDraft.BaseStructureVersion, "title": "合成运输简报", "sections": sections, "removedSectionIds": []string{}})
				content = string(data)
			case "report/review.json":
				content = `{"decision":"pass","findings":[],"resolvedFindingIds":["F2"]}`
			default:
				t.Fatal(contract)
			}
			files = append(files, map[string]string{"path": contract.Path, "content": content})
		}
		gate := map[string]any{"decision": "pass", "reason": "合成开发自测核对完成"}
		if node == "review" {
			reviews++
			if !sawFeedback && (!stale || merged) {
				gate = map[string]any{"decision": "rework", "reason": "补充箱数核对依据", "actionRequired": "注明箱数", "findings": []map[string]string{{"severity": "major", "title": "[F1][s1] 箱数需要修正", "evidence": fmt.Sprintf(`{"quote":"三箱暂计","sources":[{"id":%q,"excerpt":"两箱样品已入库"}],"suggestion":"核对数量"}`, source)},
					{"severity": "major", "title": "[F2][s1] 对照签收记录", "evidence": fmt.Sprintf(`{"sourceId":%q,"quote":"两箱样品已入库","suggestion":"以签收单为据"}`, source)},
					{"severity": "minor", "title": "[F3][s1] 原件没有这句摘录", "evidence": fmt.Sprintf(`{"sourceId":%q,"quote":"缺少原件依据"}`, source)}}}
				files = nil
			}
		}
		status, b = f.relay("POST", "/"+id+"/response", map[string]any{"idempotencyKey": env.IdempotencyKey, "gate": gate, "files": files})
		if status != 200 {
			t.Fatal(node, status, string(b))
		}
	}
	t.Fatal("native dispatch did not reach signoff")
}

// This browser replay has its own synthetic transport project. It never
// handles the independently authored water-report acceptance sessions.
func TestReportPipelineBrowser(t *testing.T) {
	if os.Getenv("DOC_REPORT_BROWSER_TEST") != "1" {
		t.Skip("requires isolated local Chrome")
	}
	f := newPipelineFixture(t, true)
	f.taskBody() // Provision only the small transport record. Create via the browser.
	t.Setenv("DOC_REPORT_PIPELINE_BROWSER", f.project)
	runReportSpec(t, New(f.st, f.deps.engine, tracker.NewService(), "", ""), "14-report-pipeline.spec.mjs")
}
