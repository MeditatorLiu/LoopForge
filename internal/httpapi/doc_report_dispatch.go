package httpapi

import (
	"agentflow/internal/domain"
	"agentflow/internal/engine"
	"agentflow/internal/repo"
	"context"
	"encoding/json"
	"errors"
	"github.com/gin-gonic/gin"
)

func (h *docReportsHandlers) startReport(ctx context.Context, actor repo.DocReportActor, q repo.DocReportRequest) (any, error) {
	out, err := h.repo.DocReportOperation(ctx, actor, "pipeline_start", q)
	if err != nil {
		return nil, err
	}
	return h.dispatchReport(ctx, actor, q, out.(repo.ReportDispatch))
}
func (h *docReportsHandlers) dispatchReport(ctx context.Context, actor repo.DocReportActor, q repo.DocReportRequest, ticket repo.ReportDispatch) (any, error) {
	var err error
	var task domain.Task
	if h.engine == nil {
		err = errors.New("引擎不可用")
	} else {
		task, err = dispatchIssue(h.deps, dispatchRequest{IssueID: ticket.IssueID, WorkflowID: ticket.Definition.ID, TriggerUserID: ticket.ResponsibleID, TriggerOrigin: "report", Rerun: h.repo.IssueHasTaskForWorkflow(ticket.IssueID, ticket.Definition.ID), reportDefinition: &ticket.Definition})
	}
	if finishErr := h.repo.FinishReportDispatch(context.WithoutCancel(ctx), ticket, task, err); finishErr != nil {
		return nil, finishErr
	}
	return h.repo.DocReportOperation(ctx, actor, "pipeline", q)
}
func (h *docReportsHandlers) startCreatedTask(ctx context.Context, actor repo.DocReportActor, q repo.DocReportRequest, result any) (any, error) {
	if _, replay := result.(json.RawMessage); replay {
		return result, nil
	}
	out := result.(map[string]any)
	view := out["pipeline"].(map[string]any)
	pipeline := view["pipeline"].(map[string]any)
	if pipeline["status"] != "ready" {
		return out, nil
	}
	q.ReportID = out["report"].(repo.DocReport).ID
	q.ExpectedRowVersion = pipeline["rowVersion"].(int)
	next, err := h.startReport(ctx, actor, q)
	if err != nil {
		return nil, err
	}
	out["pipeline"] = next
	return out, h.repo.CompletePipelineReceipt(context.WithoutCancel(ctx), actor.ID, q.ProjectID+"/task", q.IdempotencyKey, 201, out)
}

func (h *docReportsHandlers) finishReportControl(c *gin.Context, actor repo.DocReportActor, q repo.DocReportRequest, op string, result any) (any, error) {
	ctx := c.Request.Context()
	response := map[string]any{}
	switch val := result.(type) {
	case json.RawMessage:
		return val, nil
	case repo.ReportDecision:
		err := h.engine.ApplyReportDecision(ctx, val.Grant)
		if auditErr := h.repo.RecordReportControlResult(val.Grant, err, engine.ReportRevisionConflict(err)); auditErr != nil {
			return nil, auditErr
		}
		if err != nil && op != "pipeline_sign" {
			problem := &repo.DocReportError{Status: 409, Code: "run_control_conflict"}
			if recordErr := h.repo.CompletePipelineReceipt(context.WithoutCancel(ctx), actor.ID, q.ReportID+"/"+op, q.IdempotencyKey, 409, problem); recordErr != nil {
				return nil, recordErr
			}
			return nil, problem
		}
		response = val.Response
	}
	view, err := h.repo.DocReportOperation(ctx, actor, "pipeline", q)
	if err != nil {
		return nil, err
	}
	if op == "pipeline_sign" {
		response["pipeline"] = view
		view = response
	}
	return view, h.repo.CompletePipelineReceipt(context.WithoutCancel(ctx), actor.ID, q.ReportID+"/"+op, q.IdempotencyKey, 200, view)
}
