package httpapi

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"encoding/xml"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"agentflow/internal/docreport"
	"agentflow/internal/domain"
	"agentflow/internal/repo"
	"github.com/gin-gonic/gin"
)

func TestDocReportWordAttachment(t *testing.T) {
	s := repo.DocReportSnapshot{Title: "月度/水质：报告", Label: "v1", Writers: "林青", Reviewers: "宋阳", Released: true, CreatedAt: time.Date(2026, 11, 30, 9, 8, 7, 0, time.UTC),
		Sections: []domain.DocReportSectionContent{{ID: "s", Heading: "监测结果", Body: "## 现场记录\n\n**复核** [[cite:src]]。\n\n- 取样\n- 核对\n\n> 引用说明\n\n| 项目 | 数量 |\n|---|---|\n| 样品 | 18 |\n\n[链接说明](https://example.invalid/guide)"}},
		Sources:  map[string][]docreport.Source{"s": {{Marker: "src", Title: "合成监测手册"}}}}
	render := func() *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		c.Request = httptest.NewRequest("GET", "/", nil)
		var converter reportWordConverter
		if file := converter.download(c, s); file != nil {
			sendReportFile(c, *file)
		}
		return rec
	}
	t.Run("unavailable", func(t *testing.T) {
		t.Setenv("PATH", t.TempDir())
		if rec := render(); rec.Code != 503 || !strings.Contains(rec.Body.String(), "word_export_unavailable") {
			t.Fatal(rec.Code, rec.Body.String())
		}
	})
	var local reportWordConverter
	if !local.available() {
		t.Skip("requires local Pandoc with sandboxed DOCX output")
	}
	rec := render()
	if rec.Code != 200 || rec.Header().Get("Content-Type") != reportWordMIME {
		t.Fatal(rec.Code, rec.Body.String())
	}
	z, err := zip.NewReader(bytes.NewReader(rec.Body.Bytes()), int64(rec.Body.Len()))
	if err != nil {
		t.Fatal(err)
	}
	var document string
	for _, file := range z.File {
		if strings.Contains(file.Name, "embeddings/") || strings.Contains(file.Name, "media/") {
			t.Fatal(file.Name)
		}
		r, err := file.Open()
		if err != nil {
			t.Fatal(err)
		}
		raw, err := io.ReadAll(r)
		r.Close()
		if err != nil {
			t.Fatal(err)
		}
		if strings.HasSuffix(file.Name, ".rels") && bytes.Contains(raw, []byte(`TargetMode="External"`)) {
			t.Fatal(file.Name)
		}
		if strings.HasSuffix(file.Name, ".xml") || strings.HasSuffix(file.Name, ".rels") {
			var root struct{ XMLName xml.Name }
			if err := xml.Unmarshal(raw, &root); err != nil {
				t.Fatal(file.Name, err)
			}
		}
		if file.Name == "word/document.xml" {
			document = string(raw)
		}
	}
	for _, want := range []string{"月度/水质：报告", "监测结果", "现场记录", "w:numPr", "w:tbl", `w:val="Title"`, `w:val="Heading1"`, `w:val="Heading2"`, "取样", "18", "引用说明", "[1]", "合成监测手册", "林青", "宋阳", "v1", "2026-11-30", "链接说明"} {
		if !strings.Contains(document, want) {
			t.Errorf("missing %q", want)
		}
	}
	if strings.Contains(document, "[[cite:") {
		t.Fatal("unresolved citation")
	}
}

// Exercise the authenticated release routes with a separate handler cache per
// installation. The temporary executable only returns a synthetic package.
func testReportWordAudit(t *testing.T, st *repo.Store, reportID, cookie string) {
	var sample bytes.Buffer
	z := zip.NewWriter(&sample)
	for _, name := range []string{"[Content_Types].xml", "_rels/.rels", "word/document.xml"} {
		w, err := z.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := io.WriteString(w, "<fixture/>"); err != nil {
			t.Fatal(err)
		}
	}
	if err := z.Close(); err != nil {
		t.Fatal(err)
	}

	for _, tc := range []struct {
		name, script, code string
		available          bool
		calls              int
	}{
		{"missing", "", "word_export_unavailable", false, 0},
		{"unsupported-sandbox", `echo 'Unknown option --sandbox' >&2; exit 2`, "word_export_unavailable", false, 1},
		{"invalid-probe-output", "echo invalid; exit 0", "word_export_unavailable", false, 1},
		{"conversion-fails", `[ "$SOURCE_DATE_EPOCH" = 0 ] || exit 1`, "word_export_failed", true, 2},
		{"invalid-download", `[ "$SOURCE_DATE_EPOCH" = 0 ] || { echo invalid; exit 0; }`, "word_export_failed", true, 2},
		{"supported", ":", "", true, 2},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			t.Setenv("PATH", dir)
			if tc.script != "" {
				if err := os.WriteFile(filepath.Join(dir, "sample"), sample.Bytes(), 0600); err != nil {
					t.Fatal(err)
				}
				sh := `#!/bin/sh
printf . >> "${0%/*}/calls"
[ "$1" = --sandbox ] && [ "$2" = --data-dir ] && [ "$3" -ef . ] && [ "$4" = --from=html ] && [ "$5" = --to=docx ] || exit 2
` + tc.script + "\n" + `exec /bin/cat "${0%/*}/sample"`
				if err := os.WriteFile(filepath.Join(dir, "pandoc"), []byte(sh), 0700); err != nil {
					t.Fatal(err)
				}
			}
			g := gin.New()
			registerDocReportRoutes(g, &docReportsHandlers{deps: &deps{repo: st}})
			get := func(suffix string) *httptest.ResponseRecorder {
				r := httptest.NewRequest("GET", "/api/doc-reports/"+reportID+"/revisions/v1"+suffix, nil)
				r.AddCookie(&http.Cookie{Name: authCookieName, Value: cookie})
				rec := httptest.NewRecorder()
				g.ServeHTTP(rec, r)
				return rec
			}
			exportCount := func() int64 {
				var n int64
				if err := st.DB.Table("doc_report_events").Where("report_id=? AND action='export' AND subject_id='v1'", reportID).Count(&n).Error; err != nil {
					t.Fatal(err)
				}
				return n
			}
			before := exportCount()
			for range 2 {
				rec := get("?render=1")
				var view struct{ WordExportAvailable bool }
				if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &view) != nil || view.WordExportAvailable != tc.available {
					t.Fatal(rec.Code, rec.Body.String())
				}
			}
			download := get("/export?format=docx")
			want := before
			if tc.code == "" {
				if download.Code != 200 || !bytes.Equal(download.Body.Bytes(), sample.Bytes()) {
					t.Fatal(download.Code)
				}
				want++
			} else {
				var problem struct{ Code string }
				if download.Code != 503 || json.Unmarshal(download.Body.Bytes(), &problem) != nil || problem.Code != tc.code {
					t.Fatal(download.Code, download.Body.String())
				}
			}
			if got := exportCount(); got != want {
				t.Fatalf("exports %d, want %d", got, want)
			}
			if tc.script != "" {
				calls, err := os.ReadFile(filepath.Join(dir, "calls"))
				if err != nil || len(calls) != tc.calls {
					t.Fatalf("converter calls %d, want %d: %v", len(calls), tc.calls, err)
				}
			}
		})
	}
}
