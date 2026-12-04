package domain

type ReportGates struct {
	Outline     bool `json:"outline"`
	HumanReview bool `json:"humanReview"`
}

type ReportContextLimits struct {
	MaxBytes int `json:"maxBytes"`
	MaxItems int `json:"maxItems"`
}

type ReportPipelineConfig struct {
	RowVersion       int                 `json:"rowVersion"`
	WriterExecutor   ReportExecutorPin   `json:"writerExecutor"`
	ReviewerExecutor ReportExecutorPin   `json:"reviewerExecutor"`
	Gates            ReportGates         `json:"gates"`
	RequireMaterials bool                `json:"requireMaterials"`
	ContextLimits    ReportContextLimits `json:"contextLimits"`
}
