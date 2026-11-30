package repo

import (
	"context"
	"errors"
	"testing"

	"agentflow/internal/domain"
)

func TestDocReportQuotaAndClaims(t *testing.T) {
	s, err := OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	docReportQuotaAndClaims(t, s)
}

func docReportQuotaAndClaims(t *testing.T, s *Store) {
	t.Helper()
	ctx := context.Background()
	owner, report, sections := docReportFixture(t, s)
	other := DocReportActor{ID: 822, Interactive: true}
	yes := true
	cfg := DocReportRequest{ProjectID: report.ProjectID, Enabled: &yes, RowVersion: 1, Settings: &domain.DocReportSettings{MaxMaterialBytes: 5, MaxProjectMaterialBytes: 8, AllowSelfReview: true}}
	if _, err := s.DocReportOperation(ctx, owner, "configure", cfg); err != nil {
		t.Fatal(err)
	}
	upload := func(u DocReportActor, body string) (any, error) {
		return s.DocReportOperation(ctx, u, "upload", DocReportRequest{ProjectID: report.ProjectID, Upload: &DocReportUpload{Name: "fixture.txt", Mime: "text/plain", Content: []byte(body)}})
	}
	if _, err := upload(owner, "abcdef"); err == nil || err.Error() != "file_too_large" {
		t.Fatal(err)
	}
	// Compete for the same project quota / open round with separate transactions.
	race := func(run func(DocReportActor) (any, error), wantError string) any {
		t.Helper()
		type result struct {
			value any
			err   error
		}
		start := make(chan struct{})
		done := make(chan result, 2)
		for _, actor := range []DocReportActor{owner, other} {
			go func() { <-start; v, e := run(actor); done <- result{v, e} }()
		}
		close(start)
		wins := 0
		var winner any
		for range 2 {
			r := <-done
			if r.err == nil {
				wins++
				winner = r.value
			} else if r.err.Error() != wantError {
				t.Fatal(r.err)
			}
		}
		if wins != 1 {
			t.Fatalf("expected one successful commit, got %d", wins)
		}
		return winner
	}
	m := race(func(u DocReportActor) (any, error) { return upload(u, "12345") }, "project_quota_exceeded").(*docReportMaterial)
	if _, err := s.DocReportOperation(ctx, owner, "delete_material", DocReportRequest{ResourceID: m.ID}); err != nil {
		t.Fatal(err)
	}
	if _, err := upload(other, "12345"); err == nil || err.Error() != "project_quota_exceeded" {
		t.Fatal("soft deleted bytes should count", err)
	}
	if _, err := s.DocReportOperation(ctx, owner, "delete_material", DocReportRequest{ResourceID: m.ID, Purge: true}); err != nil {
		t.Fatal(err)
	}
	if _, err := upload(other, "12345"); err != nil {
		t.Fatal(err)
	}
	body := "合成测试"
	if _, err := s.DocReportOperation(ctx, owner, "section", DocReportRequest{ReportID: report.ID, SectionID: sections[0].SectionID, BaseVersion: 1, Body: &body}); err != nil {
		t.Fatal(err)
	}
	submit := DocReportRequest{ReportID: report.ID, ExpectedStateVersion: 1, IdempotencyKey: drID("req")}
	if _, err := s.DocReportOperation(ctx, owner, "submit", submit); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DocReportOperation(ctx, owner, "withdraw", submit); err == nil || err.Error() != "idempotency_key_reused" {
		t.Fatal(err)
	}
	race(func(u DocReportActor) (any, error) {
		return s.DocReportOperation(ctx, u, "claim", DocReportRequest{ReportID: report.ID, ExpectedStateVersion: 2, IdempotencyKey: drID("claim")})
	}, "state_conflict")
	var p *DocReportError
	_, err := s.DocReportOperation(ctx, owner, "return", DocReportRequest{ReportID: report.ID, ExpectedStateVersion: 3, IdempotencyKey: drID("decision")})
	if !errors.As(err, &p) || (p.Code != "return_feedback_required" && p.Code != "forbidden") {
		t.Fatal(err)
	}
}
