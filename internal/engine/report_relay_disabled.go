//go:build !relay_test_adapter

package engine

import (
	"agentflow/internal/domain"
	"agentflow/internal/runtime"
)

func (e *Engine) bindReportRelay(_ *runtime.InvocationOptions, _ domain.Run, _ domain.WorkflowNode, _ int) {
}
