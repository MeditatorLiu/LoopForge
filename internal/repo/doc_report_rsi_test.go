package repo

import (
	"agentflow/internal/docreport"
	"agentflow/internal/domain"
	"encoding/json"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestDocReportReleaseLearnings(t *testing.T) {
	st, err := OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	owner, report, sections := docReportFixture(t, st)
	reviewer := DocReportActor{ID: 822, Interactive: true}
	do := func(actor DocReportActor, action string, q DocReportRequest, want string) any {
		t.Helper()
		if q.ProjectID == "" && q.ResourceID == "" && q.ReportID == "" {
			q.ReportID = report.ID
		}
		got, err := st.DocReportOperation(t.Context(), actor, action, q)
		if err == nil && want != "" || err != nil && err.Error() != want {
			t.Fatalf("%s got %v want %q", action, err, want)
		}
		return got
	}
	act := func(u DocReportActor, op string, q DocReportRequest) {
		q.ExpectedStateVersion = report.StateVersion
		q.IdempotencyKey = drID("req")
		view := do(u, op, q, "").(map[string]any)
		report = view["report"].(DocReport)
	}
	body := "本文初稿"
	sec := sections[0].SectionID
	do(owner, "section", DocReportRequest{SectionID: sec, BaseVersion: 1, Body: &body}, "")
	act(owner, "submit", DocReportRequest{})
	act(reviewer, "claim", DocReportRequest{})
	body = "校审增加出处"
	do(reviewer, "section", DocReportRequest{SectionID: sec, BaseVersion: 2, Body: &body}, "")
	act(reviewer, "return", DocReportRequest{Summary: "请核对引文"})
	act(owner, "release", DocReportRequest{ExpectedRevisionID: report.LatestRevisionID, AcknowledgeOpenComments: true})
	frozen := do(owner, "snapshot", DocReportRequest{Ref: "v1"}, "").(DocReportSnapshot)
	start := DocReportRequest{Ref: "v1"}
	do(reviewer, "rsi", start, "forbidden")
	do(DocReportActor{ID: owner.ID}, "rsi", start, "forbidden")
	do(owner, "rsi", DocReportRequest{Ref: "rev-1"}, "record not found")
	run := do(owner, "rsi", start, "").(*DocReportRSIRun)
	do(owner, "rsi", start, "rsi_active")
	raw, _ := json.Marshal(run.Evidence)
	if !strings.Contains(string(raw), "请核对引文") || !strings.Contains(string(raw), "校审增加出处") {
		t.Fatal(string(raw))
	}
	makeResult := func(body string) *docreport.RSIOutput {
		return &docreport.RSIOutput{Skills: []docreport.LearningCandidate{{Title: "校审技能", Description: "按来源核对", Body: body, Audience: "both", SuggestedScope: "report", EvidenceRefs: []string{run.ReleaseID}}}}
	}
	finish := func(run *DocReportRSIRun, output *docreport.RSIOutput) {
		t.Helper()
		if !st.StartRSI(t.Context(), run.ID) {
			t.Fatal("not started")
		}
		run.TokensOut = 20
		if err := st.FinishRSI(t.Context(), owner, *run, output); err != nil {
			t.Fatal(err)
		}
	}
	finish(run, makeResult("逐条核对引用。"))
	second := do(owner, "rsi", start, "").(*DocReportRSIRun)
	encoded, _ := json.Marshal(second.Evidence)
	if string(encoded) != string(raw) {
		t.Fatal("release evidence not deterministic")
	}
	finish(second, makeResult("仅用于本次合成测试"))
	rows := do(owner, "learnings", DocReportRequest{ProjectID: report.ProjectID}, "").([]DocReportLearning)
	if len(rows) != 2 {
		t.Fatal(rows)
	}
	dec := func(actor DocReportActor, l DocReportLearning, d, scope string, confirm bool, want string) *DocReportLearning {
		t.Helper()
		out := do(actor, "learning_decision", DocReportRequest{ResourceID: l.ID, RowVersion: l.RowVersion, DocReportAIFields: DocReportAIFields{Decision: d}, DocReportRSIFields: DocReportRSIFields{Scope: scope, Audience: "both", ConfirmNoConfidentialData: confirm}}, want)
		if out == nil {
			return nil
		}
		return out.(*DocReportLearning)
	}
	original := rows[0]
	dec(reviewer, original, "approve", "report", false, "forbidden")
	dec(owner, original, "approve", "platform", true, "forbidden")
	if err := st.PutUser(domain.User{ID: owner.ID, LoginName: "rsi-owner", PlatformRole: domain.PlatformRoleAdmin}); err != nil {
		t.Fatal(err)
	}
	admin := owner
	admin.PlatformAdmin = true
	dec(admin, original, "approve", "platform", false, "confirm_public_learning")
	active := dec(owner, original, "approve", "report", false, "")
	dec(owner, original, "reject", "", false, "learning_conflict")
	dec(owner, rows[1], "reject", "", false, "")
	priorSkills := len(st.Skills())
	act(owner, "start_draft", DocReportRequest{})
	title := "同项目新报告"
	other := do(owner, "create", DocReportRequest{ProjectID: report.ProjectID, Title: &title, Writers: []int64{owner.ID}, Reviewers: []int64{reviewer.ID}}, "").(map[string]any)
	learningIDs := func(id, sid string) []string {
		result := do(owner, "write", DocReportRequest{ReportID: id, SectionID: sid, DocReportAIFields: DocReportAIFields{Mode: "draft"}}, "").(*DocReportJob)
		return result.Suggestion.LearningIDs
	}
	otherID := other["report"].(DocReport).ID
	otherSec := other["sections"].([]DocReportSection)[0].SectionID
	if !slices.Contains(learningIDs(report.ID, sec), active.ID) || slices.Contains(learningIDs(otherID, otherSec), active.ID) {
		t.Fatal("report scope")
	}
	proposal := dec(owner, *active, "revise", "", false, "")
	if proposal.Version != 2 || proposal.SupersedesID != active.ID {
		t.Fatal(proposal)
	}
	projectSkill := dec(owner, *proposal, "approve", "project", false, "")
	ids := learningIDs(otherID, otherSec)
	if !slices.Contains(ids, projectSkill.ID) || slices.Contains(ids, active.ID) || len(st.Skills()) != priorSkills {
		t.Fatal("project scope", ids)
	}
	publicCandidate := dec(owner, *projectSkill, "revise", "", false, "")
	public := dec(admin, *publicCandidate, "approve", "platform", true, "")
	skill, ok := st.Skill(public.CatalogSkillID)
	content, stored := st.SkillFileContent(skill.ID, "SKILL.md")
	if !ok || !skill.Shared || !stored || string(content) != public.Body {
		t.Fatal("approved skill catalog")
	}
	outsider := DocReportActor{ID: 985, Interactive: true}
	if err := st.PutProject(domain.Project{ID: "other-rsi-project", Name: "other", OwnerID: outsider.ID}); err != nil {
		t.Fatal(err)
	}
	yes := true
	do(outsider, "configure", DocReportRequest{ProjectID: "other-rsi-project", Enabled: &yes}, "")
	publicList := do(outsider, "learnings", DocReportRequest{ProjectID: "other-rsi-project", DocReportRSIFields: DocReportRSIFields{IncludePlatform: true}}, "").([]DocReportLearning)
	if len(publicList) != 1 || publicList[0].ID != public.ID || publicList[0].OriginRunID != "" || publicList[0].Rationale != "" || publicList[0].ReportID != "" {
		t.Fatal(publicList)
	}
	pending := dec(admin, *public, "revise", "", false, "")
	act(owner, "archive", DocReportRequest{})
	dec(admin, *pending, "approve", "platform", true, "forbidden")
	dec(admin, *pending, "reject", "", false, "forbidden")
	dec(admin, *pending, "retire", "", false, "learning_conflict")
	dec(admin, *public, "revise", "", false, "forbidden")
	dec(reviewer, *public, "retire", "", false, "forbidden")
	dec(DocReportActor{ID: owner.ID, PlatformAdmin: true}, *public, "retire", "", false, "forbidden")
	do(owner, "rsi", start, "forbidden")
	do(owner, "section", DocReportRequest{SectionID: sec, BaseVersion: 1, Body: &body}, "draft_frozen")
	do(owner, "write", DocReportRequest{SectionID: sec, DocReportAIFields: DocReportAIFields{Mode: "draft"}}, "forbidden")
	do(reviewer, "review", DocReportRequest{}, "forbidden")
	if !slices.Contains(learningIDs(otherID, otherSec), public.ID) {
		t.Fatal("archiving changed approved inheritance")
	}
	dec(outsider, *public, "retire", "", false, "record not found")
	dec(owner, *public, "retire", "", false, "forbidden")
	retired := dec(admin, *public, "retire", "", false, "")
	dec(admin, *public, "retire", "", false, "learning_conflict")
	if retired.Status != "retired" || retired.RowVersion != public.RowVersion+1 {
		t.Fatal(retired)
	}
	if slices.Contains(learningIDs(otherID, otherSec), public.ID) {
		t.Fatal("retired learning still active")
	}
	skill, _ = st.Skill(public.CatalogSkillID)
	if !strings.HasPrefix(skill.Description, "[已退役]") {
		t.Fatal(skill.Description)
	}
	var audit []docReportEvent
	if err := st.DB.Where("report_id=? AND subject_id=? AND action='learning_retire'", report.ID, public.ID).Find(&audit).Error; err != nil {
		t.Fatal(err)
	}
	if len(audit) != 1 || audit[0].ActorID != owner.ID || audit[0].FromState != "approved" || audit[0].ToState != "retired" {
		t.Fatal(audit)
	}
	publicList = do(outsider, "learnings", DocReportRequest{ProjectID: "other-rsi-project", DocReportRSIFields: DocReportRSIFields{IncludePlatform: true}}, "").([]DocReportLearning)
	if len(publicList) != 0 {
		t.Fatal("retired platform entry is still offered", publicList)
	}
	act(owner, "unarchive", DocReportRequest{})
	// Reviewing the old release after a later cycle must not absorb the new revisions.
	act(owner, "submit", DocReportRequest{})
	act(reviewer, "claim", DocReportRequest{})
	act(reviewer, "complete_review", DocReportRequest{Summary: "仅限第二周期的人工意见"})
	act(owner, "release", DocReportRequest{ExpectedRevisionID: report.LatestRevisionID, AcknowledgeOpenComments: true})
	later := do(owner, "rsi", start, "").(*DocReportRSIRun)
	for _, e := range later.Evidence {
		if strings.Contains(e.Text, "仅限第二周期") {
			t.Fatal(e)
		}
	}
	if !slices.ContainsFunc(later.Evidence, func(e docreport.CycleEvidence) bool { return e.Kind == "avoid" }) {
		t.Fatal("missing rejection feedback")
	}
	copied := strings.Repeat("乙", 201)
	do(owner, "upload", DocReportRequest{ProjectID: report.ProjectID, Upload: &DocReportUpload{Name: "原始资料.txt", Content: []byte(copied)}}, "")
	finish(later, makeResult(copied))
	runs := do(owner, "rsi_runs", DocReportRequest{}, "").([]DocReportRSIRun)
	if runs[0].Status != "failed" || runs[0].Error != "material_overlap" {
		t.Fatal(runs[0].Status, runs[0].Error)
	}
	prj, _ := st.Project(report.ProjectID)
	if err := st.PutRun(domain.Run{ID: "synthetic-replay", WorkflowID: "fixture", CreatedAt: time.Now().UTC(), ExecutionContext: domain.TelemetryContext{ProjectID: prj.ID, Purpose: domain.RunPurposeEvolutionReplay}, Usage: domain.TokenUsage{TotalTokens: 9}}); err != nil {
		t.Fatal(err)
	}
	if err := st.PutEvolutionBudget(prj.ID, domain.EvoBudgetConfig{MonthlyTokenLimit: 65}); err != nil {
		t.Fatal(err)
	}
	do(owner, "rsi", start, "rsi_budget_exceeded")
	if after := do(owner, "snapshot", DocReportRequest{Ref: "v1"}, "").(DocReportSnapshot); after.Hash != frozen.Hash || !after.CreatedAt.Equal(frozen.CreatedAt) {
		t.Fatal("release modified")
	}
	if err := st.DB.Model(&DocReportRSIRun{}).Where("id=?", later.ID).Updates(map[string]any{"status": "running", "expires_at": time.Now().UTC().Add(-time.Hour)}).Error; err != nil {
		t.Fatal(err)
	}
	if v := do(owner, "rsi_runs", DocReportRequest{}, "").([]DocReportRSIRun)[0]; v.Error != "ai_expired" {
		t.Fatal(v)
	}
}
