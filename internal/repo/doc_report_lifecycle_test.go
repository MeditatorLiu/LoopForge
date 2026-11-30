package repo

import (
	"context"
	"errors"
	"reflect"
	"testing"

	"agentflow/internal/domain"

	"gorm.io/gorm"
)

func TestDocReportLifecycle(t *testing.T) {
	s, err := OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	a, report, sections := docReportFixture(t, s)
	b := DocReportActor{ID: 822, Interactive: true}
	r := DocReportActor{ID: 823, Interactive: true}
	prj, _ := s.Project(report.ProjectID)
	prj.Members = append(prj.Members, domain.ProjectMember{UserID: r.ID, Role: "member"})
	if err = s.PutProject(prj); err != nil {
		t.Fatal(err)
	}
	do := func(actor DocReportActor, action string, q DocReportRequest, want string) any {
		t.Helper()
		if q.ProjectID == "" && q.ResourceID == "" {
			q.ReportID = report.ID
		}
		v, err := s.DocReportOperation(context.Background(), actor, action, q)
		if (err == nil && want != "") || (err != nil && err.Error() != want) {
			t.Fatalf("%s: got %v want %q", action, err, want)
		}
		return v
	}
	do(a, "roles", DocReportRequest{ProjectID: prj.ID, UserID: r.ID, Roles: []string{"reviewer"}}, "")
	report = do(a, "patch", DocReportRequest{Reviewers: []int64{a.ID, b.ID, r.ID}, ExpectedStateVersion: 1}, "").(map[string]any)["report"].(DocReport)
	trans := func(u DocReportActor, op string, q DocReportRequest, want string) map[string]any {
		t.Helper()
		q.ExpectedStateVersion = report.StateVersion
		q.IdempotencyKey = drID("req")
		out := do(u, op, q, want)
		if out == nil {
			return nil
		}
		data := out.(map[string]any)
		report = data["report"].(DocReport)
		return data
	}
	edit := func(u DocReportActor, i int, body string) {
		t.Helper()
		rows := do(u, "get", DocReportRequest{}, "").(map[string]any)["sections"].([]DocReportSection)
		do(u, "section", DocReportRequest{SectionID: rows[i].SectionID, BaseVersion: rows[i].Version, Body: &body}, "")
	}
	empty := DocReportRequest{}
	edit(a, 0, "初稿")
	edit(b, 1, "共同结论 [[cite:m1]]")
	trans(a, "submit", empty, "")
	trans(a, "claim", empty, "forbidden")
	trans(DocReportActor{ID: b.ID}, "claim", empty, "forbidden")
	trans(b, "claim", empty, "")
	edit(b, 0, "校审修订")
	trans(r, "complete_review", empty, "forbidden")
	trans(b, "unclaim", empty, "")
	trans(r, "claim", empty, "")
	trans(r, "complete_review", empty, "")
	if report.LastRevisionSeq != 2 {
		t.Fatal(report)
	}
	release := func(bump string, ack bool) DocReportRequest {
		return DocReportRequest{ExpectedRevisionID: report.LatestRevisionID, Bump: bump, AcknowledgeOpenComments: ack}
	}
	v1 := trans(b, "release", release("major", false), "")["latestRelease"].(docReportRelease)
	trans(a, "start_draft", empty, "")
	trans(a, "submit", empty, "")
	trans(b, "claim", empty, "")
	trans(b, "return", empty, "return_feedback_required")
	body := "请补单位"
	comment := do(b, "comment", DocReportRequest{Body: &body, SectionID: sections[0].SectionID, RevisionRef: "rev-3"}, "").(*docReportComment)
	if comment.ReviewID == "" {
		t.Fatal(comment)
	}
	trans(b, "return", empty, "")
	trans(a, "revise", empty, "")
	edit(a, 0, "已补单位")
	trans(a, "submit", empty, "")
	trans(r, "claim", empty, "")
	trans(r, "complete_review", empty, "")
	trans(a, "release", release("minor", false), "acknowledgement_required")
	do(a, "comment_status", DocReportRequest{ResourceID: comment.ID, Status: "resolved", RowVersion: 1}, "")
	do(a, "comment_status", DocReportRequest{ResourceID: comment.ID, Status: "open", RowVersion: 1}, "comment_conflict")
	minor := trans(a, "release", release("minor", false), "")["latestRelease"].(docReportRelease)
	trans(a, "start_draft", empty, "")
	trans(a, "submit", empty, "")
	trans(r, "claim", empty, "")
	trans(r, "return", DocReportRequest{Summary: "编写人确认即可"}, "")
	yes := true
	configure := func(strict bool, version int) {
		do(a, "configure", DocReportRequest{ProjectID: prj.ID, Enabled: &yes, Settings: &domain.DocReportSettings{ReleaseRequiresReviewed: strict, AllowSelfReview: true}, RowVersion: version}, "")
	}
	configure(true, 1)
	trans(a, "release", release("major", true), "invalid_transition")
	configure(false, 2)
	trans(a, "release", release("major", false), "acknowledgement_required")
	v2 := trans(a, "release", release("major", true), "")["latestRelease"].(docReportRelease)
	if v1.Label != "v1" || minor.Label != "v1.1" || v2.Label != "v2" || !v2.ReleasedOverReturn || report.LastRevisionSeq != 5 {
		t.Fatal(v1, minor, v2, report)
	}
	orig := do(a, "snapshot", DocReportRequest{Ref: "v1"}, "").(DocReportSnapshot)
	if orig.Sections[0].Body != "校审修订" {
		t.Fatal(orig)
	}
	title := "另一份报告"
	seed := DocReportRequest{ProjectID: prj.ID, Title: &title, SeedReleaseID: minor.ID, Writers: []int64{a.ID}, Reviewers: []int64{r.ID}}
	newDoc := do(a, "create", seed, "").(map[string]any)
	if newDoc["sections"].([]DocReportSection)[0].Body != "已补单位" {
		t.Fatal(newDoc)
	}
	_, second, _ := docReportFixture(t, s)
	seed.ProjectID = second.ProjectID
	seed.Reviewers = []int64{b.ID}
	do(a, "create", seed, gorm.ErrRecordNotFound.Error())
	trans(a, "start_draft", empty, "")
	trans(a, "submit", empty, "")
	trans(a, "claim", empty, "")
	trans(a, "unclaim", empty, "")
	trans(b, "withdraw", empty, "")
	trans(a, "archive", empty, "")
	trans(a, "unarchive", empty, "")
	old := do(b, "snapshot", DocReportRequest{Ref: v1.ID}, "").(DocReportSnapshot)
	if !reflect.DeepEqual(old, orig) {
		t.Fatal("v1 changed")
	}
	if err = s.DB.Model(&docReportBlob{}).Where("hash=?", v1.ContentHash).Update("content", "simulated corruption").Error; err != nil {
		t.Fatal(err)
	}
	_, err = s.DocReportOperation(context.Background(), a, "snapshot", DocReportRequest{ReportID: report.ID, Ref: "v1"})
	var p *DocReportError
	if !errors.As(err, &p) || p.Status != 500 || p.Code != "integrity_error" {
		t.Fatal(err)
	}
}
