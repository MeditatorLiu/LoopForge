//go:build relay_test_adapter

package httpapi

import (
	"encoding/json"
	"errors"
	"gorm.io/gorm"
	"reflect"
	"strings"
	"time"

	"agentflow/internal/engine"
	"agentflow/internal/repo"
)

// Split the same repository and engine calls used by actions/sign to arrange
// the native revision change after the immutable release has been committed.
func (f *pipelineFixture) signWithRevisionDrift(path, runID string, input map[string]any, mode string) map[string]any {
	f.Helper()
	ctx := f.Context()
	id := strings.TrimPrefix(path, "/api/doc-reports/")
	var q repo.DocReportRequest
	b, _ := json.Marshal(input)
	if err := json.Unmarshal(b, &q); err != nil {
		f.Fatal(err)
	}
	q.ReportID = id
	actor := repo.DocReportActor{ID: f.users["signer"].ID, Interactive: true}
	if mode == "manual" {
		// Give the synthetic release its historical creation time on initial insert.
		if err := f.st.DB.Callback().Create().Before("gorm:create").Register("fixture:historical-release", func(tx *gorm.DB) {
			if tx.Statement.Table == "doc_report_releases" {
				tx.Statement.SetColumn("CreatedAt", time.Now().Add(-3*time.Minute))
			}
		}); err != nil {
			f.Fatal(err)
		}
	}
	v, err := f.st.DocReportOperation(ctx, actor, "pipeline_sign", q)
	if err != nil {
		f.Fatal(err)
	}
	dec := v.(repo.ReportDecision)
	run, ok := f.st.RunState(runID)
	if !ok {
		f.Fatal("missing run")
	}
	if err = f.st.PutRunAtRevision(run, run.Revision); err != nil {
		f.Fatal(err)
	}
	err = f.deps.engine.ApplyReportDecision(ctx, dec.Grant)
	if !engine.ReportRevisionConflict(err) {
		f.Fatalf("expected revision conflict, got %v", err)
	}
	if err = f.st.RecordReportControlResult(dec.Grant, err, true); err != nil {
		f.Fatal(err)
	}
	view := f.call("signer", "GET", path+"/pipeline", nil, 200)
	p := view["pipeline"].(map[string]any)
	info := p["signoffRecovery"].(map[string]any)
	retry := map[string]any{"releaseId": info["releaseId"], "decisionEventId": info["decisionEventId"]}
	f.call("reader", "POST", path+"/pipeline/retry-signoff", retry, 403)
	f.call("outside", "POST", path+"/pipeline/retry-signoff", retry, 404)
	if mode == "automatic" {
		f.call("signer", "POST", path+"/pipeline/retry-signoff", retry, 409)
	}
	result := dec.Response
	result["pipeline"] = view
	if err = f.st.CompletePipelineReceipt(ctx, actor.ID, id+"/pipeline_sign", q.IdempotencyKey, 200, result); err != nil {
		f.Fatal(err)
	}
	frozen := f.call("signer", "GET", path+"/revisions/v1", nil, 200)
	if mode == "manual" {
		// An unrelated service failure is audited and is not retried as revision drift.
		if err := f.st.RecordReportControlResult(dec.Grant, errors.New("synthetic unavailable executor"), false); err != nil {
			f.Fatal(err)
		}
		work, err := f.st.PendingSignoffWork(ctx, id)
		if err != nil {
			f.Fatal(err)
		}
		if _, _, _, ev := work.Grant.Binding(); ev != 0 {
			f.Fatal("non-version failure automatically retried")
		}
		f.call("signer", "POST", path+"/pipeline/retry-signoff", map[string]any{"releaseId": info["releaseId"], "decisionEventId": -1}, 400)
		if v := f.call("signer", "GET", path+"/pipeline", nil, 200); v["caps"].(map[string]any)["retrySignoff"] != true {
			f.Fatal("missing manual recovery")
		}

		for range 2 {
			f.call("signer", "POST", path+"/pipeline/retry-signoff", retry, 200)
		}
	} else {
		f.deps.engine.StartClaimLoop(f.Context())
		deadline := time.Now().Add(25 * time.Second)
		for time.Now().Before(deadline) {
			r, _ := f.st.RunState(runID)
			if r.Status == "succeeded" {
				break
			}
			time.Sleep(100 * time.Millisecond)
		}
		r, _ := f.st.RunState(runID)
		if r.Status != "succeeded" {
			f.Fatalf("automatic settlement did not finish: %s", r.Status)
		}
	}
	if got := f.call("signer", "GET", path+"/revisions/v1", nil, 200); !reflect.DeepEqual(frozen, got) {
		f.Fatal("signoff recovery changed v1")
	}
	var releases, signatures int64
	f.st.DB.Table("doc_report_releases").Where("report_id=?", id).Count(&releases)
	f.st.DB.Table("doc_report_events").Where("report_id=? AND action=? AND subject_id=?", id, "pipeline_sign", "signoff").Count(&signatures)
	if releases != 1 || signatures != 1 {
		f.Fatalf("releases=%d signatures=%d", releases, signatures)
	}
	// Normalize to the JSON envelope returned to actual callers.
	raw, _ := json.Marshal(result)
	var envelope map[string]any
	json.Unmarshal(raw, &envelope)
	return envelope
}

func (f *pipelineFixture) recoverLegacyDispatch(path, priorRun string, input map[string]any) map[string]any {
	f.Helper()
	id := strings.TrimPrefix(path, "/api/doc-reports/")
	ctx := f.Context()
	raw, _ := json.Marshal(input)
	var q repo.DocReportRequest
	json.Unmarshal(raw, &q)
	q.ReportID = id
	actor := repo.DocReportActor{ID: f.users["author"].ID, Interactive: true}
	ticket, err := f.st.DocReportOperation(ctx, actor, "pipeline_context", q)
	if err != nil {
		f.Fatal(err)
	}
	original, _ := f.st.RunState(priorRun)
	// Reconstruct the previously shipped ordering using the old delivery writer.
	if err = f.st.MarkIssueDeliveredFromSOPMRs(original.ExecutionContext.IssueID, nil, time.Now()); err != nil {
		f.Fatal(err)
	}
	h := docReportsHandlers{deps: f.deps}
	failed, err := h.dispatchReport(ctx, actor, q, ticket.(repo.ReportDispatch))
	if err != nil {
		f.Fatal(err)
	}
	if err = f.st.CompletePipelineReceipt(ctx, actor.ID, id+"/pipeline_context", q.IdempotencyKey, 200, failed); err != nil {
		f.Fatal(err)
	}
	v := f.call("author", "GET", path+"/pipeline", nil, 200)["pipeline"].(map[string]any)
	if v["status"] != "dispatch_failed" || v["runId"] != "" {
		f.Fatal("legacy failed state missing")
	}
	start := map[string]any{"expectedRowVersion": v["rowVersion"]}
	f.call("reader", "POST", path+"/pipeline/start", start, 403)
	resumed := f.call("author", "POST", path+"/pipeline/start", start, 200)
	f.call("author", "POST", path+"/pipeline/start", start, 409)
	if err = f.st.CompleteReportDelivery(ctx, original); err != nil {
		f.Fatal(err)
	}
	current := resumed["pipeline"].(map[string]any)
	if v["contextSnapshot"].(map[string]any)["id"] != current["contextSnapshot"].(map[string]any)["id"] || current["runId"] == "" {
		f.Fatal("retry did not reuse C2")
	}
	issue, _ := f.st.Issue(original.ExecutionContext.IssueID)
	if issue.ExecutionBlockedReason() != "" {
		f.Fatal("stale C1 delivery closed active C2")
	}
	var snapshots, tasks int64
	f.st.DB.Table("doc_report_context_snapshots").Where("report_id=?", id).Count(&snapshots)
	f.st.DB.Table("tasks").Where("issue_id=?", issue.ID).Count(&tasks)
	if snapshots != 2 || tasks != 2 {
		f.Fatalf("snapshots=%d tasks=%d", snapshots, tasks)
	}
	return resumed
}

// A terminal run may record workspace housekeeping after the user read its
// version. Reconfirm this exact predecessor and snapshot before one new try.
func (f *pipelineFixture) reviseSignedContext(path string, q map[string]any, prior string) map[string]any {
	f.Helper()
	endpoint := path + "/pipeline/context"
	res := f.request("author", "POST", endpoint, q)
	var v map[string]any
	if err := json.Unmarshal(res.Body.Bytes(), &v); err != nil {
		f.Fatal(err)
	}
	if res.Code == 200 {
		return v
	}
	if res.Code != 409 || v["code"] != "run_revision_conflict" {
		f.Fatalf("C2: %d %v", res.Code, v)
	}
	current := v["current"].(map[string]any)
	p := current["pipeline"].(map[string]any)
	if current["caps"].(map[string]any)["refreshContext"] != true || p["runId"] != prior || p["status"] != "released" || p["contextSnapshot"].(map[string]any)["id"] != q["baseSnapshotId"] {
		f.Fatal("changed predecessor requires re-evaluation")
	}
	f.Log("confirmed the same signed predecessor after a run revision conflict")
	q["expectedRunRevision"] = p["runRevision"]
	return f.call("author", "POST", endpoint, q, 200)
}
