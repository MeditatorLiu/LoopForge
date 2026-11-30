package httpapi

import (
	"agentflow/internal/docreport"
	"agentflow/internal/domain"
	"agentflow/internal/repo"
	"context"
	"log"
)

func (h *docReportsHandlers) runRSI(parent context.Context, actor repo.DocReportActor, user domain.User, row repo.DocReportRSIRun, fn reportAIFunc) {
	defer h.jobs.release(actor.ID)
	ctx, cancel := context.WithDeadline(parent, row.ExpiresAt)
	defer cancel()
	if !h.repo.StartRSI(ctx, row.ID) {
		return
	}
	var out docreport.RSIOutput
	row.Error = "ai_failed"
	defer func() {
		if recover() != nil {
			row.Error = "ai_failed"
		}
		if ctx.Err() == context.DeadlineExceeded {
			row.Error = "ai_expired"
		}
		if err := h.repo.FinishRSI(context.Background(), actor, row, &out); err != nil {
			log.Printf("report RSI result could not be saved: %s", row.ID)
		}
	}()
	_, err := h.repo.DocReportOperation(ctx, actor, "rsi_access", repo.DocReportRequest{ReportID: row.ReportID, Ref: row.ReleaseID})
	if err != nil {
		row.Error = "ai_access_changed"
		return
	}
	sys, prompt := docreport.RSIPrompt(row.Evidence)
	raw, usage, err := fn(ctx, "rsi", row.Model, sys, prompt, user)
	row.TokensIn = usage.InputTokens
	row.TokensOut = usage.OutputTokens
	if err != nil {
		return
	}
	out, err = docreport.ParseRSI(raw, row.Evidence)
	if err != nil {
		row.Error = "invalid_rsi_output"
		return
	}
	row.Error = ""
}
