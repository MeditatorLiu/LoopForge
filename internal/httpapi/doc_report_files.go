package httpapi

import (
	"errors"
	"io"
	"mime"
	"net/http"
	"strings"

	"agentflow/internal/domain"
	"agentflow/internal/evolution"
	"agentflow/internal/repo"

	"github.com/gin-gonic/gin"
)

func readReportUpload(c *gin.Context, q *repo.DocReportRequest) bool {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, repo.MaxReportUpload+(128<<10))
	file, header, err := c.Request.FormFile("file")
	if err != nil {
		var large *http.MaxBytesError
		if errors.As(err, &large) {
			c.JSON(413, gin.H{"code": "file_too_large"})
		} else {
			c.JSON(400, gin.H{"code": "file_required"})
		}
		return false
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, repo.MaxReportUpload+1))
	if err != nil {
		c.JSON(400, gin.H{"code": "invalid_file"})
		return false
	}
	if len(data) > repo.MaxReportUpload {
		c.JSON(413, gin.H{"code": "file_too_large"})
		return false
	}
	q.ReportID = c.Request.FormValue("reportId")
	q.Upload = &repo.DocReportUpload{Name: header.Filename, Mime: http.DetectContentType(data), Content: data}
	return true
}
func sendReportFile(c *gin.Context, file repo.DocReportDownload) {
	c.Header("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": file.Name}))
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Content-Security-Policy", "default-src 'none'")
	c.Data(200, file.Mime, file.Data)
}

// Prefer stable IDs. A seeded copy may need heading fallback; match each
// original section at most once, including repeated headings.
func reportDiff(pair repo.DocReportComparison) any {
	type section = domain.DocReportSectionContent
	used := map[string]bool{}
	orig := map[string]section{}
	byHeading := map[string][]section{}
	reserved := map[string]bool{}
	positions := map[string]int{}
	var moved []gin.H
	normalize := func(s string) string { return strings.ToLower(strings.Join(strings.Fields(s), " ")) }
	for i, s := range pair.From.Sections {
		positions[s.ID] = i + 1
		orig[s.ID] = s
		byHeading[normalize(s.Heading)] = append(byHeading[normalize(s.Heading)], s)
	}
	for _, s := range pair.To.Sections {
		reserved[s.ID] = true
	}
	var files []*domain.EvoSOPChangeFile
	add := func(id, title, a, b string) {
		if a != b {
			if f := evolution.BuildAssetDiffFile("section", id, title, a, b); f != nil {
				files = append(files, f)
			}
		}
	}
	text := func(s section) string { return s.Heading + "\n" + s.Body }
	for i, s := range pair.To.Sections {
		old, ok := orig[s.ID]
		if !ok {
			for _, cand := range byHeading[normalize(s.Heading)] {
				if !used[cand.ID] && !reserved[cand.ID] {
					old = cand
					ok = true
					break
				}
			}
		}
		before := ""
		if ok {
			used[old.ID] = true
			if pos := positions[old.ID]; pos != i+1 {
				moved = append(moved, gin.H{"heading": s.Heading, "from": pos, "to": i + 1})
			}
			before = text(old)
		}
		add(s.ID, s.Heading, before, text(s))
	}
	for _, s := range pair.From.Sections {
		if !used[s.ID] {
			add(s.ID, s.Heading, text(s), "")
		}
	}
	return gin.H{"from": pair.From.Label, "to": pair.To.Label, "files": files, "moved": moved}
}
