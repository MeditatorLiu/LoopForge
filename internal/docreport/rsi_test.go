package docreport

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestDocReportRSIGates(t *testing.T) {
	ev := []CycleEvidence{{"rel1", "release", "first"}, {"learn1", "active_learning", "guide"}}
	result := RSIOutput{Skills: []LearningCandidate{{Title: "标题", Body: "方法", Audience: "review", EvidenceRefs: []string{"rel1"}}}, Retire: []RetirementHint{{"learn1", "方法待更新"}}}
	valid := func(want bool) {
		t.Helper()
		raw, _ := json.Marshal(result)
		_, err := ParseRSI(string(raw), ev)
		if (err == nil) != want {
			t.Fatal(err)
		}
	}
	valid(true)
	result.Skills[0].EvidenceRefs = []string{"absent"}
	valid(false)
	result.Skills[0].EvidenceRefs = []string{"rel1"}
	result.Skills[0].Body = strings.Repeat("字", 8001)
	valid(false)
	text := strings.Repeat("甲乙", 100) + "丁"
	check := MaterialCopyChecker([]string{"序" + text + "末"})
	if !check("资料"+text) || check(strings.Repeat("甲乙", 100)+"丙") {
		t.Fatal("201-rune exact comparison")
	}
}
