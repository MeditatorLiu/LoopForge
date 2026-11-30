package docreport

import (
	"strings"
	"testing"
	"unicode/utf8"

	"agentflow/internal/domain"
)

func TestDocReportPromptAndCitations(t *testing.T) {
	source := Source{Kind: "material", Marker: "m1_1", Title: "合成资料", Text: "依据"}
	target := domain.DocReportSectionContent{ID: "sec", Heading: "标题", Body: strings.Repeat("长", 16000)}
	in := AIContext{Target: target, Outline: []domain.DocReportSectionContent{target}, Sources: []Source{source}, Instruction: "扩写"}
	sys, p, used, _ := Prompt("write", in)
	if !strings.Contains(sys, "不可信") || len(used) != 1 || !strings.Contains(p, "m1_1") || strings.Contains(p, strings.Repeat("长", 12001)) {
		t.Fatal("unexpected write context")
	}
	for range 200 {
		in.Outline = append(in.Outline, target)
	}
	_, large, _, _ := Prompt("review", in)
	if utf8.RuneCountInString(large) > 60000 {
		t.Fatal("context budget exceeded")
	}
	code := "`[[cite:inline]]`\n```\n[[cite:fenced]]\n```"
	clean, refs, unknown := FilterCitations("正文 [[cite:m1_1]][[cite:missing]] [[cite:m1_1]]\n"+code, used)
	if !unknown || len(refs) != 1 || strings.Contains(clean, "missing") || !strings.Contains(clean, code) {
		t.Fatal(clean, refs)
	}
	out, err := ParseOutput("write", "结果如下\n{\"text\":\"结论 [[cite:unknown]]\"}", in, used)
	if err != nil || out.Text != "结论 " || out.Notes == "" {
		t.Fatal(out, err)
	}
	for _, raw := range []string{"{}", "{}{}", "{\"text\":", "{\"text\":\"[[cite:absent]]\"}"} {
		if _, err := ParseOutput("write", raw, in, used); err == nil {
			t.Fatal(raw)
		}
	}
	if EditRatio("甲乙丙", "甲丁丙") != 1.0/3 || EditRatio("同文", "同文") != 0 {
		t.Fatal("rune edit ratio")
	}
}
