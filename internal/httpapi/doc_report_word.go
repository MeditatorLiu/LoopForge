package httpapi

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"time"

	"agentflow/internal/docreport"
	"agentflow/internal/repo"
	"github.com/gin-gonic/gin"
)

const reportWordMIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

// Keep document conversion outside both the database transaction and the AI job queue.
var reportWordSlots = make(chan struct{}, 2)

func reportWordAvailable() bool {
	_, err := exec.LookPath("pandoc")
	return err == nil
}

func sendReportWord(c *gin.Context, s repo.DocReportSnapshot) {
	path, err := exec.LookPath("pandoc")
	if err != nil {
		c.JSON(503, gin.H{"code": "word_export_unavailable", "error": "此服务器尚未配置 Word 导出。"})
		return
	}
	select {
	case reportWordSlots <- struct{}{}:
		defer func() { <-reportWordSlots }()
	default:
		c.Header("Retry-After", "3")
		c.JSON(503, gin.H{"code": "word_export_busy", "error": "正在生成其他文档，请稍后重试。"})
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 20*time.Second)
	defer cancel()
	dir, err := os.MkdirTemp("", "docreport-word-*")
	if err != nil {
		c.JSON(503, gin.H{"code": "word_export_failed", "error": "无法准备 Word 导出临时目录。"})
		return
	}
	defer os.RemoveAll(dir)
	cmd := exec.CommandContext(ctx, path, "--sandbox", "--data-dir", dir, "--from=html", "--to=docx")
	cmd.Dir = dir
	cmd.Env = []string{"HOME=" + dir, "LANG=C.UTF-8", "TZ=UTC", "SOURCE_DATE_EPOCH=" + strconv.FormatInt(s.CreatedAt.Unix(), 10)}
	cmd.Stdin = strings.NewReader(docreport.WordHTML(s.Title, s.Label, s.CreatedAt, s.Writers, s.Reviewers, s.Sections, s.SourceLabels()))
	data, err := cmd.Output()
	if err != nil {
		if errors.Is(ctx.Err(), context.Canceled) {
			return
		}
		c.JSON(503, gin.H{"code": "word_export_failed", "error": "Word 文件生成失败，请稍后重试或下载其他格式。"})
		return
	}
	sendReportFile(c, repo.DocReportDownload{Name: docreport.WordFilename(s.Title, s.Label), Mime: reportWordMIME, Data: data})
}
