package repo

import (
	"agentflow/internal/docreport"
	"time"
)

type DocReportRSIRun struct {
	ID           string                    `gorm:"size:64;primaryKey" json:"id"`
	ProjectID    string                    `gorm:"size:64;index:idx_dr_rsi_project" json:"projectId"`
	ReportID     string                    `gorm:"size:64;uniqueIndex:uk_dr_rsi_attempt" json:"reportId"`
	ReleaseID    string                    `gorm:"size:64;uniqueIndex:uk_dr_rsi_attempt" json:"releaseId"`
	ReleaseLabel string                    `gorm:"size:32" json:"releaseLabel"`
	Attempt      int                       `gorm:"uniqueIndex:uk_dr_rsi_attempt" json:"attempt"`
	Status       string                    `gorm:"size:24" json:"status"`
	TriggeredBy  int64                     `json:"triggeredBy"`
	Model        string                    `gorm:"size:128" json:"model"`
	Evidence     []docreport.CycleEvidence `gorm:"serializer:json;type:mediumtext" json:"evidence,omitempty"`
	TokensIn     int64                     `json:"tokensIn"`
	TokensOut    int64                     `json:"tokensOut"`
	Error        string                    `gorm:"size:64" json:"error,omitempty"`
	ExpiresAt    time.Time                 `json:"expiresAt"`
	CreatedAt    time.Time                 `gorm:"index:idx_dr_rsi_project" json:"createdAt"`
	FinishedAt   *time.Time                `json:"finishedAt,omitempty"`
}

func (DocReportRSIRun) TableName() string { return "doc_report_rsi_runs" }

type DocReportLearning struct {
	ID             string     `gorm:"size:64;primaryKey" json:"id"`
	ProjectID      string     `gorm:"size:64;index:idx_dr_learning_project" json:"projectId,omitempty"`
	ReportID       string     `gorm:"size:64" json:"originReportId,omitempty"`
	OriginRunID    string     `gorm:"size:64" json:"originRunId,omitempty"`
	Kind           string     `gorm:"size:24" json:"kind"`
	Title          string     `gorm:"size:300" json:"title"`
	Description    string     `gorm:"type:text" json:"description,omitempty"`
	Body           string     `gorm:"type:mediumtext" json:"body"`
	Rationale      string     `gorm:"type:text" json:"rationale,omitempty"`
	EvidenceRefs   []string   `gorm:"serializer:json;type:text" json:"evidenceRefs,omitempty"`
	RetireHint     string     `gorm:"type:text" json:"retireHint,omitempty"`
	Status         string     `gorm:"size:24;index:idx_dr_learning_project;index:idx_dr_learning_platform" json:"status"`
	Scope          string     `gorm:"size:24;index:idx_dr_learning_project;index:idx_dr_learning_platform" json:"scope"`
	ScopeReportID  string     `gorm:"size:64" json:"scopeReportId,omitempty"`
	Audience       string     `gorm:"size:24" json:"audience"`
	Version        int        `json:"version"`
	SupersedesID   string     `gorm:"size:64" json:"supersedesId,omitempty"`
	CatalogSkillID string     `gorm:"size:64" json:"catalogSkillId,omitempty"`
	ReviewedBy     int64      `json:"reviewedBy,omitempty"`
	ReviewedAt     *time.Time `json:"reviewedAt,omitempty"`
	ReviewNote     string     `gorm:"type:text" json:"reviewNote,omitempty"`
	RowVersion     int        `json:"rowVersion"`
	CreatedAt      time.Time  `json:"createdAt"`
}

func (DocReportLearning) TableName() string { return "doc_report_learnings" }

type DocReportRSIFields struct {
	Scope                     string  `json:"scope,omitempty"`
	ScopeReportID             string  `json:"scopeReportId,omitempty"`
	Audience                  string  `json:"audience,omitempty"`
	Description               *string `json:"description,omitempty"`
	ConfirmNoConfidentialData bool    `json:"confirmNoConfidentialData,omitempty"`
	IncludePlatform           bool    `json:"-"`
	Kind                      string  `json:"-"`
}
