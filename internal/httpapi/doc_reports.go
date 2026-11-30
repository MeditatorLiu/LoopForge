package httpapi

import (
	"errors"
	"net/http"
	"os"
	"strconv"
	"strings"

	"agentflow/internal/repo"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type docReportsHandlers struct{ *deps }

func registerDocReportRoutes(g *gin.Engine, h *docReportsHandlers) {
	space := g.Group("/api/doc-report-spaces/:projectId")
	space.GET("", h.handle("space"))
	space.PUT("", h.handle("configure"))
	space.PUT("/roles/:userId", h.handle("roles"))
	space.GET("/reports", h.handle("list"))
	space.GET("/queue", h.handle("queue"))
	space.POST("/reports", h.handle("create"))
	report := g.Group("/api/doc-reports/:id")
	report.GET("", h.handle("get"))
	report.PATCH("", h.handle("patch"))
	report.PUT("/sections/:sid", h.handle("section"))
	report.POST("/sections", h.handle("add"))
	report.DELETE("/sections/:sid", h.handle("remove"))
	report.PUT("/structure", h.handle("order"))
	report.POST("/actions/submit", h.handle("submit"))
	g.POST("/api/doc-reports/preview", h.handle("preview"))
}

func (h *docReportsHandlers) handle(op string) gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("Cache-Control", "private, no-store")
		if !authRequired() {
			c.JSON(503, gin.H{"code": "auth_required_off", "error": "报告空间需要开启登录鉴权"})
			return
		}
		user, ok := h.requestUser(c.Request, true)
		if !ok || user.ID <= 0 {
			c.JSON(401, gin.H{"code": "authentication_required"})
			return
		}
		stored, ok := h.repo.User(user.ID)
		if !ok || stored.LoginName != user.LoginName {
			c.JSON(401, gin.H{"code": "authentication_required"})
			return
		}
		actor := repo.DocReportActor{ID: user.ID}
		bearer := strings.HasPrefix(strings.ToLower(strings.TrimSpace(c.GetHeader("Authorization"))), "bearer")
		if !bearer {
			interactive, valid := h.interactiveUser(c.Request)
			actor.Interactive = valid && interactive.ID == user.ID
		}
		if actor.Interactive && c.Request.Method != http.MethodGet && op != "preview" && !requireWriteOrigin(c) {
			return
		}
		flag, _ := strconv.ParseBool(os.Getenv("AGENTFLOW_DOC_REPORTS_ADMIN_READ"))
		actor.EmergencyAdmin = flag && h.isPlatformAdmin(c.Request)
		var q repo.DocReportRequest
		if c.Request.Method != "GET" && c.Request.Method != "DELETE" {
			c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 2<<20)
			if err := c.ShouldBindJSON(&q); err != nil {
				c.JSON(400, gin.H{"code": "invalid_request"})
				return
			}
		}
		if op != "preview" {
			q.ProjectID = c.Param("projectId")
			q.ReportID = c.Param("id")
		} else if q.ProjectID == "" {
			c.JSON(400, gin.H{"code": "project_required"})
			return
		}
		q.SectionID = c.Param("sid")
		q.Query = c.Query("q")
		q.State = c.Query("state")
		q.UserID, _ = strconv.ParseInt(c.Param("userId"), 10, 64)
		if op == "remove" {
			q.BaseVersion, _ = strconv.Atoi(c.Query("baseVersion"))
			q.BaseStructureVersion, _ = strconv.Atoi(c.Query("baseStructureVersion"))
		}
		result, err := h.repo.DocReportOperation(c.Request.Context(), actor, op, q)
		if err != nil {
			var problem *repo.DocReportError
			switch {
			case errors.Is(err, gorm.ErrRecordNotFound):
				c.JSON(404, gin.H{"code": "not_found", "error": "未找到报告空间或报告"})
			case errors.As(err, &problem):
				c.JSON(problem.Status, problem)
			default:
				c.Error(err)
				c.JSON(500, gin.H{"code": "report_storage_error"})
			}
			return
		}
		status := 200
		if op == "create" {
			status = 201
		}
		c.JSON(status, result)
	}
}
