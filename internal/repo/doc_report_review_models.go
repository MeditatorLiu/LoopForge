package repo

import "time"

type docReportRelease struct {
	ReleasedByName        string    `gorm:"-" json:"releasedByName,omitempty"`
	PipelineRunID         string    `gorm:"size:64" json:"pipelineRunId,omitempty"`
	SignoffNote           string    `gorm:"type:text" json:"signoffNote,omitempty"`
	ID                    string    `gorm:"size:64;primaryKey" json:"id"`
	ReportID              string    `gorm:"size:64;uniqueIndex:uk_doc_report_releases_ver;uniqueIndex:uk_doc_report_releases_label" json:"reportId"`
	ProjectID             string    `gorm:"size:64;index:idx_doc_report_releases_project" json:"projectId"`
	Title                 string    `gorm:"size:300" json:"title"`
	Writers               string    `gorm:"type:text" json:"writers"`
	Reviewers             string    `gorm:"type:text" json:"reviewers"`
	Major                 int       `gorm:"uniqueIndex:uk_doc_report_releases_ver" json:"major"`
	Minor                 int       `gorm:"uniqueIndex:uk_doc_report_releases_ver" json:"minor"`
	Label                 string    `gorm:"size:32;uniqueIndex:uk_doc_report_releases_label" json:"label"`
	Bump                  string    `gorm:"size:16" json:"bump"`
	SourceRevisionID      string    `gorm:"size:64" json:"sourceRevisionId"`
	ContentHash           string    `gorm:"type:char(64)" json:"contentHash"`
	ReleasedBy            int64     `json:"releasedBy"`
	ReleasedOverReturn    bool      `json:"releasedOverReturn"`
	OpenCommentsAtRelease int64     `json:"openCommentsAtRelease"`
	Note                  string    `gorm:"type:text" json:"note"`
	CreatedAt             time.Time `gorm:"index:idx_doc_report_releases_project" json:"createdAt"`
}

func (docReportRelease) TableName() string { return "doc_report_releases" }

type docReportComment struct {
	Source     string     `gorm:"size:24;not null;default:human" json:"source"`
	ID         string     `gorm:"size:64;primaryKey" json:"id"`
	ReportID   string     `gorm:"size:64;index:idx_doc_report_comments_report_status" json:"reportId"`
	ProjectID  string     `gorm:"size:64" json:"projectId"`
	ReviewID   string     `gorm:"size:64;not null;default:''" json:"reviewId"`
	RevisionID string     `gorm:"size:64;not null;default:''" json:"revisionId"`
	ParentID   string     `gorm:"size:64;not null;default:''" json:"parentId"`
	SectionID  string     `gorm:"size:64;not null;default:''" json:"sectionId"`
	Quote      string     `gorm:"size:1000" json:"quote"`
	Body       string     `gorm:"type:text" json:"body"`
	AuthorID   int64      `json:"authorId"`
	Status     string     `gorm:"size:16;index:idx_doc_report_comments_report_status" json:"status"`
	RowVersion int        `json:"rowVersion"`
	ResolvedBy int64      `json:"resolvedBy"`
	ResolvedAt *time.Time `json:"resolvedAt,omitempty"`
	CreatedAt  time.Time  `json:"createdAt"`
}

func (docReportComment) TableName() string { return "doc_report_comments" }

type docReportMaterial struct {
	Purpose     string     `gorm:"size:24" json:"purpose,omitempty"`
	ID          string     `gorm:"size:64;primaryKey" json:"id"`
	ProjectID   string     `gorm:"size:64;index:idx_doc_report_materials_scope" json:"projectId"`
	ReportID    string     `gorm:"size:64;not null;default:'';index:idx_doc_report_materials_scope" json:"reportId"`
	Name        string     `gorm:"size:255" json:"name"`
	Mime        string     `gorm:"size:128" json:"mime"`
	Size        int64      `json:"size"`
	SHA256      string     `gorm:"column:sha256;type:char(64)" json:"sha256"`
	Content     []byte     `gorm:"type:mediumblob" json:"-"`
	TextContent string     `gorm:"type:mediumtext" json:"-"`
	TextStatus  string     `gorm:"size:24" json:"textStatus"`
	UploadedBy  int64      `json:"uploadedBy"`
	CreatedAt   time.Time  `json:"createdAt"`
	DeletedAt   *time.Time `json:"deletedAt,omitempty"`
	DeletedBy   int64      `json:"deletedBy,omitempty"`
	PurgedAt    *time.Time `json:"purgedAt,omitempty"`
}

func (docReportMaterial) TableName() string { return "doc_report_materials" }
