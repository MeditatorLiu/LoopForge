package docreport

import (
	"strings"
	"testing"
	"time"

	"agentflow/internal/domain"
)

func TestDocReportExport(t *testing.T) {
	sections := []domain.DocReportSectionContent{{Heading: "第一节", Body: "检查 [[cite:one]] 和 [[cite:one]]。\n\n`[[cite:code]]`\n\n```\n[[cite:example]]\n```"}, {Heading: "第二节", Body: "结论 [[cite:two]]"}}
	for _, format := range []string{"md", "html"} {
		official, _ := Export("报告", "v1", time.Unix(0, 0), "甲", "乙", true, sections, format)
		draft, _ := Export("报告", "rev-1", time.Unix(0, 0), "甲", "乙", false, sections, format)
		if strings.Contains(official, "DRAFT") || !strings.Contains(draft, "DRAFT") {
			t.Fatal(format)
		}
		for _, s := range []string{"甲", "乙", "1970-01-01T00:00:00Z", "参考来源", "[[cite:code]]", "[[cite:example]]"} {
			if !strings.Contains(official, s) {
				t.Fatal(format, s)
			}
		}
		key := "[^1]"
		if format == "html" {
			key = "#source-1"
		}
		n := strings.Count(official, key)
		if (format == "md" && n != 3) || (format == "html" && n != 2) {
			t.Fatal(format, official)
		}
	}
}

func TestDocReportWordFilename(t *testing.T) {
	for title, want := range map[string]string{" ../中文 / 报告:\n甲 ": "中文 报告 甲-v2.1.docx", "..": "报告-v2.1.docx", "CON": "CON-v2.1.docx"} {
		if got := WordFilename(title, "v2.1"); got != want {
			t.Errorf("%q: %q", title, got)
		}
	}
	if n := len(WordFilename(strings.Repeat("字", 200), "v20.12")); n > 210 {
		t.Fatal(n)
	}
}
