package repo

import (
	"context"
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"agentflow/internal/domain"
)

func docReportFixture(t *testing.T, s *Store) (DocReportActor, DocReport, []DocReportSection) {
	t.Helper()
	project := drID("prj")
	owner := DocReportActor{ID: 821, Interactive: true}
	if err := s.PutProject(domain.Project{ID: project, Name: "synthetic report", OwnerID: owner.ID, Members: []domain.ProjectMember{{UserID: 822, Role: "member"}}}); err != nil {
		t.Fatal(err)
	}
	op := func(action string, q DocReportRequest) any {
		t.Helper()
		q.ProjectID = project
		out, err := s.DocReportOperation(context.Background(), owner, action, q)
		if err != nil {
			t.Fatal(action, err)
		}
		return out
	}
	yes := true
	op("configure", DocReportRequest{Enabled: &yes})
	op("roles", DocReportRequest{UserID: 821, Roles: []string{"writer", "reviewer"}})
	op("roles", DocReportRequest{UserID: 822, Roles: []string{"writer", "reviewer"}})
	title := "Report"
	out := op("create", DocReportRequest{Title: &title, Writers: []int64{821, 822}, Reviewers: []int64{821, 822}}).(map[string]any)
	return owner, out["report"].(DocReport), out["sections"].([]DocReportSection)
}
func docReportConcurrency(t *testing.T, s *Store) {
	t.Helper()
	owner, report, sections := docReportFixture(t, s)
	other := DocReportActor{ID: 822, Interactive: true}
	type result struct {
		out any
		err error
	}
	race := func(ops ...func() (any, error)) []result {
		start := make(chan struct{})
		ch := make(chan result, len(ops))
		for _, op := range ops {
			go func() { <-start; out, err := op(); ch <- result{out, err} }()
		}
		close(start)
		var results []result
		for range ops {
			results = append(results, <-ch)
		}
		return results
	}
	edit := func(actor DocReportActor, i, version int, body string) func() (any, error) {
		return func() (any, error) {
			return s.DocReportOperation(context.Background(), actor, "section", DocReportRequest{ReportID: report.ID, SectionID: sections[i].SectionID, BaseVersion: version, Body: &body})
		}
	}
	winners := 0
	for _, res := range race(edit(owner, 0, 1, "First"), edit(other, 0, 1, "Second")) {
		var p *DocReportError
		if res.err == nil {
			winners++
			continue
		}
		if !errors.As(res.err, &p) || p.Code != "section_conflict" || p.Current.(DocReportSection).Version != 2 {
			t.Fatal(res.err)
		}
	}
	if winners != 1 {
		t.Fatalf("expected one winner; got %d", winners)
	}
	for _, res := range race(edit(owner, 0, 2, "Third"), edit(other, 1, 1, "Fourth")) {
		if res.err != nil {
			t.Fatal(res.err)
		}
	}
	if _, err := s.DocReportOperation(context.Background(), owner, "order", DocReportRequest{ReportID: report.ID, BaseStructureVersion: 0}); err == nil || err.Error() != "structure_conflict" {
		t.Fatal(err)
	}
	submit := func() (any, error) {
		return s.DocReportOperation(context.Background(), owner, "submit", DocReportRequest{ReportID: report.ID, ExpectedStateVersion: 1, IdempotencyKey: drID("request")})
	}
	for _, res := range race(submit, edit(other, 0, 3, "Last edit")) {
		if res.err != nil && res.err.Error() != "draft_frozen" {
			t.Fatal(res.err)
		}
	}
	var rev docReportRevision
	var blob docReportBlob
	var saved DocReportSection
	for _, stmt := range []error{s.DB.Where("report_id = ?", report.ID).Take(&rev).Error, s.DB.Where("hash = ?", rev.ContentHash).Take(&blob).Error, s.DB.Where("report_id = ? AND section_id = ?", report.ID, sections[0].SectionID).Take(&saved).Error} {
		if stmt != nil {
			t.Fatal(stmt)
		}
	}
	if digest(blob.Content) != blob.Hash || !strings.Contains(blob.Content, saved.Body) {
		t.Fatal("snapshot did not match committed draft")
	}
}
func TestDocReportConcurrency(t *testing.T) {
	s, err := OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	docReportConcurrency(t, s)
}
func TestDocReportAuditRollback(t *testing.T) {
	s, err := OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	actor, r, sections := docReportFixture(t, s)
	if err = s.DB.Exec("CREATE TRIGGER reject_audit BEFORE INSERT ON doc_report_events BEGIN SELECT RAISE(ABORT, 'simulated audit failure'); END").Error; err != nil {
		t.Fatal(err)
	}
	body := "new draft"
	_, err = s.DocReportOperation(context.Background(), actor, "section", DocReportRequest{ReportID: r.ID, SectionID: sections[0].SectionID, BaseVersion: 1, Body: &body})
	if err == nil {
		t.Fatal("expected rollback")
	}
	var saved DocReportSection
	if err = s.DB.Where("report_id = ? AND section_id = ?", r.ID, sections[0].SectionID).Take(&saved).Error; err != nil || saved.Version != 1 || saved.Body != "" {
		t.Fatal(saved, err)
	}
}

func TestDocReportSubmitPreconditions(t *testing.T) {
	s, err := OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	owner, report, sections := docReportFixture(t, s)
	run := func(action string, q DocReportRequest, want string) {
		t.Helper()
		q.ReportID = report.ID
		_, err := s.DocReportOperation(context.Background(), owner, action, q)
		if (err == nil && want != "") || (err != nil && err.Error() != want) {
			t.Fatalf("%s: %v want %s", action, err, want)
		}
	}
	submit := DocReportRequest{IdempotencyKey: "repeat-after-validation", ExpectedStateVersion: 1}
	run("submit", submit, "empty_submission")
	heading, body := "", "Synthesis"
	run("section", DocReportRequest{BaseVersion: 1, SectionID: sections[0].SectionID, Heading: &heading, Body: &body}, "")
	run("submit", submit, "empty_heading")
	heading = "Summary"
	run("section", DocReportRequest{BaseVersion: 2, SectionID: sections[0].SectionID, Heading: &heading}, "")
	run("patch", DocReportRequest{ExpectedStateVersion: 1, Reviewers: []int64{owner.ID}}, "")
	submit.ExpectedStateVersion = 2
	run("submit", submit, "eligible_reviewer_required")
	yes := true
	_, err = s.DocReportOperation(context.Background(), owner, "configure", DocReportRequest{ProjectID: report.ProjectID, Enabled: &yes, RowVersion: 1, Settings: &domain.DocReportSettings{AllowSelfReview: true}})
	if err != nil {
		t.Fatal(err)
	}
	// Failing the last insert rolls back all submission records together.
	if err = s.DB.Exec("CREATE TRIGGER fail_submit_audit BEFORE INSERT ON doc_report_events WHEN NEW.action='submit' BEGIN SELECT RAISE(ABORT, 'audit failure'); END").Error; err != nil {
		t.Fatal(err)
	}
	_, err = s.DocReportOperation(context.Background(), owner, "submit", DocReportRequest{ReportID: report.ID, IdempotencyKey: "audit-failure", ExpectedStateVersion: 2})
	if err == nil {
		t.Fatal("submit committed without an event")
	}
	for _, model := range []any{docReportRevision{}, docReportReview{}, docReportReceipt{}, docReportBlob{}} {
		var n int64
		if err = s.DB.Model(model).Count(&n).Error; err != nil || n != 0 {
			t.Fatal(model, n, err)
		}
	}
	if err = s.DB.Exec("DROP TRIGGER fail_submit_audit").Error; err != nil {
		t.Fatal(err)
	}
	run("submit", submit, "")
	submit.Note = "different"
	run("submit", submit, "idempotency_key_reused")
	now := time.Now().UTC()
	if err = s.SetProjectArchived(report.ProjectID, &now, owner.ID); err != nil {
		t.Fatal(err)
	}
	run("get", DocReportRequest{}, "")
	run("patch", DocReportRequest{Title: &heading, ExpectedStateVersion: 3}, "project_archived")
}

// Native report redrafts freeze a human edit before starting the next attempt.
// Manual submissions and reviewer edits retain their associated review round.
func TestReportDetailRevisionRound(t *testing.T) {
	s, err := OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	owner, report, sections := docReportFixture(t, s)
	body := "保留人工备注"
	if _, err = s.DocReportOperation(t.Context(), owner, "section", DocReportRequest{ReportID: report.ID, SectionID: sections[0].SectionID, BaseVersion: sections[0].Version, Body: &body}); err != nil {
		t.Fatal(err)
	}
	project, ok := s.Project(report.ProjectID)
	if !ok {
		t.Fatal("fixture project missing")
	}
	w := reportWorkspace{tx: s.DB, actor: owner, project: project, report: report, pipeline: &reportPipeline{ReportID: report.ID, ProjectID: report.ProjectID}}
	if _, err = w.freeze("edit", "", "人工修订", ""); err != nil {
		t.Fatal(err)
	}
	baseline := w.report.LatestRevisionID
	out, err := w.detail()
	if err != nil {
		t.Fatal(err)
	}
	detail := out.(map[string]any)
	if detail["latestRevision"].(docReportRevision).ID != baseline || detail["openRound"] != nil {
		t.Fatal("standalone edit must have a revision and no round")
	}
	if err = w.loadProjectRoles(); err != nil {
		t.Fatal(err)
	}
	if err = w.loadParticipants(); err != nil {
		t.Fatal(err)
	}
	if err = w.submit(DocReportRequest{}); err != nil {
		t.Fatal(err)
	}
	roundID := w.round.ID
	checkRound := func() {
		t.Helper()
		out, err := w.detail()
		if err != nil {
			t.Fatal(err)
		}
		d := out.(map[string]any)
		if d["openRound"].(docReportReview).ID != roundID || d["latestRevision"].(docReportRevision).ReviewID != roundID {
			t.Fatal("manual revision did not return its review round")
		}
	}
	checkRound()
	if _, err = w.freeze("reviewer_edit", roundID, "人工校审修订", ""); err != nil {
		t.Fatal(err)
	}
	checkRound()
}

func TestPipelineEditCapabilities(t *testing.T) {
	editable := []string{"paused", "failed", "needs_rerun", "awaiting_gaps", "awaiting_outline", "needs_merge"}
	locked := []string{"ready", "running", "dispatching", "dispatch_failed", "signed_pending_run"}
	states := append(append([]string{}, editable...), locked...)
	states = append(states, "awaiting_human_review", "awaiting_signoff", "blocked_no_ai", "released", "cancelled")
	for _, state := range states {
		for _, role := range []string{"assigned writer", "admin", "unassigned writer", "reviewer", "signer", "reader", "outside"} {
			for _, interactive := range []bool{false, true} {
				for _, node := range []string{"waiting_approval", "queued", "running"} {
					w := reportWorkspace{pipeline: &reportPipeline{Status: state}, report: DocReport{State: "drafting"}, caps: domain.DocReportCaps{Member: role != "outside", Interactive: interactive, AssignedWriter: role == "assigned writer", Writer: role == "unassigned writer", Admin: role == "admin", AssignedSigner: role == "signer", AssignedReviewer: role == "reviewer"}}
					run := domain.Run{Nodes: map[string]*domain.NodeRun{"step": {Status: node}}}
					want := interactive && (role == "assigned writer" || role == "admin") && slices.Contains(editable, state) && node == "waiting_approval"
					if got := w.canEditPipeline(run); got != want {
						t.Fatalf("edit(%s, %s, interactive=%v, node=%s)=%v", state, role, interactive, node, got)
					}
					if got := reportTextLocked(state, run); got != (slices.Contains(locked, state) || node != "waiting_approval") {
						t.Fatalf("lock mismatch for %s/%s", state, node)
					}
					w.report.State = "released"
					if w.canEditPipeline(run) {
						t.Fatal("released report admitted edit")
					}
					now := time.Now()
					w.project.ArchivedAt = &now
					w.report.State = "drafting"
					if w.canEditPipeline(run) {
						t.Fatal("archived project admitted edit")
					}
				}
			}
		}
	}
}

func TestReportMergeReviewTextLock(t *testing.T) {
	for _, tc := range []struct {
		status, draft, cite, review, other string
		writing                            bool
	}{
		{"needs_merge", "succeeded", "succeeded", "running", "pending", false},
		{"needs_merge", "succeeded", "succeeded", "queued", "pending", true},
		{"needs_merge", "succeeded", "succeeded", "running", "running", true},
		{"needs_merge", "succeeded", "succeeded", "running", "queued", true},
		{"needs_merge", "pending", "succeeded", "running", "pending", true},
		{"needs_merge", "succeeded", "pending", "running", "pending", true},
		{"running", "succeeded", "succeeded", "running", "pending", true},
		{"dispatching", "pending", "pending", "pending", "pending", true},
		{"paused", "succeeded", "succeeded", "running", "pending", true},
		{"needs_rerun", "succeeded", "succeeded", "running", "pending", true},
	} {
		run := domain.Run{Nodes: map[string]*domain.NodeRun{
			"draft": {Status: tc.draft}, "cite_check": {Status: tc.cite}, "review": {Status: tc.review}, "signoff": {Status: tc.other},
		}}
		if reportTextLocked(tc.status, run) != tc.writing || reportWriting(tc.status, run) != tc.writing {
			t.Errorf("unexpected draft lock for %+v", tc)
		}
	}
}

func TestReportNativeGateStatus(t *testing.T) {
	for _, tc := range []struct{ id, kind, gate, nodeStatus, message, want string }{
		{"outline_gate", "approval", "outline", "waiting_approval", "", "awaiting_outline"},
		{"human_review", "approval", "human_review", "waiting_approval", "", "awaiting_human_review"},
		{"signoff", "approval", "signoff", "waiting_approval", "", "awaiting_signoff"},
		{"gaps_check", "script", "", "failed", "exit status 3", "awaiting_gaps"},
		{"review", "agent", "", "waiting_approval", "", "needs_rerun"},
	} {
		run := domain.Run{WorkflowSnapshot: domain.WorkflowDefinition{Nodes: []domain.WorkflowNode{{ID: tc.id, Type: tc.kind, ReportGate: tc.gate}}},
			Nodes: map[string]*domain.NodeRun{tc.id: {Status: tc.nodeStatus, Error: tc.message}}}
		if status, _, node := reportRunStatus(run); status != tc.want || node != tc.id {
			t.Fatalf("%s/%s: got %s at %s", tc.id, tc.nodeStatus, status, node)
		}
		// At a different native gate, even a running reviewer alongside a
		// completed draft and cite_check cannot be the sole merge wait.
		if tc.id != "review" {
			run.Nodes["draft"] = &domain.NodeRun{Status: "succeeded"}
			run.Nodes["cite_check"] = &domain.NodeRun{Status: "succeeded"}
			run.Nodes["review"] = &domain.NodeRun{Status: "running"}
			if !reportTextLocked("needs_merge", run) {
				t.Fatalf("active reviewer at %s unlocked the text", tc.id)
			}
		}
	}
}
