package httpapi

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"agentflow/internal/engine"
	"agentflow/internal/repo"
	"agentflow/internal/runtime"
	"agentflow/internal/tracker"

	"github.com/go-sql-driver/mysql"
)

// Run the real platform router on an ephemeral loopback port, with an
// independent SQLite database. No bench secrets, tokens or local deployment.
func TestDocReportInterveneBrowser(t *testing.T) {
	if os.Getenv("DOC_REPORT_BROWSER_TEST") != "1" {
		t.Skip("requires isolated local Chrome")
	}
	f := newPipelineFixture(t, false)
	for _, width := range []string{"1280", "390"} {
		path, _ := f.stoppedReport("outline_gate", "介入验收 "+width)
		t.Setenv("DOC_REPORT_INTERVENE_"+width, strings.TrimPrefix(path, "/api/doc-reports/"))
	}
	runReportSpec(t, New(f.st, f.deps.engine, tracker.NewService(), "", ""), "15-report-intervene.spec.mjs")
}

func TestDocReportLocalBrowser(t *testing.T)  { runReportBrowser(t, "05-doc-reports.spec.mjs") }
func TestDocReportEditorBrowser(t *testing.T) { runReportBrowser(t, "12-report-editor.spec.mjs") }
func TestDocReportGovernanceBrowser(t *testing.T) {
	runReportBrowser(t, "13-report-governance.spec.mjs")
}
func TestDocReportShellBrowser(t *testing.T)   { runReportBrowser(t, "11-report-shell.spec.mjs") }
func TestDocReportLocalAIBrowser(t *testing.T) { runReportBrowser(t, "06-report-ai.spec.mjs") }
func TestDocReportLocalWaterPilotBrowser(t *testing.T) {
	t.Setenv("DOC_REPORT_WATER_PILOT", "1")
	setDocReportAIForTest(t, syntheticReportAI)
	runReportBrowser(t, "10-water-pilot.spec.mjs")
}
func TestDocReportLocalViewportBrowser(t *testing.T) {
	runReportBrowser(t, "08-report-viewport.spec.mjs")
}
func TestDocReportLocalReleaseCommentsBrowser(t *testing.T) {
	runReportBrowser(t, "09-report-release-comments.spec.mjs")
}
func TestDocReportLocalWordBrowser(t *testing.T) {
	if os.Getenv("DOC_REPORT_TEST_WORD") != "1" {
		t.Skip("set DOC_REPORT_TEST_WORD=1 to verify the local Word converter")
	}
	runReportBrowser(t, "07-report-word.spec.mjs")
}

func TestDocReportLocalWordUnavailableBrowser(t *testing.T) {
	if os.Getenv("DOC_REPORT_BROWSER_TEST") != "1" {
		t.Skip("set DOC_REPORT_BROWSER_TEST=1 to verify the unavailable state")
	}
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "pandoc"), []byte("#!/bin/sh\necho 'Unknown option --sandbox' >&2\nexit 2\n"), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("DOC_REPORT_TEST_WORD", "1")
	t.Setenv("DOC_REPORT_TEST_WORD_UNAVAILABLE", "1")
	runReportBrowser(t, "07-report-word.spec.mjs")
}

func runReportBrowser(t *testing.T, spec string) {
	ai := spec == "06-report-ai.spec.mjs"
	if os.Getenv("DOC_REPORT_BROWSER_TEST") != "1" {
		t.Skip("set DOC_REPORT_BROWSER_TEST=1 to run local API and browser checks")
	}
	if ai || spec == "07-report-word.spec.mjs" {
		setDocReportAIForTest(t, syntheticReportAI)
	}
	if ai || spec == "13-report-governance.spec.mjs" {
		t.Setenv("DOC_REPORT_SYNTHETIC_AI", "1")
		guide, err := os.ReadFile("../../docs/ai-doc-platform/water-pilot/编校约定.txt")
		if err != nil {
			t.Fatal(err)
		}
		upstream := httptest.NewServer(&fakeKB{sourceName: "演练编校资料", fileName: "编校约定.txt", document: string(guide)})
		defer upstream.Close()
		t.Setenv("DOC_REPORT_FIXTURE_KB_ENDPOINT", upstream.URL+"/mcp")
	}
	var s *repo.Store
	var err error
	if dsn := os.Getenv("DOC_REPORT_BROWSER_MYSQL_DSN"); ai && dsn != "" {
		cfg, e := mysql.ParseDSN(dsn)
		if e != nil {
			t.Fatal(e)
		}
		host, _, e := net.SplitHostPort(cfg.Addr)
		if e != nil || host != "127.0.0.1" || !strings.HasPrefix(cfg.DBName, "docreport_fixture_") {
			t.Fatal("requires a disposable loopback docreport_fixture_ database")
		}
		probe, e := sql.Open("mysql", dsn)
		if e != nil {
			t.Fatal(e)
		}
		var tables int
		e = probe.QueryRow("SELECT COUNT(*) FROM information_schema.TABLES WHERE table_schema=DATABASE()").Scan(&tables)
		probe.Close()
		if e != nil || tables != 0 {
			t.Fatal("requires empty database", e)
		}
		s, err = repo.Open(dsn)
	} else {
		s, err = repo.OpenTest()
	}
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
	router := New(s, engine.New(s, runtime.NewManager(t.TempDir())), tracker.NewService(), "", "")
	runReportSpec(t, router, spec)
}

func runReportSpec(t *testing.T, router http.Handler, spec string) {
	t.Helper()
	server := httptest.NewServer(router)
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
	if spec == "05-doc-reports.spec.mjs" {
		run("--test", "api/76-doc-reports.test.mjs")
	}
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
	launchArgs := ""
	if spec == "05-doc-reports.spec.mjs" || spec == "11-report-shell.spec.mjs" || spec == "12-report-editor.spec.mjs" || spec == "14-report-pipeline.spec.mjs" || spec == "15-report-intervene.spec.mjs" {
		t.Setenv("DOC_REPORT_NETWORK_HTTP", "1")
		launchArgs = `,args:["--host-resolver-rules=MAP loopforge-doc-report.test 127.0.0.1","--no-proxy-server"]`
	}
	if spec == "05-doc-reports.spec.mjs" && os.Getenv("DOC_REPORT_BROWSER_TLS") == "1" {
		tls := httptest.NewTLSServer(router)
		defer tls.Close()
		t.Setenv("DOC_REPORT_BROWSER_HTTPS_ORIGIN", tls.URL)
		t.Setenv("DOC_REPORT_NETWORK_HTTP", "")
		launchArgs = `,args:["--ignore-certificate-errors","--no-proxy-server"]`
	}
	conf := "module.exports={testDir:" + strconv.Quote(filepath.Join(e2e, "ui")) + ",timeout:90000,outputDir:" + strconv.Quote(outDir) + ",use:{actionTimeout:8000,launchOptions:{executablePath:process.env.E2E_CHROMIUM" + launchArgs + "}}}"
	if err = os.WriteFile(config, []byte(conf), 0600); err != nil {
		t.Fatal(err)
	}
	run("node_modules/@playwright/test/cli.js", "test", "--config", config, spec)
}
