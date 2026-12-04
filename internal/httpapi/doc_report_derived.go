package httpapi

import (
	"net/http"
	"os"
	"strconv"

	"agentflow/internal/repo"
	"github.com/gin-gonic/gin"
)

// checkDerivedReport is called before generic project privileges or forwarding.
// Every emergency read is authorized and recorded by the report transaction.
func (d *deps) checkDerivedReport(c *gin.Context, id string, write bool) bool {
	if id == "" {
		return true
	}
	user, ok := d.requestUser(c.Request, true)
	if !authRequired() || !ok || user.ID <= 0 {
		c.AbortWithStatusJSON(404, gin.H{"code": "not_found"})
		return false
	}
	flag, _ := strconv.ParseBool(os.Getenv("AGENTFLOW_DOC_REPORTS_ADMIN_READ"))
	actor := repo.DocReportActor{ID: user.ID, EmergencyAdmin: flag && d.isPlatformAdmin(c.Request)}
	if _, err := d.repo.DocReportOperation(c.Request.Context(), actor, "derived_read", repo.DocReportRequest{ReportID: id}); err != nil {
		reportError(c, err)
		c.Abort()
		return false
	}
	if write {
		c.AbortWithStatusJSON(http.StatusConflict, gin.H{"code": "report_run_managed", "error": "请在业务报告中操作"})
		return false
	}
	return true
}
func (d *deps) checkDerivedIssue(c *gin.Context, id string, write bool) bool {
	if id == "" {
		return true
	}
	reportID, err := d.repo.ReportIDForIssue(c.Request.Context(), id)
	if err != nil {
		reportError(c, err)
		c.Abort()
		return false
	}
	return d.checkDerivedReport(c, reportID, write)
}

func (d *deps) hiddenReportIssues(c *gin.Context, ids []string) (map[string]bool, error) {
	refs, err := d.repo.ReportIssueProjects(c.Request.Context(), ids)
	if err != nil {
		return nil, err
	}
	hidden := map[string]bool{}
	projects := map[string]bool{}
	u, ok := d.requestUser(c.Request, true)
	for id, pid := range refs {
		member, checked := projects[pid]
		if !checked {
			if ok && authRequired() {
				project, exists := d.repo.Project(pid)
				member = exists && project.HasMember(u.ID)
			}
			projects[pid] = member
		}
		if !member {
			hidden[id] = true
		}
	}
	return hidden, nil
}
