package web

import (
	"strings"
	"testing"
)

func TestReportViewShell(t *testing.T) {
	b, err := Files.ReadFile("index.html")
	if err != nil {
		t.Fatal(err)
	}
	for _, token := range []string{`id="reportsView"`, `id="reportsHost"`, `src="/app/doc-reports-view.js"`} {
		if !strings.Contains(string(b), token) {
			t.Errorf("missing shell markup %s", token)
		}
	}
}
