package httpapi

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"io/fs"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"

	"agentflow/internal/docreport"
	"agentflow/internal/repo"
	"github.com/gin-gonic/gin"
)

const reportWordMIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

// Keep document conversion outside both the database transaction and the AI job queue.
var reportWordSlots = make(chan struct{}, 2)

// Probe once per handler with synthetic input. Both the probe and downloads
// use the same converter, sandbox flags, empty directory and DOCX check.
type reportWordConverter struct {
	once sync.Once
	path string
}

func (w *reportWordConverter) available() bool {
	w.once.Do(func() {
		path, err := exec.LookPath("pandoc")
		if err != nil {
			return
		}
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if _, err := convertReportWord(ctx, path, "<p>Word</p>", 0); err == nil {
			w.path = path
		}
	})
	return w.path != ""
}

func (w *reportWordConverter) download(c *gin.Context, s repo.DocReportSnapshot) *repo.DocReportDownload {
	if !w.available() {
		c.JSON(503, gin.H{"code": "word_export_unavailable", "error": "此服务器的 Word 转换器不可用。"})
		return nil
	}
	select {
	case reportWordSlots <- struct{}{}:
		defer func() { <-reportWordSlots }()
	default:
		c.Header("Retry-After", "3")
		c.JSON(503, gin.H{"code": "word_export_busy", "error": "正在生成其他文档，请稍后重试。"})
		return nil
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 20*time.Second)
	defer cancel()
	body := docreport.WordHTML(s.Title, s.Label, s.CreatedAt, s.Writers, s.Reviewers, s.Sections, s.Sources)
	data, err := convertReportWord(ctx, w.path, body, s.CreatedAt.Unix())
	if err != nil {
		if errors.Is(ctx.Err(), context.Canceled) {
			return nil
		}
		c.JSON(503, gin.H{"code": "word_export_failed", "error": "Word 文件生成失败，请稍后重试或下载其他格式。"})
		return nil
	}
	return &repo.DocReportDownload{Name: docreport.WordFilename(s.Title, s.Label), Mime: reportWordMIME, Data: data}
}

func convertReportWord(ctx context.Context, path, body string, epoch int64) ([]byte, error) {
	dir, err := os.MkdirTemp("", "docreport-word-*")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(dir)
	cmd := exec.CommandContext(ctx, path, "--sandbox", "--data-dir", dir, "--from=html", "--to=docx")
	cmd.Dir = dir
	cmd.Env = []string{"HOME=" + dir, "LANG=C.UTF-8", "TZ=UTC", "SOURCE_DATE_EPOCH=" + strconv.FormatInt(epoch, 10)}
	cmd.Stdin = strings.NewReader(body)
	data, err := cmd.Output()
	if err != nil {
		return nil, err
	}
	pkg, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, err
	}
	for _, name := range []string{"[Content_Types].xml", "_rels/.rels", "word/document.xml"} {
		part, err := fs.Stat(pkg, name)
		if err != nil || !part.Mode().IsRegular() || part.Size() == 0 {
			return nil, errors.New("incomplete DOCX package")
		}
	}
	return data, nil
}
