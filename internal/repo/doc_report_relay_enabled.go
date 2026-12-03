//go:build relay_test_adapter

package repo

import (
	"os"
	"strings"
)

func reportRelayEnabled(projectID string) bool {
	if projectID == "" || os.Getenv("AGENTFLOW_DEPLOYMENT_PROFILE") != "isolated-acceptance" || os.Getenv("AGENTFLOW_TEST_AI_RELAY") != "enabled" || len(os.Getenv("AGENTFLOW_TEST_AI_RELAY_TOKEN")) < 32 {
		return false
	}
	for _, id := range strings.Split(os.Getenv("AGENTFLOW_TEST_AI_RELAY_PROJECTS"), ",") {
		if strings.TrimSpace(id) == projectID {
			return true
		}
	}
	return false
}

// Dedicated acceptance instances can select a project-owned native sandbox
// without changing the seeded global template or the ordinary build.
func reportRelaySandbox(projectID string) string {
	if reportRelayEnabled(projectID) {
		return strings.TrimSpace(os.Getenv("AGENTFLOW_TEST_AI_RELAY_SANDBOX"))
	}
	return ""
}
