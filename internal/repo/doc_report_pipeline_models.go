package repo

import (
	"agentflow/internal/domain"
	"encoding/json"
	"time"
)

type reportBrief struct {
	Goal     string `json:"goal"`
	Scope    string `json:"scope"`
	Audience string `json:"audience"`
	Deadline string `json:"deadline"`
}

type reportPipeline struct {
	SignEventID       int64
	LastArtifactID    string `gorm:"size:64"`
	LastArtifactSHA   string `gorm:"type:char(64)"`
	ReportID          string `gorm:"size:64;primaryKey"`
	ProjectID         string `gorm:"size:64;not null;index:idx_report_pipeline_project"`
	IssueID           string `gorm:"size:64;not null;uniqueIndex:uk_report_pipeline_issue"`
	IssueNumber       int
	RunID             string `gorm:"size:64;not null;default:'';index:idx_report_pipeline_run"`
	InitiatorID       int64
	ResponsibleID     int64
	Status            string `gorm:"size:32;not null"`
	RowVersion        int
	ContextSnapshotID string                    `gorm:"size:64;not null"`
	Brief             reportBrief               `gorm:"column:brief_json;serializer:json;type:text"`
	Definition        domain.WorkflowDefinition `gorm:"column:definition_json;serializer:json;type:mediumtext"`
	DefinitionSHA256  string                    `gorm:"column:definition_sha256;type:char(64)"`
	Origin            json.RawMessage           `gorm:"type:text"`
	CreatedAt         time.Time
	UpdatedAt         time.Time
}

func (p reportPipeline) hasDispatchedRun() bool {
	return p.RunID != "" && p.Status != "ready" && p.Status != "dispatching" && p.Status != "dispatch_failed"
}

func (reportPipeline) TableName() string { return "doc_report_pipelines" }

type reportSnapshotItem struct {
	Kind          string         `json:"kind"`
	ID            string         `json:"id"`
	Title         string         `json:"title"`
	Path          string         `json:"path"`
	SHA256        string         `json:"sha256"`
	Bytes         int            `json:"bytes"`
	Authorization map[string]any `json:"authorization,omitempty"`
}
type reportContextSnapshot struct {
	ID        string               `gorm:"size:64;primaryKey" json:"id"`
	ReportID  string               `gorm:"size:64;not null;uniqueIndex:uk_report_context_seq" json:"reportId"`
	ProjectID string               `gorm:"size:64;not null" json:"projectId"`
	Seq       int                  `gorm:"not null;uniqueIndex:uk_report_context_seq" json:"seq"`
	Items     []reportSnapshotItem `gorm:"column:manifest_json;serializer:json;type:mediumtext" json:"items"`
	SHA256    string               `gorm:"column:sha256;type:char(64);not null" json:"sha256"`
	Bytes     int                  `json:"bytes"`
	CreatedBy int64                `json:"-"`
	Reason    string               `gorm:"type:text" json:"reason"`
	CreatedAt time.Time            `json:"createdAt"`
}

func (reportContextSnapshot) TableName() string { return "doc_report_context_snapshots" }
