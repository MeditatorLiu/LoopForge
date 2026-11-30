package docreport

import (
	"fmt"
	"html"
	"strings"
	"time"
	"unicode"

	"agentflow/internal/domain"
)

// WordHTML supplies a local converter with authored text and a closed set of
// structural tags. Links stay readable as text, with no external relationships.
func WordHTML(title, version string, at time.Time, writers, reviewers string, sections []domain.DocReportSectionContent, sources map[string][]Source) string {
	var out strings.Builder
	fmt.Fprintf(&out, "<html lang=\"zh-CN\"><head><meta charset=\"utf-8\"><title>%s</title></head><body>", html.EscapeString(title))
	fmt.Fprintf(&out, "<p>正式版本 %s · 发布时间 %s（UTC）</p><p>编写　%s<br>校审　%s</p>", html.EscapeString(version), at.UTC().Format("2006-01-02 15:04:05"), html.EscapeString(writers), html.EscapeString(reviewers))
	var refs citationIndex
	for _, section := range sections {
		doc := ParseMarkdown(section.Body)
		doc.citation = refs.section(sources[section.ID], "docx", true)
		doc.plainLinks = true
		fmt.Fprintf(&out, "<h1>%s</h1>%s", html.EscapeString(section.Heading), doc.HTML().HTML)
	}
	if len(refs.labels) > 0 {
		out.WriteString("<h1>参考来源</h1><ol>")
		for _, label := range refs.labels {
			fmt.Fprintf(&out, "<li>%s</li>", html.EscapeString(label))
		}
		out.WriteString("</ol>")
	}
	out.WriteString("</body></html>")
	return out.String()
}

// Bound the UTF-8 byte length so the version and extension survive filesystem limits.
func WordFilename(title, version string) string {
	var name strings.Builder
	space := false
	for _, r := range title {
		if !(unicode.IsLetter(r) || unicode.IsNumber(r) || unicode.IsMark(r) || r == '-' || r == '_') {
			space = true
			continue
		}
		if name.Len() >= 180 {
			break
		}
		if space && name.Len() > 0 {
			name.WriteByte(' ')
		}
		space = false
		name.WriteRune(r)
	}
	if name.Len() == 0 {
		name.WriteString("报告")
	}
	return name.String() + "-" + version + ".docx"
}
