package repo

import (
	"time"

	"agentflow/internal/docreport"
	"agentflow/internal/domain"
)

type DocReportAIFields struct {
	Mode           string         `json:"mode,omitempty"`
	Instruction    string         `json:"instruction,omitempty"`
	Focus          string         `json:"focus,omitempty"`
	Model          string         `json:"model,omitempty"`
	RunnerID       string         `json:"runnerId,omitempty"`
	MaterialIDs    []string       `json:"materialIds,omitempty"`
	UseKnowledge   bool           `json:"useKnowledge,omitempty"`
	Decision       string         `json:"decision,omitempty"`
	FinalText      *string        `json:"finalText,omitempty"`
	Placement      string         `json:"placement,omitempty"`
	CommentIndexes []int          `json:"commentIndexes,omitempty"`
	CommentEdits   map[int]string `json:"commentEdits,omitempty"`
	Reason         string         `json:"reason,omitempty"`
	ConnectorID    string         `json:"connectorId,omitempty"`
	Sources        []string       `json:"sources,omitempty"`
	Sharing        string         `json:"sharing,omitempty"`
}
type DocReportBinding struct {
	RowVersion  int        `gorm:"not null" json:"rowVersion"`
	ID          string     `gorm:"size:64;primaryKey" json:"id"`
	ProjectID   string     `gorm:"size:64;uniqueIndex:uk_dr_binding" json:"projectId"`
	ReportID    string     `gorm:"size:64;not null;default:'';uniqueIndex:uk_dr_binding" json:"reportId"`
	ConnectorID string     `gorm:"size:64;uniqueIndex:uk_dr_binding" json:"connectorId"`
	OwnerUserID int64      `gorm:"uniqueIndex:uk_dr_binding" json:"ownerUserId"`
	Mode        string     `gorm:"size:16" json:"mode"`
	Sources     []string   `gorm:"serializer:json;type:text" json:"sources"`
	Sharing     string     `gorm:"size:16" json:"sharing"`
	Status      string     `gorm:"size:24" json:"status"`
	ApprovedBy  int64      `json:"approvedBy"`
	ApprovedAt  *time.Time `json:"approvedAt,omitempty"`
	CreatedAt   time.Time  `json:"createdAt"`
}

func (DocReportBinding) TableName() string { return "doc_report_knowledge_bindings" }
func (b DocReportBinding) Ref() domain.KnowledgeRef {
	return domain.KnowledgeRef{ConnectorID: b.ConnectorID, Mode: b.Mode, Sources: b.Sources}
}

type DocReportSuggestion struct {
	LearningIDs              []string                         `gorm:"serializer:json;type:text" json:"learningIds,omitempty"`
	CitationWritebackPending bool                             `json:"-"`
	ID                       string                           `gorm:"size:64;primaryKey" json:"id"`
	ReportID                 string                           `gorm:"size:64;index:idx_dr_suggestion_report" json:"reportId"`
	ProjectID                string                           `gorm:"size:64;index:idx_dr_suggestion_project" json:"projectId"`
	Kind                     string                           `gorm:"size:16" json:"kind"`
	Mode                     string                           `gorm:"size:16" json:"mode"`
	SectionID                string                           `gorm:"size:64" json:"sectionId"`
	BaseSectionVersion       int                              `json:"baseSectionVersion"`
	RevisionRef              string                           `gorm:"size:64" json:"revisionRef"`
	RequestedBy              int64                            `json:"requestedBy"`
	Instruction              string                           `gorm:"type:text" json:"instruction"`
	Model                    string                           `gorm:"size:128" json:"model"`
	Status                   string                           `gorm:"size:24" json:"status"`
	PromptHash               string                           `gorm:"size:64" json:"promptHash,omitempty"`
	Output                   docreport.AIOutput               `gorm:"serializer:json;type:mediumtext" json:"output"`
	Evidence                 []docreport.Source               `gorm:"serializer:json;type:mediumtext" json:"sources,omitempty"`
	Reads                    map[int64][]domain.KnowledgeRead `gorm:"serializer:json;type:mediumtext" json:"-"`
	MaterialIDs              []string                         `gorm:"serializer:json;type:text" json:"materialIds,omitempty"`
	FinalText                string                           `gorm:"type:mediumtext" json:"finalText,omitempty"`
	EditRatio                float64                          `json:"editRatio"`
	DismissReason            string                           `gorm:"type:text" json:"dismissReason,omitempty"`
	TokensIn                 int64                            `json:"tokensIn"`
	TokensOut                int64                            `json:"tokensOut"`
	Error                    string                           `gorm:"size:128" json:"error,omitempty"`
	ExpiresAt                time.Time                        `json:"expiresAt"`
	CreatedAt                time.Time                        `gorm:"index:idx_dr_suggestion_report;index:idx_dr_suggestion_project" json:"createdAt"`
	DecidedAt                *time.Time                       `json:"decidedAt,omitempty"`
}

func (DocReportSuggestion) TableName() string { return "doc_report_suggestions" }

type docReportCitation struct {
	ReportID  string           `gorm:"size:64;primaryKey"`
	SectionID string           `gorm:"size:64;primaryKey"`
	Marker    string           `gorm:"size:100;primaryKey"`
	Source    docreport.Source `gorm:"type:text;serializer:json"`
	AddedBy   int64
	CreatedAt time.Time
}

func (docReportCitation) TableName() string { return "doc_report_citations" }

type DocReportJob struct {
	Suggestion DocReportSuggestion
	Input      docreport.AIContext
	Bindings   []DocReportBinding
}
