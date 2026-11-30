package web

import (
	"os"
	"os/exec"
	"testing"
)

func TestDocReportsWorkspace(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("node not installed")
	}
	if _, err = os.Stat("../webtest/node_modules/jsdom/package.json"); os.IsNotExist(err) {
		t.Skip("install webtest dependencies for DOM tests")
	}
	if out, err := exec.Command(node, "--test", "../webtest/tests/doc-reports.test.mjs").CombinedOutput(); err != nil {
		t.Fatalf("report workspace: %v\n%s", err, out)
	}
}
