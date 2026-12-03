//go:build !relay_test_adapter

package repo

import "testing"

func TestReportRelayAbsentFromOrdinaryBuild(t *testing.T) {
	t.Setenv("AGENTFLOW_DEPLOYMENT_PROFILE", "isolated-acceptance")
	t.Setenv("AGENTFLOW_TEST_AI_RELAY", "enabled")
	t.Setenv("AGENTFLOW_TEST_AI_RELAY_TOKEN", "public-only-fixture-at-least-32-bytes")
	t.Setenv("AGENTFLOW_TEST_AI_RELAY_PROJECTS", "project")
	if reportRelayEnabled("project") {
		t.Fatal("ordinary build enabled isolated provider")
	}
}
