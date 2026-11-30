package docreport

import (
	"html"
	"net/url"
	"regexp"
	"strconv"
	"strings"
)

type block struct {
	tag, text string
	children  []block
}
type Document struct {
	plainLinks bool
	citation   func(string) string
	blocks     []block
	source     string
	warnings   []string
}
type PreviewResult struct {
	HTML string   `json:"html"`
	Lint []string `json:"lint"`
}

var heading = regexp.MustCompile(`^(#{2,4}) +(.+)$`)
var listItem = regexp.MustCompile(`^( *)([-*]|[0-9]+\.) +(.+)$`)
var tableDivider = regexp.MustCompile(`^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?$`)
var rawHTML = regexp.MustCompile(`</?[A-Za-z][^>]*>`)
var span = regexp.MustCompile("\x60([^\x60\n]+)\x60|\\*\\*([^*\n]+)\\*\\*|\\*([^*\n]+)\\*|\\[([^]\\n]+)\\]\\(([^ )\\n]+)\\)|\\[\\[cite:([a-zA-Z0-9_-]+)\\]\\]")

func splitCells(s, tag string) block {
	row := block{tag: "tr"}
	for _, cell := range strings.Split(strings.Trim(strings.TrimSpace(s), "|"), "|") {
		row.children = append(row.children, block{tag: tag, text: strings.TrimSpace(cell)})
	}
	return row
}
func listBlock(lines []string, at int, depth int) (block, int) {
	first := listItem.FindStringSubmatch(lines[at])
	indent := len(first[1])
	ordered := strings.HasSuffix(first[2], ".")
	b := block{tag: "ul"}
	if ordered {
		b.tag = "ol"
	}
	for at < len(lines) {
		item := listItem.FindStringSubmatch(lines[at])
		if item == nil || len(item[1]) < indent {
			break
		}
		if len(item[1]) > indent && depth == 1 && len(b.children) > 0 {
			child, next := listBlock(lines, at, 2)
			last := &b.children[len(b.children)-1]
			last.children = append(last.children, child)
			at = next
			continue
		}
		if strings.HasSuffix(item[2], ".") != ordered {
			break
		}
		b.children = append(b.children, block{tag: "li", text: item[3]})
		at++
	}
	return b, at
}

func ParseMarkdown(source string) Document {
	d := Document{source: strings.ReplaceAll(source, "\r\n", "\n"), warnings: []string{}}
	lines := strings.Split(d.source, "\n")
	var paragraph []string
	flush := func() {
		if len(paragraph) > 0 {
			d.blocks = append(d.blocks, block{tag: "p", text: strings.Join(paragraph, "\n")})
			paragraph = nil
		}
	}
	for i := 0; i < len(lines); {
		line := lines[i]
		trim := strings.TrimSpace(line)
		i++
		var b block
		switch {
		case trim == "":
			flush()
			continue
		case strings.HasPrefix(trim, "```"):
			start := i
			for i < len(lines) && strings.TrimSpace(lines[i]) != "```" {
				i++
			}
			b = block{tag: "pre", text: strings.Join(lines[start:i], "\n")}
			if i < len(lines) {
				i++
			} else {
				d.warnings = append(d.warnings, "代码块尚未闭合")
			}
		case heading.MatchString(line):
			m := heading.FindStringSubmatch(line)
			b = block{tag: "h" + strconv.Itoa(len(m[1])), text: m[2]}
		case trim == "---":
			b = block{tag: "hr"}
		case strings.HasPrefix(trim, ">"):
			b = block{tag: "blockquote", text: strings.TrimSpace(trim[1:])}
		case listItem.MatchString(line):
			b, i = listBlock(lines, i-1, 1)
		case strings.Contains(line, "|") && i < len(lines) && tableDivider.MatchString(strings.TrimSpace(lines[i])):
			b = block{tag: "table", children: []block{splitCells(line, "th")}}
			i++
			for i < len(lines) && strings.Contains(lines[i], "|") {
				b.children = append(b.children, splitCells(lines[i], "td"))
				i++
			}
		default:
			paragraph = append(paragraph, line)
			continue
		}
		flush()
		d.blocks = append(d.blocks, b)
	}
	flush()
	return d
}

// The inline parser consumes an entire emphasis span. Resolve its citations
// while keeping literal code examples and the already escaped text intact.
func citeInEmphasis(escaped string, cite func(string) string) string {
	if cite == nil {
		return escaped
	}
	return citeToken.ReplaceAllStringFunc(escaped, func(token string) string {
		if strings.HasPrefix(token, "[[cite:") {
			return cite(token[7 : len(token)-2])
		}
		return token
	})
}

func (d *Document) inline(s string) string {
	if rawHTML.MatchString(s) {
		d.warnings = append(d.warnings, "原始 HTML 按文字显示")
	}
	var out strings.Builder
	last := 0
	for _, idx := range span.FindAllStringSubmatchIndex(s, -1) {
		out.WriteString(html.EscapeString(s[last:idx[0]]))
		last = idx[1]
		esc := func(group int) string { return html.EscapeString(s[idx[group*2]:idx[group*2+1]]) }
		switch {
		case idx[2] >= 0:
			out.WriteString("<code>" + esc(1) + "</code>")
		case idx[4] >= 0:
			out.WriteString("<strong>" + citeInEmphasis(esc(2), d.citation) + "</strong>")
		case idx[6] >= 0:
			out.WriteString("<em>" + citeInEmphasis(esc(3), d.citation) + "</em>")
		case idx[8] >= 0:
			u, err := url.Parse(s[idx[10]:idx[11]])
			if err == nil && (u.Scheme == "https" || u.Scheme == "http") && u.Hostname() != "" {
				if d.plainLinks {
					out.WriteString(esc(4) + "（" + esc(5) + "）")
					continue
				}
				out.WriteString(`<a rel="noreferrer" href="` + esc(5) + `">` + esc(4) + "</a>")
			} else {
				out.WriteString(esc(0))
				d.warnings = append(d.warnings, "仅支持 HTTP(S) 链接")
			}
		default:
			if d.citation != nil {
				out.WriteString(d.citation(esc(6)))
				continue
			}
			out.WriteString("<cite>" + esc(0) + "</cite>")
			d.warnings = append(d.warnings, "引用尚待核对")
		}
	}
	out.WriteString(html.EscapeString(s[last:]))
	return out.String()
}
func (d *Document) render(b block, out *strings.Builder) {
	if b.tag == "hr" {
		out.WriteString("<hr>")
		return
	}
	if b.tag == "pre" {
		out.WriteString("<pre><code>" + html.EscapeString(b.text) + "</code></pre>")
		return
	}
	out.WriteString("<" + b.tag + ">")
	out.WriteString(d.inline(b.text))
	for _, child := range b.children {
		d.render(child, out)
	}
	out.WriteString("</" + b.tag + ">")
}
func (d Document) HTML() PreviewResult {
	var out strings.Builder
	for _, b := range d.blocks {
		d.render(b, &out)
		out.WriteByte('\n')
	}
	return PreviewResult{HTML: out.String(), Lint: d.warnings}
}
func (d Document) Markdown() string     { return d.source }
func Preview(text string) PreviewResult { return ParseMarkdown(text).HTML() }
