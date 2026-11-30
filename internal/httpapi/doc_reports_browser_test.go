package httpapi

import (
	"crypto/rand"
	"encoding/hex"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"testing"

	"agentflow/internal/engine"
	"agentflow/internal/repo"
	"agentflow/internal/runtime"
	"agentflow/internal/tracker"
)

// Run the real platform router on an ephemeral loopback port, with an
// independent SQLite database. No bench secrets, tokens or local deployment.
func TestDocReportLocalBrowser(t *testing.T) {
	if os.Getenv("DOC_REPORT_BROWSER_TEST") != "1" {
		t.Skip("set DOC_REPORT_BROWSER_TEST=1 to run local API and browser checks")
	}
	s, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		t.Fatal(err)
	}
	t.Setenv("AGENTFLOW_AUTH_REQUIRED", "true")
	t.Setenv("AGENTFLOW_SESSION_SECRET", hex.EncodeToString(secret))
	t.Setenv("AGENTFLOW_LOCAL_LOGIN_USER", "synthetic-test-admin")
	if _, err = s.CreateLocalAccount("synthetic-test-admin", hex.EncodeToString(secret), true); err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(New(s, engine.New(s, runtime.NewManager(t.TempDir())), tracker.NewService(), "", ""))
	defer server.Close()
	e2e, err := filepath.Abs("../../e2e")
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("AGENTFLOW_E2E_BASE", server.URL)
	run := func(args ...string) {
		t.Helper()
		cmd := exec.CommandContext(t.Context(), "node", args...)
		cmd.Dir = e2e
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("%v: %v\n%s", args, err, out)
		}
		t.Logf("%s", out)
	}
	run("--test", "api/76-doc-reports.test.mjs")
	// This scenario provisions its own identities; no suite-level user or token.
	config := filepath.Join(t.TempDir(), "report.config.cjs")
	outDir := os.Getenv("DOC_REPORT_BROWSER_OUTPUT")
	if outDir == "" {
		outDir = t.TempDir()
	} else {
		outDir, err = os.MkdirTemp(outDir, "report-browser-")
		if err != nil {
			t.Fatal(err)
		}
		t.Logf("browser screenshots: %s", outDir)
	}
	conf := "module.exports={testDir:" + strconv.Quote(filepath.Join(e2e, "ui")) + ",timeout:90000,outputDir:" + strconv.Quote(outDir) + ",use:{launchOptions:{executablePath:process.env.E2E_CHROMIUM}}}"
	if err = os.WriteFile(config, []byte(conf), 0600); err != nil {
		t.Fatal(err)
	}
	run("node_modules/@playwright/test/cli.js", "test", "--config", config, "05-doc-reports.spec.mjs")
}
