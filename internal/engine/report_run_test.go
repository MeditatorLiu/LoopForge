package engine

import (
	"agentflow/internal/domain"
	"context"
	"errors"
	"testing"
)

func TestReportRunControlsRequireReportDecision(t *testing.T) {
	e, st := cvEEngine(t)
	r := leaseRun(t, st, "synthetic-report-guard", "waiting", "waiting_approval")
	r.WorkflowSnapshot.ReportContext = &domain.ReportContextRef{ReportID: "synthetic-report"}
	if err := st.PutRun(r); err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	id := r.ID
	tests := map[string]func() error{"approve": func() error { return e.Approve(id, "node", "") }, "reject": func() error { return e.Reject(id, domain.RejectRequest{NodeID: "node"}) }, "retry": func() error { return e.Retry(id, "node", "", "") }, "retry_context": func() error { return e.RetryContext(ctx, id, "node", "", "") }, "pass": func() error { return e.Pass(id, "node", "") }, "decline": func() error { return e.DeclineRetry(id, "node") }, "pause": func() error { return e.Pause(id) }, "resume": func() error { return e.ResumePaused(id, "") }, "resume_context": func() error { return e.ResumePausedContext(ctx, id, "") }, "cancel": func() error { return e.Cancel(id) }, "refresh": func() error { return e.RefreshRunSOP(id) }, "restore": func() error { _, err := e.StartWorkspaceRestore(id); return err }, "terminal": func() error {
		_, err := e.HandleWorkspaceTerminal(ctx, id, nil, "", domain.WorkspaceTerminalRequest{}, 1)
		return err
	}, "prepared_terminal": func() error {
		_, err := e.HandlePreparedWorkspaceTerminal(ctx, r, nil, "", domain.WorkspaceTerminalRequest{}, e.WorkspaceTerminalGitCredentials(ctx, r, 0))
		return err
	}}
	for name, do := range tests {
		t.Run(name, func(t *testing.T) {
			if err := do(); !errors.Is(err, ErrReportRunManaged) {
				t.Fatalf("got %v", err)
			}
		})
	}
	current, _ := st.RunState(id)
	if current.Status != "waiting" || current.Nodes["node"].Status != "waiting_approval" {
		t.Fatal("unexpected transition")
	}
}
