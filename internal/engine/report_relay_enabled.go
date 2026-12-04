//go:build relay_test_adapter

package engine

import (
	"agentflow/internal/domain"
	"agentflow/internal/repo"
	"agentflow/internal/runtime"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
)

func (e *Engine) bindReportRelay(opts *runtime.InvocationOptions, run domain.Run, node domain.WorkflowNode, attempt int) {
	ref := run.WorkflowSnapshot.ReportContext
	if ref == nil || ref.Executors[node.ID].ExecutorID != "relay-test" {
		return
	}
	opts.ReportInvocation = func(ctx context.Context, workspace, prompt string, sink runtime.EventSink) (string, error) {
		if run.ExecutionContext.ExecutionMode != domain.ExecutionModeCloud || run.ExecutionContext.ExecutionRunnerID != "" || !e.repo.ReportRelayAvailable(ref.ProjectID) {
			return "", errors.New("relay_requires_platform_execution")
		}
		req := repo.RelayEnvelope{RunID: run.ID, NodeID: node.ID, Attempt: attempt, Generation: run.Generation, Role: node.AgentID, SnapshotID: ref.SnapshotID, ManifestSHA: ref.ManifestSHA256, Prompt: prompt, Gate: repo.RelayGate{Required: true, Allowed: []string{"pass", "fail"}}}
		if node.ID == "review" {
			req.Gate.Allowed = append(req.Gate.Allowed, "rework")
		}
		for _, c := range node.ArtifactOutputs {
			req.Contract = append(req.Contract, repo.RelayContract{Path: c.Path, Required: c.Required, Schema: c.MediaType})
			if c.Path == "report/draft.json" {
				req.Contract[len(req.Contract)-1].Schema = "loopforge.report.draft/v1"
			}
		}
		// Relay exposes only the current input manifest and does not reuse runner input files.
		_, files, _ := runnerArtifactInputs(run.WorkflowSnapshot, node, run, true)
		bodies := map[string]string{}
		for _, f := range files {
			a, ok := e.repo.Artifact(run.ID, f.ArtifactID)
			if !ok {
				return "", errors.New("report input missing")
			}
			if fmt.Sprintf("%x", sha256.Sum256([]byte(a.Content))) != f.SHA256 {
				return "", errors.New("report input integrity error")
			}
			bodies[f.Path] = a.Content
			req.Inputs = append(req.Inputs, repo.RelayInput{Path: f.Path, SHA256: f.SHA256, Bytes: len(a.Content)})
		}
		req, err := e.repo.OpenRelay(ctx, ref.ProjectID, req, bodies)
		if err != nil {
			return "", err
		}
		if sink != nil {
			sink(domain.TelemetryEvent{Category: "agent", Provider: "relay-test", Name: "relay.dispatched", Phase: "start", Message: "等待隔离测试中继回复", SessionID: req.SessionID})
		}
		reply, err := e.repo.WaitRelay(ctx, ref.ProjectID, req)
		if err != nil {
			return "", err
		}
		for _, f := range reply.Files {
			if err := runtime.WriteRelayOutput(workspace, f.Path, f.Content); err != nil {
				return "", err
			}
		}
		raw, err := json.Marshal(reply.Gate)
		if err != nil {
			return "", err
		}
		return reply.Gate.Reason, runtime.WriteRelayOutput(workspace, opts.GateResultPath, string(raw))
	}
}
