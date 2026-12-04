//go:build relay_test_adapter

package httpapi

import (
	"crypto/subtle"
	"log"
	"net/http"
	"os"
	"strings"

	"agentflow/internal/repo"
	"github.com/gin-gonic/gin"
)

type testRelayHandlers struct{ repo *repo.TestRelayRepo }

func registerReportRelay(g *gin.Engine, d *deps) bool {
	enabled := false
	for _, project := range strings.Split(os.Getenv("AGENTFLOW_TEST_AI_RELAY_PROJECTS"), ",") {
		project = strings.TrimSpace(project)
		if d.repo.ReportRelayAvailable(project) {
			if err := d.repo.InitRelay(project); err != nil {
				log.Printf("测试中继建表失败: %v", err)
				return false
			}
			enabled = true
			break
		}
	}
	if !enabled {
		return false
	}
	h := testRelayHandlers{repo: d.repo.TestRelayRepo}
	routes := g.Group("/api/test-ai-relay/requests", func(c *gin.Context) {
		token := os.Getenv("AGENTFLOW_TEST_AI_RELAY_TOKEN")
		if len(token) < 32 || subtle.ConstantTimeCompare([]byte(c.GetHeader("Authorization")), []byte("Relay "+token)) != 1 {
			c.AbortWithStatusJSON(401, gin.H{"code": "authentication_required"})
			return
		}
		c.Header("Cache-Control", "no-store")
		c.Next()
	})
	routes.GET("", h.list)
	routes.GET("/:id", h.read)
	routes.GET("/:id/inputs", h.read)
	routes.POST("/:id/response", h.reply)
	routes.POST("/:id/fail", h.reply)
	log.Print("已开启隔离测试中继（非模型），仅限显式授权的合成项目")
	return true
}
func (h testRelayHandlers) list(c *gin.Context) {
	out, err := h.repo.RelayPending(c.Request.Context(), c.Query("projectId"))
	if err != nil {
		reportError(c, err)
		return
	}
	c.JSON(200, out)
}
func (h testRelayHandlers) read(c *gin.Context) {
	path := ""
	if strings.HasSuffix(c.FullPath(), "/inputs") {
		path = c.Query("path")
		if path == "" {
			c.JSON(400, gin.H{"code": "path_required"})
			return
		}
	}
	out, err := h.repo.RelayRead(c.Request.Context(), c.Param("id"), path)
	if err != nil {
		reportError(c, err)
		return
	}
	if path != "" {
		c.Data(200, "text/plain; charset=utf-8", []byte(out.(string)))
		return
	}
	c.JSON(200, out)
}
func (h testRelayHandlers) reply(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 12<<20)
	var v repo.RelayReply
	if err := c.ShouldBindJSON(&v); err != nil {
		c.JSON(422, gin.H{"code": "invalid_reply"})
		return
	}
	if err := h.repo.ReplyRelay(c.Request.Context(), c.Param("id"), v, strings.HasSuffix(c.FullPath(), "/fail")); err != nil {
		reportError(c, err)
		return
	}
	c.JSON(200, gin.H{"accepted": true})
}
