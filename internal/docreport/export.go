package docreport

import (
	"fmt"
	"html"
	"net/url"
	"strings"
	"time"

	"agentflow/internal/domain"
)

// Normalize text outside code while retaining the author's Markdown blocks.
func markdownLiteral(s string) string {
	return rawHTML.ReplaceAllStringFunc(s, html.EscapeString)
}

func exportMarkdown(body string, cite func(string) string) string {
	lines := strings.Split(ParseMarkdown(body).Markdown(), "\n")
	inFence := false
	for i, line := range lines {
		trim := strings.TrimSpace(line)
		if (!inFence && strings.HasPrefix(trim, "```")) || (inFence && trim == "```") {
			inFence = !inFence
			continue
		}
		if inFence {
			continue
		}
		var out strings.Builder
		last := 0
		for _, m := range span.FindAllStringSubmatchIndex(line, -1) {
			out.WriteString(markdownLiteral(line[last:m[0]]))
			token := line[m[0]:m[1]]
			switch {
			case m[2] >= 0:
				out.WriteString(token)
			case m[12] >= 0:
				out.WriteString(cite(line[m[12]:m[13]]))
			case m[8] >= 0:
				u, err := url.Parse(line[m[10]:m[11]])
				if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" {
					out.WriteString("\\")
				}
				out.WriteString(html.EscapeString(token))
			default:
				out.WriteString(citeInEmphasis(html.EscapeString(token), cite))
			}
			last = m[1]
		}
		out.WriteString(markdownLiteral(line[last:]))
		lines[i] = out.String()
	}
	return strings.Join(lines, "\n")
}

func Export(title, label string, at time.Time, writers, reviewers string, official bool, sections []domain.DocReportSectionContent, format string) (string, string) {
	return ExportWithSources(title, label, at, writers, reviewers, official, sections, format, nil)
}

// Number sources in order of use, resolving each marker against its own section
// of the frozen snapshot. Different bindings can issue the same marker.
type citationKey struct{ kind, binding, ref, marker string }

type citationIndex struct {
	numbers map[citationKey]int
	labels  []string
}

func (refs *citationIndex) section(sources []Source, format string, official bool) func(string) string {
	known := make(map[string]Source, len(sources))
	for _, s := range sources {
		known[s.Marker] = s
	}
	return func(marker string) string {
		s, ok := known[marker]
		if !ok && official {
			return "〔未核实来源 · " + marker + "〕"
		}
		key := citationKey{s.Kind, s.BindingID, s.Ref, marker}
		number := refs.numbers[key]
		if number == 0 {
			label := marker
			if title := strings.Join(strings.Fields(s.Title), " "); title != "" {
				label = title + " · " + marker
			}
			refs.labels = append(refs.labels, label)
			number = len(refs.labels)
			if refs.numbers == nil {
				refs.numbers = make(map[citationKey]int)
			}
			refs.numbers[key] = number
		}
		switch format {
		case "md":
			return fmt.Sprintf("[^%d]", number)
		case "docx":
			return fmt.Sprintf("<sup>[%d]</sup>", number)
		case "preview":
			return fmt.Sprintf(`<sup><button type="button" data-source-number="%d" aria-label="查看参考来源 %d">[%d]</button></sup>`, number, number, number)
		default:
			return fmt.Sprintf(`<sup><a href="#source-%d">[%d]</a></sup>`, number, number)
		}
	}
}

func ReleasePreview(sections []domain.DocReportSectionContent, sources map[string][]Source) ([]string, []string) {
	var refs citationIndex
	rendered := make([]string, len(sections))
	for i, section := range sections {
		doc := ParseMarkdown(section.Body)
		doc.citation = refs.section(sources[section.ID], "preview", true)
		rendered[i] = doc.HTML().HTML
	}
	return rendered, refs.labels
}

func ExportWithSources(title, label string, at time.Time, writers, reviewers string, official bool, sections []domain.DocReportSectionContent, format string, sources map[string][]Source) (string, string) {
	var out strings.Builder
	var refs citationIndex
	date := at.UTC().Format(time.RFC3339)
	meta := fmt.Sprintf("版本 %s · 编写 %s · 校审 %s · %s", label, writers, reviewers, date)
	if format == "html" {
		fmt.Fprintf(&out, `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>%s</title><style>@page{size:A4;margin:18mm}body{font:16px/1.65 system-ui;max-width:52rem;margin:auto;padding:1rem}table{border-collapse:collapse}td,th{border:1px solid #999;padding:.3em}pre{white-space:pre-wrap}h2{break-after:avoid}.draft{position:fixed;top:45%%;left:22%%;transform:rotate(-30deg);opacity:.12;font-size:7rem;pointer-events:none}</style><main><h1>%s</h1><table><tr><th>版本</th><td>%s</td></tr><tr><th>编写</th><td>%s</td></tr><tr><th>校审</th><td>%s</td></tr><tr><th>时间（UTC）</th><td>%s</td></tr></table>`, html.EscapeString(title), html.EscapeString(title), html.EscapeString(label), html.EscapeString(writers), html.EscapeString(reviewers), date)
		if !official {
			out.WriteString(`<div class="draft">DRAFT</div>`)
		}
		for _, s := range sections {
			doc := ParseMarkdown(s.Body)
			doc.citation = refs.section(sources[s.ID], format, official)
			fmt.Fprintf(&out, "<section><h2>%s</h2>%s</section>", html.EscapeString(s.Heading), doc.HTML().HTML)
		}
		if len(refs.labels) > 0 {
			out.WriteString("<h2>参考来源</h2><ol>")
			for i, label := range refs.labels {
				fmt.Fprintf(&out, `<li id="source-%d">%s</li>`, i+1, html.EscapeString(label))
			}
			out.WriteString("</ol>")
		}
		out.WriteString("</main></html>")
		return out.String(), "text/html; charset=utf-8"
	}
	if !official {
		out.WriteString("> **DRAFT — 过程草稿，非正式发布版本**\n\n")
	}
	fmt.Fprintf(&out, "# %s\n\n%s\n", markdownLiteral(title), markdownLiteral(meta))
	for _, s := range sections {
		fmt.Fprintf(&out, "\n## %s\n\n%s\n", markdownLiteral(s.Heading), exportMarkdown(s.Body, refs.section(sources[s.ID], format, official)))
	}
	if len(refs.labels) > 0 {
		out.WriteString("\n## 参考来源\n\n")
		for i, label := range refs.labels {
			fmt.Fprintf(&out, "[^%d]: %s\n", i+1, strings.NewReplacer("\\", "\\\\", "[", "\\[", "]", "\\]", "<", "&lt;", ">", "&gt;").Replace(label))
		}
	}
	return out.String(), "text/markdown; charset=utf-8"
}
