package domain

// DocReportSettings controls who may review a submission inside one project.
type DocReportSettings struct {
	Pipeline                *ReportPipelineConfig `json:"pipeline,omitempty"`
	AIEnabled               *bool                 `json:"aiEnabled,omitempty"`
	AllowSharedKnowledge    bool                  `json:"allowSharedKnowledge,omitempty"`
	AIDailyTokenLimit       int64                 `json:"aiDailyTokenLimit,omitempty"`
	ReleaseRequiresReviewed bool                  `json:"releaseRequiresReviewed,omitempty"`
	MaxMaterialBytes        int64                 `json:"maxMaterialBytes,omitempty"`
	MaxProjectMaterialBytes int64                 `json:"maxProjectMaterialBytes,omitempty"`
	AllowSelfReview         bool                  `json:"allowSelfReview"`
}

type DocReportCaps struct {
	Member           bool `json:"member"`
	Admin            bool `json:"admin"`
	Writer           bool `json:"writerRole"`
	Reviewer         bool `json:"reviewerRole"`
	Signer           bool `json:"signerRole"`
	AssignedSigner   bool `json:"assignedSigner"`
	AssignedWriter   bool `json:"assignedWriter"`
	AssignedReviewer bool `json:"assignedReviewer"`
	Interactive      bool `json:"interactive"`
	BreakGlass       bool `json:"breakGlassRead"`
}

type DocReportSectionContent struct {
	ID      string `json:"id"`
	Heading string `json:"heading"`
	Body    string `json:"body"`
}
