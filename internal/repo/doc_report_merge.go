package repo

import (
	"agentflow/internal/domain"
	"encoding/json"
	"slices"
	"strings"
)

type draftBaseline struct {
	BaseRevisionID       string             `json:"baseRevisionId"`
	BaseStructureVersion int                `json:"baseStructureVersion"`
	Sections             []DocReportSection `json:"sections"`
}

// A section edit advances its own version even when the outline and last
// revision remain unchanged. Compare the actual input of this native attempt.
func (w *reportWorkspace) matchesDraftHandoff(run domain.Run, current []DocReportSection) (bool, error) {
	var row runArtifactRow
	err := w.tx.Where("run_id=? AND node_id=? AND (path=? OR path LIKE ?)", run.ID, "report-context", "base/draft.json", "handoff/draft-after-%").Order("created_at DESC, attempt DESC, path DESC").Take(&row).Error
	if err != nil {
		return false, err
	}
	raw, err := w.artifactText(row)
	if err != nil {
		return false, err
	}
	var base draftBaseline
	if err = json.Unmarshal([]byte(raw), &base); err != nil {
		return false, err
	}
	return base.BaseRevisionID == w.report.LatestRevisionID && base.BaseStructureVersion == w.report.StructureVersion && slices.EqualFunc(base.Sections, current, func(a, b DocReportSection) bool {
		return a.SectionID == b.SectionID && a.Version == b.Version && a.Body == b.Body && a.Heading == b.Heading
	}), nil
}

func (w *reportWorkspace) mergeEvidence(run domain.Run) (map[string]any, error) {
	art, err := w.artifact(run, "draft", "draft")
	if err != nil {
		return nil, err
	}
	var proposal reportDraftOutput
	if err = json.Unmarshal([]byte(art.Content), &proposal); err != nil {
		return nil, err
	}
	rows, err := w.sections()
	if err != nil {
		return nil, err
	}
	sections := []map[string]string{}
	byID := map[string]bool{}
	ai := map[string]string{}
	for _, part := range proposal.Sections {
		ai[part.SectionID] = part.Body
	}
	for _, row := range rows {
		byID[row.SectionID] = true
		sections = append(sections, map[string]string{"sectionId": row.SectionID, "heading": row.Heading, "current": row.Body, "ai": ai[row.SectionID]})
	}
	for _, part := range proposal.Sections {
		if !byID[part.SectionID] {
			sections = append(sections, map[string]string{"sectionId": part.SectionID, "heading": part.Heading, "current": "", "ai": part.Body})
		}
	}
	return map[string]any{"sections": sections, "baseRevisionId": proposal.BaseRevisionID, "currentRevisionId": w.report.LatestRevisionID, "baseStructureVersion": proposal.BaseStructureVersion, "currentStructureVersion": w.report.StructureVersion}, nil
}

func (w *reportWorkspace) freezeMergeBaseline() ([]byte, error) {
	rows, err := w.sections()
	if err != nil {
		return nil, err
	}
	if slices.ContainsFunc(rows, func(s DocReportSection) bool { return strings.TrimSpace(s.Body) != "" }) {
		if _, err = w.freeze("edit", "", "人工确认以当前正文重新成稿", ""); err != nil {
			return nil, err
		}
		w.report.StateVersion++
		if err = w.tx.Save(&w.report).Error; err != nil {
			return nil, err
		}
	}
	return json.Marshal(draftBaseline{w.report.LatestRevisionID, w.report.StructureVersion, rows})
}
