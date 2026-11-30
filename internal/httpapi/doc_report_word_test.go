package httpapi

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"io"
	"net/http/httptest"
	"os/exec"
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
		sendReportWord(c, s)
		return rec
	}
	t.Run("unavailable", func(t *testing.T) {
		t.Setenv("PATH", t.TempDir())
		if rec := render(); rec.Code != 503 || !strings.Contains(rec.Body.String(), "word_export_unavailable") {
			t.Fatal(rec.Code, rec.Body.String())
		}
	})
	if _, err := exec.LookPath("pandoc"); err != nil {
		t.Skip("local pandoc is optional")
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
