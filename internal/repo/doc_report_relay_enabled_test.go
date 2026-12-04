//go:build relay_test_adapter

package repo

import "testing"

func TestReportRelayAdmission(t *testing.T) {
	values := map[string]string{"AGENTFLOW_DEPLOYMENT_PROFILE": "isolated-acceptance", "AGENTFLOW_TEST_AI_RELAY": "enabled", "AGENTFLOW_TEST_AI_RELAY_TOKEN": "public-only-fixture-at-least-32-bytes", "AGENTFLOW_TEST_AI_RELAY_PROJECTS": "project-one,project-two"}
	for name, value := range values {
		t.Setenv(name, value)
	}
	if !reportRelayEnabled("project-one") || reportRelayEnabled("project") {
		t.Fatal("wrong project admission")
	}
	for name := range values {
		t.Run(name, func(t *testing.T) {
			t.Setenv(name, "")
			if reportRelayEnabled("project-one") {
				t.Fatal("missing prerequisite")
			}
		})
	}
	t.Setenv("AGENTFLOW_TEST_AI_RELAY_TOKEN", "short")
	if reportRelayEnabled("project-one") {
		t.Fatal("short token")
	}
}
