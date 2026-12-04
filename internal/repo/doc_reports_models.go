package repo

import (
	"time"

	"agentflow/internal/domain"
)

type docReportSpace struct {
	ProjectID  string `gorm:"size:64;primaryKey"`
	Enabled    bool
	Settings   domain.DocReportSettings `gorm:"column:settings_json;serializer:json;type:text"`
	RowVersion int
	CreatedBy  int64
	CreatedAt  time.Time
	UpdatedBy  int64
	UpdatedAt  time.Time
}

func (docReportSpace) TableName() string { return "doc_report_spaces" }

type docReportRole struct {
	ProjectID string    `gorm:"size:64;primaryKey;index:idx_doc_report_roles_project" json:"projectId"`
	UserID    int64     `gorm:"primaryKey;autoIncrement:false" json:"userId"`
	Role      string    `gorm:"size:16;primaryKey" json:"role"`
	GrantedBy int64     `json:"grantedBy"`
	GrantedAt time.Time `json:"grantedAt"`
	Stale     bool      `gorm:"-" json:"stale"`
}

func (docReportRole) TableName() string { return "doc_report_roles" }

type DocReport struct {
	Pipeline            map[string]any `gorm:"-" json:"pipeline,omitempty"`
	ReleaseMajor        int            `gorm:"not null;default:0" json:"releaseMajor"`
	ReleaseMinor        int            `gorm:"not null;default:0" json:"releaseMinor"`
	LatestReleaseID     string         `gorm:"size:64;not null;default:''" json:"latestReleaseId"`
	SeededFromReleaseID string         `gorm:"size:64;not null;default:''" json:"seededFromReleaseId"`
	ArchivedFromState   string         `gorm:"size:24;not null;default:''" json:"archivedFromState"`
	ID                  string         `gorm:"size:64;primaryKey" json:"id"`
	ProjectID           string         `gorm:"size:64;index:idx_doc_reports_project_state;index:idx_doc_reports_project_updated" json:"projectId"`
	Title               string         `gorm:"size:300" json:"title"`
	State               string         `gorm:"size:24;index:idx_doc_reports_project_state" json:"state"`
	StateVersion        int            `json:"stateVersion"`
	StructureVersion    int            `json:"structureVersion"`
	LastRevisionSeq     int            `json:"lastRevisionSeq"`
	LatestRevisionID    string         `gorm:"size:64;not null;default:''" json:"latestRevisionId"`
	CreatedBy           int64          `json:"createdBy"`
	CreatedAt           time.Time      `json:"createdAt"`
	UpdatedAt           time.Time      `gorm:"index:idx_doc_reports_project_updated" json:"updatedAt"`
}

func (DocReport) TableName() string { return "doc_reports" }

type docReportParticipant struct {
	ReportID string    `gorm:"size:64;primaryKey" json:"reportId"`
	UserID   int64     `gorm:"primaryKey;autoIncrement:false;index:idx_doc_report_participants_user" json:"userId"`
	Role     string    `gorm:"size:16;primaryKey;index:idx_doc_report_participants_user" json:"role"`
	AddedBy  int64     `json:"addedBy"`
	AddedAt  time.Time `json:"addedAt"`
}

func (docReportParticipant) TableName() string { return "doc_report_participants" }

type DocReportSection struct {
	ReportID       string    `gorm:"size:64;primaryKey;index:idx_doc_report_sections_pos" json:"reportId"`
	SectionID      string    `gorm:"size:64;primaryKey" json:"sectionId"`
	Position       int       `gorm:"index:idx_doc_report_sections_pos" json:"position"`
	Heading        string    `gorm:"size:300" json:"heading"`
	Body           string    `gorm:"type:mediumtext" json:"body"`
	Version        int       `json:"version"`
	LastEditSource string    `gorm:"size:24" json:"lastEditSource"`
	UpdatedBy      int64     `json:"updatedBy"`
	UpdatedAt      time.Time `json:"updatedAt"`
}

func (DocReportSection) TableName() string { return "doc_report_sections" }

type docReportEvent struct {
	ID          int64     `gorm:"primaryKey;index:idx_doc_report_events_project,priority:2;index:idx_doc_report_events_report,priority:2" json:"id"`
	ProjectID   string    `gorm:"size:64;index:idx_doc_report_events_project,priority:1" json:"projectId"`
	ReportID    string    `gorm:"size:64;not null;default:'';index:idx_doc_report_events_report,priority:1" json:"reportId"`
	ActorID     int64     `json:"actorId"`
	Action      string    `gorm:"size:48" json:"action"`
	FromState   string    `gorm:"size:24" json:"fromState"`
	ToState     string    `gorm:"size:24" json:"toState"`
	SubjectID   string    `gorm:"size:64;not null;default:''" json:"subjectId"`
	PayloadJSON string    `gorm:"type:mediumtext" json:"payloadJson"`
	CreatedAt   time.Time `json:"createdAt"`
}

func (docReportEvent) TableName() string { return "doc_report_events" }

type docReportBlob struct {
	Hash      string `gorm:"type:char(64);primaryKey"`
	Content   string `gorm:"type:longtext"`
	Size      int
	CreatedAt time.Time
}

func (docReportBlob) TableName() string { return "doc_report_blobs" }

type docReportRevision struct {
	AuthorName       string         `gorm:"-" json:"authorName,omitempty"`
	Provenance       map[string]any `gorm:"column:provenance_json;serializer:json;type:text" json:"provenance,omitempty"`
	Title            string         `gorm:"size:300;not null;default:''" json:"title"`
	ID               string         `gorm:"size:64;primaryKey" json:"id"`
	ReportID         string         `gorm:"size:64;uniqueIndex:uk_doc_report_revisions_seq;index:idx_doc_report_revisions_report_created" json:"reportId"`
	ProjectID        string         `gorm:"size:64" json:"projectId"`
	Seq              int            `gorm:"uniqueIndex:uk_doc_report_revisions_seq" json:"seq"`
	Label            string         `gorm:"size:32" json:"label"`
	Kind             string         `gorm:"size:24" json:"kind"`
	ContentHash      string         `gorm:"type:char(64)" json:"contentHash"`
	ParentRevisionID string         `gorm:"size:64;not null;default:''" json:"parentRevisionId"`
	ReviewID         string         `gorm:"size:64;not null;default:''" json:"reviewId"`
	AuthorID         int64          `json:"authorId"`
	Note             string         `gorm:"type:text" json:"note"`
	CreatedAt        time.Time      `gorm:"index:idx_doc_report_revisions_report_created" json:"createdAt"`
}

func (docReportRevision) TableName() string { return "doc_report_revisions" }

type docReportReview struct {
	EditRevisionID string     `gorm:"size:64;not null;default:''" json:"editRevisionId"`
	Summary        string     `gorm:"type:text" json:"summary"`
	ClaimedAt      *time.Time `json:"claimedAt,omitempty"`
	DecidedAt      *time.Time `json:"decidedAt,omitempty"`
	ID             string     `gorm:"size:64;primaryKey" json:"id"`
	ReportID       string     `gorm:"size:64;uniqueIndex:uk_doc_report_reviews_round;index:idx_doc_report_reviews_state" json:"reportId"`
	Round          int        `gorm:"uniqueIndex:uk_doc_report_reviews_round" json:"round"`
	RevisionID     string     `gorm:"size:64" json:"revisionId"`
	State          string     `gorm:"size:24;index:idx_doc_report_reviews_state" json:"state"`
	SubmittedBy    int64      `json:"submittedBy"`
	ReviewerID     int64      `json:"reviewerId"`
	OpenedAt       time.Time  `json:"openedAt"`
}

func (docReportReview) TableName() string { return "doc_report_reviews" }

type docReportReceipt struct {
	ActorID      int64  `gorm:"primaryKey;autoIncrement:false"`
	IdemKey      string `gorm:"size:80;primaryKey"`
	ScopeKey     string `gorm:"size:128"`
	RequestHash  string `gorm:"type:char(64)"`
	StatusCode   int
	ResponseJSON string `gorm:"type:mediumtext"`
	CreatedAt    time.Time
}

func (docReportReceipt) TableName() string { return "doc_report_idempotency" }

func docReportModels() []any {
	return []any{reportPipeline{}, reportContextSnapshot{}, docReportSpace{}, docReportRole{}, DocReport{}, docReportParticipant{}, DocReportSection{}, docReportEvent{}, docReportBlob{}, docReportRevision{}, docReportReview{}, docReportReceipt{}, docReportRelease{}, docReportComment{}, docReportMaterial{}, DocReportBinding{}, DocReportSuggestion{}, docReportCitation{}, DocReportRSIRun{}, DocReportLearning{}}
}
func isDocReportModel(model any) bool {
	switch model.(type) {
	case reportPipeline, reportContextSnapshot, docReportSpace, docReportRole, DocReport, docReportParticipant, DocReportSection, docReportEvent, docReportBlob, docReportRevision, docReportReview, docReportReceipt, docReportRelease, docReportComment, docReportMaterial, DocReportBinding, DocReportSuggestion, docReportCitation, DocReportRSIRun, DocReportLearning:
		return true
	}
	return false
}
