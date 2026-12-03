package repo

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"agentflow/internal/docreport"
	"agentflow/internal/domain"

	"gorm.io/gorm"
)

type DocReportsRepo struct {
	*deps
	projects *ProjectsRepo
	catalog  *CatalogRepo
	runs     *RunsRepo
}
type DocReportActor struct {
	ID                                         int64
	Interactive, EmergencyAdmin, PlatformAdmin bool
}
type DocReportRequest struct {
	*ReportPipelineRequest
	DocReportAIFields
	DocReportRSIFields
	ActiveGuides                      []string `json:"-"`
	rsiOutput                         *docreport.RSIOutput
	rsiRun                            *DocReportRSIRun
	completedJob                      *DocReportJob
	Summary                           string                    `json:"summary,omitempty"`
	Bump                              string                    `json:"bump,omitempty"`
	ExpectedRevisionID                string                    `json:"expectedRevisionId,omitempty"`
	ExpectedOpenComments              *int64                    `json:"expectedOpenComments,omitempty"`
	AcknowledgeOpenComments           bool                      `json:"acknowledgeOpenComments,omitempty"`
	ParentID                          string                    `json:"parentId,omitempty"`
	Quote                             string                    `json:"quote,omitempty"`
	RevisionRef                       string                    `json:"revisionRef,omitempty"`
	Status                            string                    `json:"status,omitempty"`
	ResourceID, Ref, From, To, Format string                    `json:"-"`
	After                             int64                     `json:"-"`
	Limit                             int                       `json:"-"`
	Purge                             bool                      `json:"-"`
	Upload                            *DocReportUpload          `json:"-"`
	ProjectID                         string                    `json:"projectId"`
	ReportID                          string                    `json:"reportId"`
	Title                             *string                   `json:"title"`
	Template                          string                    `json:"template"`
	SeedReleaseID                     string                    `json:"seedReleaseId"`
	Writers                           []int64                   `json:"writers"`
	Reviewers                         []int64                   `json:"reviewers"`
	Roles                             []string                  `json:"roles"`
	Enabled                           *bool                     `json:"enabled"`
	Settings                          *domain.DocReportSettings `json:"settings"`
	RowVersion                        int                       `json:"rowVersion"`
	ExpectedStateVersion              int                       `json:"expectedStateVersion"`
	IdempotencyKey                    string                    `json:"idempotencyKey"`
	Note                              string                    `json:"note"`
	BaseVersion                       int                       `json:"baseVersion"`
	BaseStructureVersion              int                       `json:"baseStructureVersion"`
	Heading                           *string                   `json:"heading"`
	Body                              *string                   `json:"body"`
	AfterSectionID                    string                    `json:"afterSectionId"`
	Order                             []string                  `json:"order"`
	Markdown                          string                    `json:"markdown"`
	UserID                            int64                     `json:"-"`
	SectionID                         string                    `json:"sectionId,omitempty"`
	Query, State                      string                    `json:"-"`
}
type DocReportError struct {
	Status  int    `json:"-"`
	Code    string `json:"code"`
	Current any    `json:"current,omitempty"`
}

func (e *DocReportError) Error() string     { return e.Code }
func drError(status int, code string) error { return &DocReportError{Status: status, Code: code} }
func drConflict(code string, current any) error {
	return &DocReportError{Status: 409, Code: code, Current: current}
}
func drID(prefix string) string {
	var buf [16]byte
	_, err := rand.Read(buf[:])
	if err != nil {
		panic(err)
	}
	return prefix + "_" + hex.EncodeToString(buf[:])
}

type reportWorkspace struct {
	pipeline     *reportPipeline
	sectionEdit  bool
	tx           *gorm.DB
	catalog      *CatalogRepo
	runs         *RunsRepo
	actor        DocReportActor
	project      domain.Project
	space        docReportSpace
	caps         domain.DocReportCaps
	report       DocReport
	roles        []docReportRole
	participants []docReportParticipant
	round        docReportReview
}

func (w *reportWorkspace) actions() []string {
	actions := docreport.Actions(w.caps, w.space.Enabled, w.project.ArchivedAt != nil, w.report.State)
	if !w.caps.Member || w.project.ArchivedAt != nil || !w.space.Enabled {
		return actions
	}
	if w.pipeline != nil {
		actions = append(actions, w.decisionActions()...)
		if w.mayRetrySignoff() {
			actions = append(actions, "pipeline_retry_signoff")
		}
		if (w.caps.AssignedWriter || w.caps.Admin) && w.report.State != "archived" {
			actions = append(actions, "pipeline_start")
			if w.actor.Interactive {
				actions = append(actions, "pipeline_context")
			}
		}
		actions = slices.DeleteFunc(actions, func(action string) bool {
			return action == "edit" || action == "submit" || action == "rename" || action == "assign"
		})
		if w.sectionEdit {
			actions = append(actions, "edit")
		}
		return actions
	}
	actions = append(actions, w.reviewActions()...)
	return append(actions, w.aiActions(actions)...)
}
func (w *reportWorkspace) granted(uid int64, role string) bool {
	if !w.project.HasMember(uid) {
		return false
	}
	for _, grant := range w.roles {
		if grant.UserID == uid && grant.Role == role {
			return true
		}
	}
	return false
}
func (w *reportWorkspace) assigned(uid int64, role string) bool {
	if !w.granted(uid, role) {
		return false
	}
	for _, p := range w.participants {
		if p.UserID == uid && p.Role == role {
			return true
		}
	}
	return false
}
func (w *reportWorkspace) event(action, subject, from, to string) error {
	return w.tx.Create(&docReportEvent{ProjectID: w.project.ID, ReportID: w.report.ID, ActorID: w.actor.ID, Action: action, SubjectID: subject, FromState: from, ToState: to}).Error
}
func (w *reportWorkspace) loadProjectRoles() error {
	if err := w.tx.Where("project_id = ?", w.project.ID).Order("user_id, role").Find(&w.roles).Error; err != nil {
		return err
	}
	for i := range w.roles {
		w.roles[i].Stale = !w.project.HasMember(w.roles[i].UserID)
	}
	w.caps.Signer = w.granted(w.actor.ID, "signer")
	w.caps.Writer = w.granted(w.actor.ID, "writer")
	w.caps.Reviewer = w.granted(w.actor.ID, "reviewer")
	return nil
}
func (w *reportWorkspace) loadParticipants() error {
	if err := w.tx.Where("report_id = ?", w.report.ID).Order("user_id, role").Find(&w.participants).Error; err != nil {
		return err
	}
	w.caps.AssignedSigner = w.assigned(w.actor.ID, "signer")
	w.caps.AssignedWriter = w.assigned(w.actor.ID, "writer")
	w.caps.AssignedReviewer = w.assigned(w.actor.ID, "reviewer")
	return nil
}

// DocReportOperation resolves permissions in the same transaction as the
// operation. Project mutations follow the roster writer's project lock first,
// then the report lock, so grants, assignments and submissions see one roster.
func (r *DocReportsRepo) DocReportOperation(ctx context.Context, actor DocReportActor, op string, q DocReportRequest) (any, error) {
	projectID := q.ProjectID
	if q.ResourceID != "" {
		var parent struct{ ProjectID, ReportID string }
		var model any = docReportMaterial{}
		if slices.Contains([]string{"suggestion", "decide"}, op) {
			model = DocReportSuggestion{}
		}
		if op == "approve_binding" || op == "revoke_binding" {
			model = DocReportBinding{}
		}
		if op == "learning_decision" {
			model = DocReportLearning{}
		}
		if op == "comment_status" {
			model = docReportComment{}
		}
		if err := r.DB.WithContext(ctx).Model(model).Select("project_id, report_id").Where("id = ?", q.ResourceID).Take(&parent).Error; err != nil {
			return nil, err
		}
		projectID = parent.ProjectID
		q.ReportID = parent.ReportID
		if op == "learning_decision" && q.Decision == "retire" {
			// Retirement governs reuse in the owning project. The learning keeps
			// its origin report ID for the audit even after that report is archived.
			q.ReportID = ""
		}
	}
	if q.ReportID != "" {
		// Resolve the immutable project ID before taking locks. Use a locking
		// read only after the project lock to avoid reversing lock order.
		var id string
		if err := r.DB.WithContext(ctx).Model(&DocReport{}).Select("project_id").Where("id = ?", q.ReportID).Take(&id).Error; err != nil {
			return nil, err
		}
		if projectID != "" && id != projectID {
			return nil, gorm.ErrRecordNotFound
		}
		projectID = id
	}
	var result any
	read := op == "live_events" || op == "pipeline_decisions" || op == "derived_read" || op == "pipeline" || op == "context_snapshots" || op == "ai_readiness" || op == "ai_config" || op == "space" || op == "list" || op == "queue" || op == "get" || op == "preview" || slices.Contains([]string{"history", "snapshot", "diff", "export", "word_export_complete", "events", "comments", "materials", "download", "section_preview", "upload_access", "knowledge", "suggestions", "suggestion", "ai_resources", "rsi_runs", "learnings", "rsi_access"}, op)
	err := r.DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		w := reportWorkspace{tx: tx, actor: actor, catalog: r.catalog, runs: r.runs}
		if !read || op == "get" || op == "pipeline_decisions" || op == "pipeline" || op == "ai_resources" && q.UseKnowledge || op == "suggestions" || op == "suggestion" || op == "rsi_runs" {
			if err := r.projects.lockProjectInTx(tx, projectID); err != nil {
				return err
			}
		}
		// Confirm a platform-wide approval against the role row in the decision transaction.
		if op == "learning_decision" && actor.PlatformAdmin {
			var user userRow
			if err := r.locking(tx).Select("login_name", "platform_role").Where("id=?", actor.ID).Take(&user).Error; err != nil {
				return err
			}
			w.actor.PlatformAdmin = IsAllowlistedPlatformAdmin(user.LoginName) || domain.IsPlatformAdmin(domain.User{PlatformRole: user.PlatformRole})
		}
		var err error
		w.project, err = r.projects.projectWithMembersInTx(tx, projectID)
		if err != nil {
			return err
		}
		member := w.project.HasMember(actor.ID)
		if !member {
			if !actor.EmergencyAdmin {
				return gorm.ErrRecordNotFound
			}
			if !read || op == "preview" || op == "upload_access" {
				return drError(403, "forbidden")
			}
		}
		w.caps = domain.DocReportCaps{Member: member, Admin: member && actor.ID == w.project.OwnerID, Interactive: actor.Interactive, BreakGlass: !member}
		err = tx.Where("project_id = ?", projectID).Take(&w.space).Error
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		if !w.space.Enabled && op != "space" && op != "configure" {
			return gorm.ErrRecordNotFound
		}
		if !read && w.project.ArchivedAt != nil {
			return drError(409, "project_archived")
		}
		if op == "configure" && w.project.OwnerID == 0 {
			return drError(409, "project_owner_required")
		}
		if err = w.loadProjectRoles(); err != nil {
			return err
		}
		if q.ReportID != "" {
			db := tx
			if !read || op == "get" || op == "pipeline_decisions" || op == "pipeline" {
				db = r.locking(tx)
			}
			if err = db.Where("id = ? AND project_id = ?", q.ReportID, projectID).Take(&w.report).Error; err != nil {
				return err
			}
			if err = w.loadPipeline(); err != nil {
				return err
			}
			if err = w.loadRound(); err != nil {
				return err
			}
			if err = w.loadParticipants(); err != nil {
				return err
			}
		}
		if w.pipeline != nil && (op == "section" || op == "get") {
			if err := w.sectionAccess(op == "section"); err != nil {
				return err
			}
		}
		if !read {
			action := op
			switch op {
			case "new_task":
				action = "create"
			case "save_ai_config":
				action = "configure"
			case "add", "remove", "order":
				if w.pipeline != nil {
					return drError(403, "forbidden")
				}
				fallthrough
			case "section":
				action = "edit"
			case "rsi_finish":
				action = "rsi"
			case "publish_ai":
				action = q.completedJob.Suggestion.Kind
			case "patch":
				action = "rename"
			}
			if isReportTransition(op) && actor.Interactive && w.transitionRole(op) {
				if replay, found, e := w.replayAction(op, q); e != nil || found {
					result = replay
					return e
				}
			}
			if !slices.Contains(w.actions(), action) && !(op == "pipeline_convert" && w.canRequestConversion()) {
				if action == "edit" && w.caps.AssignedWriter && w.report.State != "drafting" {
					return drError(409, "draft_frozen")
				}
				if w.round.State == "claimed" && !w.claimer() && (op == "complete_review" || op == "return" || (op == "unclaim" && !w.caps.Admin)) {
					return drError(403, "forbidden")
				}
				if isReportTransition(op) && w.transitionRole(op) && actor.Interactive && !(op == "claim" && w.round.SubmittedBy == actor.ID && !w.space.Settings.AllowSelfReview) {
					if q.ExpectedStateVersion != w.report.StateVersion {
						return drConflict("state_conflict", w.report)
					}
					return drError(409, "invalid_transition")
				}
				return drError(403, "forbidden")
			}
		}
		if w.caps.BreakGlass && op != "word_export_complete" {
			audit := "admin_read"
			if op == "derived_read" {
				audit = "break_glass_read"
			}
			if err = w.event(audit, op, "", ""); err != nil {
				return err
			}
		}
		from := w.report.State
		if isReportTransition(op) {
			result, err = w.transition(op, q)
		} else {
			result, err = w.execute(op, q)
		}
		if err != nil {
			return err
		}
		if !read {
			if op == "pipeline_convert" {
				if _, replay := result.(json.RawMessage); replay {
					return nil
				}
			}
			subject := q.SectionID
			if q.ResourceID != "" {
				subject = q.ResourceID
			}
			switch v := result.(type) {
			case *DocReportRSIRun:
				subject = v.ID
			case *DocReportLearning:
				return w.recordLearningDecision(v, q)
			case *DocReportJob:
				subject = v.Suggestion.ID
			case *DocReportBinding:
				subject = v.ID
			case *docReportMaterial:
				subject = v.ID
			case *docReportComment:
				subject = v.ID
			}
			if op == "release" {
				subject = w.report.LatestReleaseID
			}
			if op == "roles" {
				subject = strconv.FormatInt(q.UserID, 10)
			}
			if op == "create" && q.SeedReleaseID != "" {
				return w.event("create_seeded", q.SeedReleaseID, from, w.report.State)
			}
			if op == "start_draft" {
				subject = w.report.SeededFromReleaseID
			}
			return w.event(op, subject, from, w.report.State)
		}
		return nil
	})
	return result, err
}

func (w *reportWorkspace) execute(op string, q DocReportRequest) (any, error) {
	switch op {
	case "live_events":
		return w.liveEvents(q)
	case "pipeline_decisions":
		return w.decisions()
	case "derived_read":
		return nil, nil
	case "pipeline_sign", "pipeline_decide", "pipeline_pause", "pipeline_resume", "pipeline_cancel", "pipeline_retry":
		return w.authorizeDecision(op, q)
	case "pipeline_retry_signoff":
		return w.manualSignoff(q)
	case "pipeline_context":
		return w.reviseContext(q)
	case "pipeline_start":
		if q.ReportPipelineRequest == nil {
			return nil, drError(400, "invalid_request")
		}
		return w.reserveReportStart(q)
	case "new_task":
		return w.newPipelineTask(q)
	case "pipeline_convert":
		return w.convertPipeline(q)
	case "pipeline":
		return w.pipelineView()
	case "context_snapshots":
		return w.snapshots(q.Ref)
	case "ai_readiness":
		return w.readiness(w.actor.ID)
	case "ai_config":
		return w.configView(), nil
	case "save_ai_config":
		return w.savePipelineConfig(q)
	case "rsi_access":
		if !w.caps.Admin || !w.actor.Interactive {
			return nil, drError(403, "forbidden")
		}
		if w.project.ArchivedAt != nil || w.report.State == "archived" {
			return nil, drError(409, "project_archived")
		}
		return w.rsiRelease(q.Ref)
	case "rsi", "rsi_finish", "rsi_runs", "learnings", "learning_decision":
		return w.rsi(op, q)
	case "publish_ai":
		return q.completedJob, w.publishAI(q.completedJob)
	case "ai_resources":
		if !slices.Contains(w.actions(), q.Mode) {
			return nil, drError(403, "forbidden")
		}
		if err := w.checkGuides(q.Mode, q.ActiveGuides); err != nil {
			return nil, err
		}
		if !q.UseKnowledge {
			return []DocReportBinding{}, nil
		}
		return w.bindings(true)
	case "write", "review", "suggestion", "suggestions", "decide":
		return w.ai(op, q)
	case "knowledge", "bind", "approve_binding", "revoke_binding":
		return w.knowledge(op, q)
	case "section_preview":
		var section DocReportSection
		if err := w.tx.Where("report_id=? AND section_id=?", w.report.ID, q.SectionID).Take(&section).Error; err != nil {
			return nil, err
		}
		return docreport.Preview(section.Body), nil
	case "upload_access":
		if w.project.ArchivedAt != nil {
			return nil, drError(409, "project_archived")
		}
		if !slices.Contains(w.actions(), "upload") {
			return nil, drError(403, "forbidden")
		}
		return nil, nil
	case "space":
		return w.spaceView()
	case "configure":
		if q.RowVersion != w.space.RowVersion {
			return nil, drConflict("space_conflict", w.space.RowVersion)
		}
		if q.Enabled == nil {
			return nil, drError(400, "enabled_required")
		}
		if w.space.RowVersion == 0 {
			w.space.ProjectID = w.project.ID
			w.space.CreatedBy = w.actor.ID
		}
		w.space.Enabled = *q.Enabled
		w.space.UpdatedBy = w.actor.ID
		w.space.RowVersion++
		if q.Settings != nil {
			if q.Settings.MaxMaterialBytes < 0 || q.Settings.MaxMaterialBytes > MaxReportUpload || q.Settings.AIDailyTokenLimit < 0 || q.Settings.MaxProjectMaterialBytes < 0 {
				return nil, drError(400, "invalid_quota")
			}
			pipeline := w.space.Settings.Pipeline
			w.space.Settings = *q.Settings
			w.space.Settings.Pipeline = pipeline
		}
		if err := w.tx.Save(&w.space).Error; err != nil {
			return nil, err
		}
		return w.spaceView()
	case "roles":
		if q.UserID <= 0 || q.Roles == nil || (!w.project.HasMember(q.UserID) && len(q.Roles) > 0) {
			return nil, drError(400, "invalid_member_roles")
		}
		for _, role := range q.Roles {
			if role != "writer" && role != "reviewer" && role != "signer" {
				return nil, drError(400, "invalid_role")
			}
		}
		if err := w.tx.Where("project_id = ? AND user_id = ?", w.project.ID, q.UserID).Delete(&docReportRole{}).Error; err != nil {
			return nil, err
		}
		for _, role := range slices.Compact(slices.Sorted(slices.Values(q.Roles))) {
			if err := w.tx.Create(&docReportRole{ProjectID: w.project.ID, UserID: q.UserID, Role: role, GrantedBy: w.actor.ID, GrantedAt: time.Now().UTC()}).Error; err != nil {
				return nil, err
			}
		}
		if err := w.loadProjectRoles(); err != nil {
			return nil, err
		}
		return w.spaceView()
	case "list", "queue":
		return w.list(op == "queue", q)
	case "create":
		return w.createReport(q, false)
	case "patch":
		return w.patch(q)
	case "section", "add", "remove", "order":
		return w.editSections(op, q)
	case "word_export_complete":
		// Internal completion rechecks the same read permission before delivery.
		return nil, w.event("export", q.Ref, "", "")
	case "history", "snapshot", "diff", "export", "events":
		return w.readHistory(op, q)
	case "comments", "comment", "comment_status":
		return w.comments(op, q)
	case "materials", "upload", "download", "delete_material":
		return w.materials(op, q)
	case "get":
		return w.detail()
	case "preview":
		return docreport.Preview(q.Markdown), nil
	}
	return nil, gorm.ErrRecordNotFound
}

func (w *reportWorkspace) spaceView() (any, error) {
	type member struct {
		UserID int64  `json:"userId" gorm:"column:id"`
		Name   string `json:"name"`
	}
	ids := []int64{w.project.OwnerID}
	for _, m := range w.project.Members {
		ids = append(ids, m.UserID)
	}
	members := []member{}
	if err := w.tx.Model(&userRow{}).Select("id, COALESCE(NULLIF(chinese_name,''),login_name) AS name").Where("id IN ?", ids).Order("id").Scan(&members).Error; err != nil {
		return nil, err
	}
	releases := []docReportRelease{}
	if w.space.Enabled {
		if err := w.tx.Where("project_id = ?", w.project.ID).Order("created_at DESC,id").Find(&releases).Error; err != nil {
			return nil, err
		}
	}
	return map[string]any{"actorId": w.actor.ID, "releases": releases, "projectId": w.project.ID, "name": w.project.Name, "enabled": w.space.Enabled, "settings": w.space.Settings, "rowVersion": w.space.RowVersion, "caps": w.caps, "allowedActions": w.actions(), "members": members, "roles": w.roles}, nil
}

func (w *reportWorkspace) list(queue bool, q DocReportRequest) ([]DocReport, error) {
	rows := []DocReport{}
	db := w.tx.Where("project_id = ?", w.project.ID)
	if q.State != "" {
		db = db.Where("state = ?", q.State)
	}
	if q.Query != "" {
		db = db.Where("title LIKE ?", "%"+q.Query+"%")
	}
	if queue {
		writer := w.tx.Model(&docReportParticipant{}).Select("report_id").Where("user_id = ? AND role = ?", w.actor.ID, "writer")
		reviewer := w.tx.Model(&docReportParticipant{}).Select("report_id").Where("user_id = ? AND role = ?", w.actor.ID, "reviewer")
		reviews := w.tx.Model(&docReportReview{}).Select("report_id").Where("(state = 'open' OR (state = 'claimed' AND reviewer_id = ?))", w.actor.ID)
		if !w.space.Settings.AllowSelfReview {
			reviews = reviews.Where("submitted_by <> ?", w.actor.ID)
		}
		pending := w.tx.Model(&DocReportSuggestion{}).Select("report_id").Where("requested_by=? AND (status='pending' OR (status IN ? AND expires_at>?))", w.actor.ID, []string{"running", "queued"}, time.Now().UTC())
		db = db.Where("((? AND state IN ('drafting','reviewed','returned') AND id IN (?)) OR (? AND state = 'in_review' AND id IN (?) AND id IN (?)) OR (state<>'archived' AND id IN (?) AND ((? AND id IN (?)) OR (? AND id IN (?)))))", w.caps.Writer, writer, w.caps.Reviewer, reviewer, reviews, pending, w.caps.Writer, writer, w.caps.Reviewer, reviewer)
	}
	if err := db.Order("updated_at DESC, id").Find(&rows).Error; err != nil {
		return nil, err
	}
	return rows, w.projectPipelines(rows)
}
func (w *reportWorkspace) sections() ([]DocReportSection, error) {
	rows := []DocReportSection{}
	err := w.tx.Where("report_id = ?", w.report.ID).Order("position, section_id").Find(&rows).Error
	return rows, err
}
func (w *reportWorkspace) detail() (any, error) {
	sections, err := w.sections()
	if err != nil {
		return nil, err
	}
	data := map[string]any{"actorId": w.actor.ID, "report": w.report, "caps": w.caps, "allowedActions": w.actions(), "sections": sections, "participants": w.participants}
	if w.report.LatestRevisionID != "" {
		var rev docReportRevision
		var round docReportReview
		var blob docReportBlob
		if err = w.tx.Where("id = ? AND report_id = ?", w.report.LatestRevisionID, w.report.ID).Take(&rev).Error; err != nil {
			return nil, err
		}
		if err = w.tx.Where("hash = ?", rev.ContentHash).Take(&blob).Error; err != nil {
			return nil, err
		}
		if digest(blob.Content) != rev.ContentHash {
			return nil, drError(500, "integrity_error")
		}
		// An intervention revision is independent of manual review rounds.
		pipelineEdit := w.pipeline != nil && rev.Kind == "edit" && rev.ReviewID == ""
		if rev.Kind != "ai_draft" && !pipelineEdit {
			if err = w.tx.Where("id = ? AND report_id = ?", rev.ReviewID, w.report.ID).Take(&round).Error; err != nil {
				return nil, err
			}
			data["openRound"] = round
		}
		data["latestRevision"] = rev
	}
	var releases []docReportRelease
	if err = w.tx.Where("report_id = ?", w.report.ID).Order("major DESC,minor DESC").Find(&releases).Error; err != nil {
		return nil, err
	}
	data["releases"] = releases
	if len(releases) > 0 {
		data["latestRelease"] = releases[0]
	}
	var open int64
	if err = w.tx.Model(&docReportComment{}).Where("report_id=? AND status=?", w.report.ID, "open").Count(&open).Error; err != nil {
		return nil, err
	}
	data["openComments"] = open
	return data, nil
}
func validTitle(s *string) bool {
	return s != nil && strings.TrimSpace(*s) != "" && utf8.RuneCountInString(*s) <= 300
}
func (w *reportWorkspace) replaceAssignments(role string, ids []int64) error {
	if len(ids) == 0 {
		return drError(400, "participants_required")
	}
	if err := w.tx.Where("report_id = ? AND role = ?", w.report.ID, role).Delete(&docReportParticipant{}).Error; err != nil {
		return err
	}
	for _, id := range slices.Compact(slices.Sorted(slices.Values(ids))) {
		if !w.granted(id, role) {
			return drError(400, "invalid_participant")
		}
		if err := w.tx.Create(&docReportParticipant{ReportID: w.report.ID, UserID: id, Role: role, AddedBy: w.actor.ID, AddedAt: time.Now().UTC()}).Error; err != nil {
			return err
		}
	}
	return nil
}
func (w *reportWorkspace) createReport(q DocReportRequest, pipeline bool) (any, error) {
	if !validTitle(q.Title) || (q.Template != "" && q.Template != "standard" && q.Template != "blank") {
		return nil, drError(400, "invalid_report")
	}
	w.report = DocReport{ID: drID("doc"), ProjectID: w.project.ID, Title: strings.TrimSpace(*q.Title), State: "drafting", StateVersion: 1, StructureVersion: 1, CreatedBy: w.actor.ID}
	if err := w.tx.Create(&w.report).Error; err != nil {
		return nil, err
	}
	if q.Writers == nil && w.caps.Writer {
		q.Writers = []int64{w.actor.ID}
	}
	if err := w.replaceAssignments("writer", q.Writers); err != nil {
		return nil, err
	}
	if !pipeline || len(q.Reviewers) > 0 {
		if err := w.replaceAssignments("reviewer", q.Reviewers); err != nil {
			return nil, err
		}
	}
	headings := []string{"正文"}
	if q.Template != "blank" {
		headings = []string{"摘要", "分析", "结论与建议"}
	}
	if q.SeedReleaseID != "" {
		if err := w.seed(q.SeedReleaseID); err != nil {
			return nil, err
		}
		if err := w.tx.Save(&w.report).Error; err != nil {
			return nil, err
		}
		headings = nil
	}
	for i, h := range headings {
		if err := w.tx.Create(&DocReportSection{ReportID: w.report.ID, SectionID: drID("sec"), Position: i, Heading: h, Version: 1, LastEditSource: "human", UpdatedBy: w.actor.ID}).Error; err != nil {
			return nil, err
		}
	}
	if err := w.loadParticipants(); err != nil {
		return nil, err
	}
	return w.detail()
}
func (w *reportWorkspace) patch(q DocReportRequest) (any, error) {
	if q.Writers == nil && q.Reviewers == nil && q.Title == nil {
		return nil, drError(400, "empty_patch")
	}
	if q.ExpectedStateVersion != w.report.StateVersion {
		return nil, drConflict("state_conflict", w.report)
	}
	if q.Writers != nil || q.Reviewers != nil {
		if !slices.Contains(w.actions(), "assign") {
			return nil, drError(403, "forbidden")
		}
		if q.Writers != nil {
			if err := w.replaceAssignments("writer", q.Writers); err != nil {
				return nil, err
			}
		}
		if q.Reviewers != nil {
			if w.round.State == "claimed" && !slices.Contains(q.Reviewers, w.round.ReviewerID) {
				return nil, drError(409, "unclaim_required")
			}
			if w.report.State == "in_review" && !w.space.Settings.AllowSelfReview && !slices.ContainsFunc(q.Reviewers, func(id int64) bool { return id != w.round.SubmittedBy && w.granted(id, "reviewer") }) {
				return nil, drError(409, "eligible_reviewer_required")
			}
			if err := w.replaceAssignments("reviewer", q.Reviewers); err != nil {
				return nil, err
			}
		}
	}
	if q.Title != nil {
		if !validTitle(q.Title) {
			return nil, drError(400, "invalid_title")
		}
		w.report.Title = strings.TrimSpace(*q.Title)
	}
	w.report.StateVersion++
	if err := w.tx.Save(&w.report).Error; err != nil {
		return nil, err
	}
	if err := w.loadParticipants(); err != nil {
		return nil, err
	}
	return w.detail()
}
