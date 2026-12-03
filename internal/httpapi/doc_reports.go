package httpapi

import (
	"context"
	"errors"
	"net/http"
	"os"
	"strconv"
	"strings"

	"agentflow/internal/docreport"
	"agentflow/internal/domain"
	"agentflow/internal/repo"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type docReportsHandlers struct {
	*deps
	assistant *assistantHandlers
	jobs      reportJobSlots
	word      reportWordConverter
}

func registerDocReportRoutes(g *gin.Engine, h *docReportsHandlers) {
	space := g.Group("/api/doc-report-spaces/:projectId")
	space.GET("", h.handle("space"))
	space.GET("/ai-readiness", h.handle("ai_readiness"))
	space.GET("/ai-config", h.handle("ai_config"))
	space.PUT("/ai-config", h.handle("save_ai_config"))
	space.PUT("", h.handle("configure"))
	space.PUT("/roles/:userId", h.handle("roles"))
	space.GET("/reports", h.handle("list"))
	space.GET("/decisions", h.handle("pipeline_decisions"))
	space.GET("/queue", h.handle("queue"))
	space.POST("/reports", h.handle("create"))
	space.POST("/tasks", h.handle("new_task"))
	report := g.Group("/api/doc-reports/:id")
	report.GET("", h.handle("get"))
	report.GET("/live", h.handle("live"))
	report.GET("/pipeline", h.handle("pipeline"))
	report.POST("/pipeline", h.handle("pipeline_convert"))
	report.POST("/pipeline/context", h.handle("pipeline_context"))
	report.POST("/pipeline/retry-signoff", h.handle("pipeline_retry_signoff"))
	report.POST("/pipeline/start", h.handle("pipeline_start"))
	for _, action := range []string{"pause", "resume", "cancel", "retry", "decide"} {
		report.POST("/pipeline/"+action, h.handle("pipeline_"+action))
	}
	report.POST("/actions/sign", h.handle("pipeline_sign"))
	report.GET("/context-snapshots", h.handle("context_snapshots"))
	report.GET("/context-snapshots/:ref", h.handle("context_snapshots"))
	report.PATCH("", h.handle("patch"))
	report.PUT("/sections/:sid", h.handle("section"))
	report.POST("/sections", h.handle("add"))
	report.DELETE("/sections/:sid", h.handle("remove"))
	report.PUT("/structure", h.handle("order"))
	for _, op := range []string{"submit", "withdraw", "claim", "unclaim", "complete_review", "return", "revise", "release", "start_draft", "archive", "unarchive"} {
		report.POST("/actions/"+op, h.handle(op))
	}
	report.POST("/releases/:ref/rsi", h.handle("rsi"))
	report.GET("/rsi-runs", h.handle("rsi_runs"))
	space.GET("/learnings", h.handle("learnings"))
	g.POST("/api/doc-report-learnings/:resource/decide", h.handle("learning_decision"))
	report.POST("/ai/write", h.handle("write"))
	report.POST("/ai/review", h.handle("review"))
	report.GET("/sections/:sid/preview", h.handle("section_preview"))
	report.GET("/ai/suggestions", h.handle("suggestions"))
	g.GET("/api/doc-report-suggestions/:resource", h.handle("suggestion"))
	g.POST("/api/doc-report-suggestions/:resource/decide", h.handle("decide"))
	space.GET("/knowledge", h.handle("knowledge"))
	space.POST("/knowledge", h.handle("bind"))
	g.POST("/api/doc-report-knowledge/:resource/approve", h.handle("approve_binding"))
	g.DELETE("/api/doc-report-knowledge/:resource", h.handle("revoke_binding"))
	report.GET("/revisions", h.handle("history"))
	report.GET("/revisions/:ref", h.handle("snapshot"))
	report.GET("/revisions/:ref/export", h.handle("export"))
	report.GET("/diff", h.handle("diff"))
	report.GET("/events", h.handle("events"))
	report.GET("/comments", h.handle("comments"))
	report.POST("/comments", h.handle("comment"))
	g.POST("/api/doc-report-comments/:resource/status", h.handle("comment_status"))
	space.GET("/materials", h.handle("materials"))
	space.POST("/materials", h.handle("upload"))
	g.GET("/api/doc-report-materials/:resource/content", h.handle("download"))
	g.DELETE("/api/doc-report-materials/:resource", h.handle("delete_material"))
	g.POST("/api/doc-reports/preview", h.handle("preview"))
}

func reportError(c *gin.Context, err error) {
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
		isAdmin := domain.IsPlatformAdmin(stored) || repo.IsAllowlistedPlatformAdmin(stored.LoginName)
		actor.PlatformAdmin = actor.Interactive && isAdmin
		actor.EmergencyAdmin = flag && isAdmin
		var q repo.DocReportRequest
		if op == "upload" {
			// A failed membership/role check should never read an attachment.
			if _, err := h.repo.DocReportOperation(c.Request.Context(), actor, "upload_access", repo.DocReportRequest{ProjectID: c.Param("projectId")}); err != nil {
				reportError(c, err)
				return
			}
			if !readReportUpload(c, &q) {
				return
			}
		} else if c.Request.Method != "GET" && c.Request.Method != "DELETE" {
			c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 2<<20)
			if err := c.ShouldBindJSON(&q); err != nil {
				c.JSON(400, gin.H{"code": "invalid_request"})
				return
			}
		}
		if op != "preview" {
			q.ProjectID = c.Param("projectId")
			if op == "materials" || op == "knowledge" || op == "learnings" {
				q.ReportID = c.Query("reportId")
			} else if op != "upload" && op != "bind" {
				q.ReportID = c.Param("id")
			}
		} else if q.ProjectID == "" {
			c.JSON(400, gin.H{"code": "project_required"})
			return
		}
		if op != "comment" && op != "write" {
			q.SectionID = c.Param("sid")
		}
		q.ResourceID = c.Param("resource")
		q.Ref = c.Param("ref")
		q.From = c.Query("from")
		q.To = c.Query("to")
		q.Format = c.Query("format")
		q.Purge = c.Query("purge") == "1"
		q.After, _ = strconv.ParseInt(c.Query("after"), 10, 64)
		q.Limit, _ = strconv.Atoi(c.Query("limit"))
		if op == "learnings" {
			q.IncludePlatform = c.Query("includePlatform") == "1"
			q.Scope = c.Query("scope")
			q.Kind = c.Query("kind")
		}
		if op == "comments" || op == "suggestions" || op == "learnings" {
			q.Status = c.Query("status")
			q.RevisionRef = c.Query("revisionRef")
		}
		q.Query = c.Query("q")
		q.State = c.Query("state")
		q.UserID, _ = strconv.ParseInt(c.Param("userId"), 10, 64)
		if op == "remove" {
			q.BaseVersion, _ = strconv.Atoi(c.Query("baseVersion"))
			q.BaseStructureVersion, _ = strconv.Atoi(c.Query("baseStructureVersion"))
		}
		if op == "write" || op == "review" || op == "rsi" {
			h.launchReportAI(c, stored, actor, op, q)
			return
		}
		if op == "live" {
			h.reportLive(c, actor, q)
			return
		}
		var result any
		var err error
		if op == "pipeline_start" {
			result, err = h.startReport(c.Request.Context(), actor, q)
		} else {
			result, err = h.repo.DocReportOperation(c.Request.Context(), actor, op, q)
		}
		if err == nil && op == "pipeline_retry_signoff" {
			if h.engine == nil {
				err = &repo.DocReportError{Status: 503, Code: "engine_unavailable"}
			} else {
				err = h.engine.SettleReportSignoff(c.Request.Context(), result.(repo.ReportSignoffWork))
			}
			if err == nil {
				result, err = h.repo.DocReportOperation(c.Request.Context(), actor, "pipeline", q)
			}
		}
		if err == nil && (op == "pipeline_context" || op == "pipeline_convert") {
			if ticket, reserved := result.(repo.ReportDispatch); reserved {
				result, err = h.dispatchReport(c.Request.Context(), actor, q, ticket)
				if err == nil {
					status := http.StatusOK
					if op == "pipeline_convert" {
						status = http.StatusCreated
					}
					err = h.repo.CompletePipelineReceipt(context.WithoutCancel(c.Request.Context()), actor.ID, q.ReportID+"/"+op, q.IdempotencyKey, status, result)
				}
			}
		}
		if err == nil && (op == "pipeline_sign" || op == "pipeline_decide" || op == "pipeline_pause" || op == "pipeline_resume" || op == "pipeline_retry" || op == "pipeline_cancel") {
			result, err = h.finishReportControl(c, actor, q, op, result)
		}
		if err == nil && op == "new_task" && q.ReportPipelineRequest != nil && q.Start {
			result, err = h.startCreatedTask(c.Request.Context(), actor, q, result)
		}
		if err != nil {
			reportError(c, err)
			return
		}
		switch rows := result.(type) {
		case *repo.DocReportSuggestion:
			h.markReportCitations(c, rows)
		case []repo.DocReportSuggestion:
			for i := range rows {
				h.markReportCitations(c, &rows[i])
			}
		}
		switch v := result.(type) {
		case repo.DocReportSnapshot:
			if op == "export" && q.Format == "docx" {
				file := h.word.download(c, v)
				if file == nil {
					return
				}
				q.Ref = v.Label
				if _, err := h.repo.DocReportOperation(c.Request.Context(), actor, "word_export_complete", q); err != nil {
					reportError(c, err)
					return
				}
				sendReportFile(c, *file)
				return
			}
			if c.Query("render") == "1" {
				var rendered, references []string
				if v.Released {
					rendered, references = docreport.ReleasePreview(v.Sections, v.Sources)
				} else {
					for _, sec := range v.Sections {
						rendered = append(rendered, docreport.Preview(sec.Body).HTML)
					}
				}
				c.JSON(200, struct {
					repo.DocReportSnapshot
					Rendered            []string `json:"rendered"`
					References          []string `json:"references,omitempty"`
					WordExportAvailable bool     `json:"wordExportAvailable,omitempty"`
				}{v, rendered, references, v.Released && h.word.available()})
				return
			}
		case repo.DocReportDownload:
			sendReportFile(c, v)
			return
		case repo.DocReportComparison:
			c.JSON(200, reportDiff(v))
			return
		}
		status := 200
		if op == "create" || op == "new_task" || op == "pipeline_convert" {
			status = 201
		}
		c.JSON(status, result)
	}
}
