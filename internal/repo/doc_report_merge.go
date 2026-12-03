package repo

import (
	"agentflow/internal/docreport"
	"agentflow/internal/domain"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

type draftBaseline struct {
	BaseRevisionID       string             `json:"baseRevisionId"`
	BaseStructureVersion int                `json:"baseStructureVersion"`
	Sections             []DocReportSection `json:"sections"`
	ContextSnapshotID    string             `json:"contextSnapshotId,omitempty"`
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

// Keys for proposed additions are scoped to the frozen proposal. Never use
// IDs supplied by a model as database IDs when inserting a new chapter.
type mergeSection struct {
	SectionID         string `json:"sectionId"`
	Heading           string `json:"heading"`
	Current           string `json:"current"`
	AI                string `json:"ai"`
	aiHeading         string
	hasAI, hasCurrent bool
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
	sections := make([]mergeSection, 0, len(rows))
	index := map[string]int{}
	for _, row := range rows {
		index[row.SectionID] = len(sections)
		sections = append(sections, mergeSection{SectionID: row.SectionID, Heading: row.Heading, Current: row.Body, hasCurrent: true})
	}
	for i, part := range proposal.Sections {
		n, ok := index[part.SectionID]
		if !ok || sections[n].hasAI {
			n = len(sections)
			sections = append(sections, mergeSection{SectionID: fmt.Sprintf("proposal-%d", i+1), Heading: part.Heading})
		}
		sections[n].hasAI = true
		sections[n].aiHeading, sections[n].AI = part.Heading, part.Body
	}
	return map[string]any{"sections": sections, "baseRevisionId": proposal.BaseRevisionID, "currentRevisionId": w.report.LatestRevisionID, "baseStructureVersion": proposal.BaseStructureVersion, "currentStructureVersion": w.report.StructureVersion}, nil
}
func (w *reportWorkspace) applyMergeChoices(parts []mergeSection, choices []reportMergeChoice) error {
	keep := map[string]string{}
	for _, choice := range choices {
		if keep[choice.SectionID] != "" || (choice.Keep != "ai" && choice.Keep != "current") {
			return drError(422, "invalid_merge_sections")
		}
		keep[choice.SectionID] = choice.Keep
	}
	if len(keep) != len(parts) {
		return drError(422, "invalid_merge_sections")
	}
	sources, err := w.frozenSources()
	if err != nil {
		return err
	}
	all := make([]docreport.Source, 0, len(sources))
	for _, src := range sources {
		all = append(all, src)
	}
	pos := 0
	structural := false
	for _, part := range parts {
		side := keep[part.SectionID]
		if side == "" {
			return drError(422, "invalid_merge_sections")
		}
		if side == "current" && !part.hasCurrent {
			continue
		}
		if side == "ai" && !part.hasAI {
			if err := w.tx.Where("report_id=? AND section_id=?", w.report.ID, part.SectionID).Delete(&DocReportSection{}).Error; err != nil {
				return err
			}
			if err := w.pruneCitations(part.SectionID, ""); err != nil {
				return err
			}
			structural = true
			continue
		}
		id := part.SectionID
		if side == "ai" {
			if strings.TrimSpace(part.aiHeading) == "" || utf8.RuneCountInString(part.aiHeading) > 300 || strings.TrimSpace(part.AI) == "" {
				return drError(422, "invalid_merge_section")
			}
			_, refs, unknown := docreport.FilterCitations(part.AI, all)
			if unknown {
				return drError(422, "invalid_merge_section")
			}
			row := DocReportSection{SectionID: id, ReportID: w.report.ID}
			if part.hasCurrent {
				if err := w.tx.Where("report_id=? AND section_id=?", w.report.ID, id).Take(&row).Error; err != nil {
					return err
				}
			} else {
				id = drID("sec")
				row.SectionID = id
				structural = true
			}
			row.Version++
			row.Heading, row.Body, row.Position, row.UpdatedBy, row.LastEditSource = part.aiHeading, part.AI, pos, w.actor.ID, "human"
			if err := w.tx.Save(&row).Error; err != nil {
				return err
			}
			if err := w.pruneCitations(id, row.Body); err != nil {
				return err
			}
			for _, src := range refs {
				if err := w.putCitation(id, src); err != nil {
					return err
				}
			}
		} else if structural {
			if err := w.tx.Model(&DocReportSection{}).Where("report_id=? AND section_id=?", w.report.ID, id).UpdateColumn("position", pos).Error; err != nil {
				return err
			}
		}
		pos++
	}
	if pos == 0 {
		return drError(422, "invalid_merge_sections")
	}
	if structural {
		w.report.StructureVersion++
	}
	return nil
}

type ReportEditHandoff struct {
	Baseline []byte
	Changes  string
	Sequence int
}

func (w *reportWorkspace) editComparisonBase(revision string) ([]domain.DocReportSectionContent, error) {
	if revision != "" {
		snap, err := w.snapshot(revision)
		return snap.Sections, err
	}
	// Before the first AI draft the reference is the conversion/creation snapshot.
	var snap reportContextSnapshot
	if err := w.tx.Where("report_id=? AND id=?", w.report.ID, w.pipeline.ContextSnapshotID).Take(&snap).Error; err != nil {
		return nil, err
	}
	for _, item := range snap.Items {
		if item.Path != "base/draft.json" {
			continue
		}
		var blob docReportBlob
		if err := w.tx.Where("hash=?", item.SHA256).Take(&blob).Error; err != nil {
			return nil, err
		}
		var b draftBaseline
		if digest(blob.Content) != item.SHA256 || json.Unmarshal([]byte(blob.Content), &b) != nil {
			return nil, drError(500, "integrity_error")
		}
		rows := make([]domain.DocReportSectionContent, 0, len(b.Sections))
		for _, s := range b.Sections {
			rows = append(rows, domain.DocReportSectionContent{ID: s.SectionID, Heading: s.Heading, Body: s.Body})
		}
		return rows, nil
	}
	return nil, drError(500, "integrity_error")
}

func sameReportText(before []domain.DocReportSectionContent, rows []DocReportSection) bool {
	return slices.EqualFunc(before, rows, func(a domain.DocReportSectionContent, b DocReportSection) bool {
		return a.ID == b.SectionID && a.Body == b.Body && a.Heading == b.Heading
	})
}

func (w *reportWorkspace) humanHandoff(run domain.Run, force bool) (*ReportEditHandoff, error) {
	rows, err := w.sections()
	if err != nil {
		return nil, err
	}
	var latest docReportRevision
	if w.report.LatestRevisionID != "" {
		if err = w.tx.Where("report_id=? AND id=?", w.report.ID, w.report.LatestRevisionID).Take(&latest).Error; err != nil {
			return nil, err
		}
	}
	before, err := w.editComparisonBase(latest.ID)
	if err != nil {
		return nil, err
	}
	changed := !sameReportText(before, rows)
	if !force && !changed {
		if latest.ID != "" && latest.Kind != "edit" {
			return nil, nil
		}
		// Already delivered, including a prior edit accepted at the gaps gate.
		// A reverted edit may still need to hand over its new section version.
		matches, err := w.matchesDraftHandoff(run, rows)
		if err != nil || matches {
			return nil, err
		}
	}
	if changed || latest.Kind != "edit" || force {
		latestPtr, err := w.freeze("edit", "", "人工介入编辑", "")
		if err != nil {
			return nil, err
		}
		latest = *latestPtr
		w.report.StateVersion++
		if err = w.tx.Save(&w.report).Error; err != nil {
			return nil, err
		}
	} else {
		// Reconstruct the same handoff after an engine-side control conflict.
		before, err = w.editComparisonBase(latest.ParentRevisionID)
		if err != nil {
			return nil, err
		}
	}
	raw, err := json.Marshal(draftBaseline{BaseRevisionID: latest.ID, BaseStructureVersion: w.report.StructureVersion, Sections: rows, ContextSnapshotID: w.pipeline.ContextSnapshotID})
	if err != nil {
		return nil, err
	}
	old := map[string]domain.DocReportSectionContent{}
	for _, part := range before {
		old[part.ID] = part
	}
	var notes strings.Builder
	fmt.Fprintf(&notes, "# 人工修改 · %s\n", latest.Label)
	for _, row := range rows {
		prior, exists := old[row.SectionID]
		delete(old, row.SectionID)
		if exists && prior.Heading == row.Heading && prior.Body == row.Body && !force {
			continue
		}
		fmt.Fprintf(&notes, "\n## %s (%s)\n修改人 #%d · %s\n\n原稿\n%s\n%s\n\n当前稿\n%s\n%s\n", row.Heading, row.SectionID, row.UpdatedBy, row.UpdatedAt.UTC().Format(time.RFC3339Nano), prior.Heading, prior.Body, row.Heading, row.Body)
	}
	for _, prior := range before {
		if _, removed := old[prior.ID]; removed {
			fmt.Fprintf(&notes, "\n## 移除 %s (%s)\n修改人 #%d · %s\n%s\n", prior.Heading, prior.ID, latest.AuthorID, latest.CreatedAt.UTC().Format(time.RFC3339Nano), prior.Body)
		}
	}
	return &ReportEditHandoff{raw, notes.String(), latest.Seq}, nil
}
