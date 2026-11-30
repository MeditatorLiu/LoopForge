package docreport

import (
	"slices"
	"strings"
	"testing"

	"agentflow/internal/domain"
)

func TestTransitionTable(t *testing.T) {
	cases := []struct{ action, from, to string }{{"submit", "drafting", "in_review"}, {"withdraw", "in_review", "drafting"}, {"claim", "in_review", "in_review"}, {"unclaim", "in_review", "in_review"}, {"complete_review", "in_review", "reviewed"}, {"return", "in_review", "returned"}, {"revise", "returned", "drafting"}, {"release", "reviewed", "released"}, {"start_draft", "released", "drafting"}, {"archive", "released", "archived"}, {"unarchive", "archived", "released"}}
	for _, c := range cases {
		if got, ok := NextState(c.from, c.action, "released"); !ok || got != c.to {
			t.Errorf("%+v: %s, %v", c, got, ok)
		}
	}
	for _, action := range []string{"submit", "release", "return", "archive"} {
		if _, ok := NextState("archived", action, "released"); ok {
			t.Errorf("archived permits %s", action)
		}
	}
}
func TestPolicyMatrix(t *testing.T) {
	for _, c := range []struct {
		name, state string
		caps        domain.DocReportCaps
		actions     []string
	}{
		{"viewer", "drafting", domain.DocReportCaps{Member: true}, nil},
		{"admin", "", domain.DocReportCaps{Member: true, Admin: true, Interactive: true}, []string{"configure", "roles", "create"}},
		{"writer", "drafting", domain.DocReportCaps{Member: true, AssignedWriter: true, Interactive: true}, []string{"rename", "edit", "submit"}},
		{"bearer", "drafting", domain.DocReportCaps{Member: true, AssignedWriter: true}, []string{"rename", "edit"}},
		{"overlap", "drafting", domain.DocReportCaps{Member: true, Admin: true, AssignedWriter: true, AssignedReviewer: true, Interactive: true}, []string{"rename", "assign", "edit", "submit"}},
		{"reviewer", "in_review", domain.DocReportCaps{Member: true, AssignedReviewer: true}, nil},
		{"removed", "drafting", domain.DocReportCaps{AssignedWriter: true, Interactive: true}, nil},
	} {
		if got := Actions(c.caps, true, false, c.state); !slices.Equal(got, c.actions) {
			t.Errorf("%s: %v", c.name, got)
		}
	}
}
func TestReleaseVersioning(t *testing.T) {
	var a, b int
	var ok bool
	for i, bump := range []string{"minor", "minor", "major", "minor"} {
		a, b, ok = NextReleaseVersion(a, b, bump)
		label := FormatReleaseLabel(a, b)
		if !ok || label != []string{"v1", "v1.1", "v2", "v2.1"}[i] || !ValidVersionRef(label) {
			t.Fatal(label)
		}
	}
	for _, s := range []string{"v0", "v1.2.3", "rev-0"} {
		if ValidVersionRef(s) {
			t.Fatal(s)
		}
	}
	if !ValidVersionRef("rev-1") {
		t.Fatal("rev-1")
	}
}
func TestRestrictedMarkdown(t *testing.T) {
	source := "## 摘要\n\n**要点** 和 [参考](https://example.com)\n\n- 一\n  - 二\n\n| 项目 |\n|---|\n| 甲 |\n\n<script> 和 [示例](javascript:example)"
	result := Preview(source)
	for _, s := range []string{"<h2>摘要</h2>", "<strong>要点</strong>", `href="https://example.com"`, "<ul><li>一<ul><li>二</li></ul></li></ul>", "<td>甲</td>", "&lt;script&gt;"} {
		if !strings.Contains(result.HTML, s) {
			t.Errorf("missing %s in %s", s, result.HTML)
		}
	}
	if strings.Contains(result.HTML, "<script>") || strings.Contains(result.HTML, `href="javascript:`) || len(result.Lint) != 2 {
		t.Fatal(result)
	}
}
