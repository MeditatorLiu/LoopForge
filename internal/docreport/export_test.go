package docreport

import (
	"slices"
	"strings"
	"testing"
	"time"

	"agentflow/internal/domain"
)

func TestDocReportExport(t *testing.T) {
	sections := []domain.DocReportSectionContent{{ID: "s1", Heading: "第一节", Body: "检查 [[cite:one]] 和 [[cite:one]]。\n\n`[[cite:code]]`\n\n```\n[[cite:example]]\n```"}, {ID: "s2", Heading: "第二节", Body: "结论 [[cite:two]]"}}
	for _, format := range []string{"md", "html"} {
		official, _ := ExportWithSources("报告", "v1", time.Unix(0, 0), "甲", "乙", true, sections, format, map[string][]Source{"s1": {{Marker: "one"}}, "s2": {{Marker: "two"}}})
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

func TestDocReportFrozenReferenceIdentity(t *testing.T) {
	first := Source{Kind: "knowledge", BindingID: "a", Ref: "page", Marker: "item", Title: "甲记录"}
	other := first
	other.BindingID, other.Title = "b", "乙记录"
	sections := []domain.DocReportSectionContent{
		{ID: "1", Body: "**检查 [[cite:item]]**"},
		{ID: "2", Body: "[[cite:item]]"},
		{ID: "3", Body: "*复用 [[cite:item]]*"},
		{ID: "4", Body: "未关联 [[cite:item]]，代码示例 `[[cite:item]]`"},
	}
	sources := map[string][]Source{"1": {first}, "2": {other}, "3": {first}}
	sectionsHTML, labels := ReleasePreview(sections, sources)
	if !slices.Equal(labels, []string{"甲记录 · item", "乙记录 · item"}) {
		t.Fatal(labels)
	}
	for i, wanted := range []string{`data-source-number="1"`, `data-source-number="2"`, `data-source-number="1"`, "〔未核实来源 · item〕"} {
		if !strings.Contains(sectionsHTML[i], wanted) {
			t.Fatal(sectionsHTML[i])
		}
	}
	if strings.Contains(sectionsHTML[3], "<button") || !strings.Contains(sectionsHTML[3], "<code>[[cite:item]]</code>") {
		t.Fatal(sectionsHTML[3])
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
