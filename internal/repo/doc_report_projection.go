package repo

import (
	"agentflow/internal/domain"
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"regexp"
	"slices"
	"strings"
)

// ReportIssueProjects returns only routing metadata, never titles or artifacts.
func (r *DocReportsRepo) ReportIssueProjects(ctx context.Context, ids []string) (map[string]string, error) {
	result := map[string]string{}
	if len(ids) == 0 {
		return result, nil
	}
	var rows []struct{ IssueID, ProjectID string }
	for len(ids) > 0 {
		n := min(len(ids), 500)
		if err := r.DB.WithContext(ctx).Model(&reportPipeline{}).Select("issue_id,project_id").Where("issue_id IN ?", ids[:n]).Find(&rows).Error; err != nil {
			return nil, err
		}
		for _, x := range rows {
			result[x.IssueID] = x.ProjectID
		}
		ids = ids[n:]
	}
	return result, nil
}

func (w *reportWorkspace) projectPipelines(rows []DocReport) error {
	if len(rows) == 0 {
		return nil
	}
	var ps []reportPipeline
	if err := w.tx.Select("report_id, status, definition_json, updated_at").Where("project_id=?", w.project.ID).Find(&ps).Error; err != nil {
		return err
	}
	views := map[string]map[string]any{}
	for _, p := range ps {
		relay := false
		if r := p.Definition.ReportContext; r != nil {
			for _, pin := range r.Executors {
				relay = relay || pin.ExecutorID == "relay-test"
			}
		}
		views[p.ReportID] = map[string]any{"status": p.Status, "updatedAt": p.UpdatedAt, "isTestRelay": relay}
	}
	for i := range rows {
		rows[i].Pipeline = views[rows[i].ID]
	}
	return nil
}

var reportFindingTitle = regexp.MustCompile(`^\[([^\]]+)\]\[([^\]]+)\]\s*(.+)$`)

type reviewEvidence struct {
	Quote, Suggestion, SourceID string
	Sources                     []struct{ ID, SourceID, Excerpt string }
}

func (w *reportWorkspace) artifactText(row runArtifactRow) (string, error) {
	a := artifactFromRow(row, true)
	r := RunsRepo{deps: &deps{DB: w.tx}}
	if err := r.hydrateArtifact(&a); err != nil {
		return "", err
	}
	if digest(a.Content) != a.SHA256 {
		return "", drError(500, "integrity_error")
	}
	return a.Content, nil
}

type reviewedDraft struct {
	revision docReportRevision
	byKey    map[string]domain.DocReportSectionContent
}

// Resolve the AI's section keys using the exact ingested artifact and frozen
// revision. Neither array positions in today's outline nor review attempt
// numbers identify an earlier manuscript.
func (w *reportWorkspace) reviewedDraft(runID, revisionID string) (reviewedDraft, error) {
	var out reviewedDraft
	if revisionID == "" {
		return out, nil
	}
	err := w.tx.Where("id=? AND report_id=? AND project_id=?", revisionID, w.report.ID, w.project.ID).Take(&out.revision).Error
	if err != nil {
		return out, err
	}
	if out.revision.Provenance["runId"] != runID {
		return reviewedDraft{}, nil
	}
	var artifact runArtifactRow
	if err = w.tx.Where("id=? AND run_id=? AND node_id='draft' AND name='draft'", out.revision.Provenance["artifactId"], runID).Take(&artifact).Error; err != nil {
		return out, err
	}
	content, err := w.artifactText(artifact)
	if err != nil {
		return out, err
	}
	snapshot, err := w.blobContent(out.revision.ContentHash)
	if err != nil {
		return out, err
	}
	var d reportDraftOutput
	if json.Unmarshal([]byte(content), &d) != nil || len(d.Sections) != len(snapshot.Sections) {
		return out, drError(500, "integrity_error")
	}
	out.byKey = map[string]domain.DocReportSectionContent{}
	for i, part := range d.Sections {
		out.byKey[part.Key] = snapshot.Sections[i]
	}
	return out, nil
}

func (w *reportWorkspace) runFindings(run domain.Run) ([]map[string]any, error) {
	var feedback []runArtifactRow
	if err := w.tx.Where("run_id=? AND node_id=? AND (path LIKE ? OR path LIKE ?)", run.ID, "report-context", "review-feedback/%", "handoff/draft-after-review-%").Order("attempt,id").Find(&feedback).Error; err != nil {
		return nil, err
	}
	gates := map[int]domain.GateResult{}
	reviewed := map[int]string{}
	for _, row := range feedback {
		data, err := w.artifactText(row)
		if err != nil {
			return nil, err
		}
		if strings.HasPrefix(row.Path, "handoff/") {
			var base draftBaseline
			if err = json.Unmarshal([]byte(data), &base); err != nil {
				return nil, err
			}
			reviewed[row.Attempt] = base.BaseRevisionID
		} else {
			var gate domain.GateResult
			if err = json.Unmarshal([]byte(data), &gate); err != nil {
				return nil, err
			}
			gates[row.Attempt] = gate
		}
	}
	n := run.Nodes["review"]
	if n != nil && n.GateResult != nil && (n.Status == "succeeded" || n.Status == "failed" || n.Status == "waiting_approval") {
		gates[n.Attempt] = *n.GateResult
		if reviewed[n.Attempt] == "" && w.pipeline.Status != "needs_merge" {
			reviewed[n.Attempt] = w.report.LatestRevisionID
		}
	}
	result := []map[string]any{}
	hasFindings := false
	for _, g := range gates {
		hasFindings = hasFindings || len(g.Findings) > 0
	}
	if !hasFindings {
		return result, nil
	}
	sources, err := w.frozenSources()
	if err != nil {
		return nil, err
	}
	latest, err := w.reviewedDraft(run.ID, w.report.LatestRevisionID)
	if err != nil {
		return nil, err
	}
	confirmed := map[string]bool{}
	if n != nil && n.Status == "succeeded" && n.GateResult != nil && n.GateResult.Decision == "pass" && latest.revision.ID != "" {
		art, err := w.artifact(run, "review", "review")
		if err != nil {
			return nil, err
		}
		var review struct {
			Decision           string
			ResolvedFindingIDs []string
		}
		if json.Unmarshal([]byte(art.Content), &review) == nil && review.Decision == "pass" {
			for _, id := range review.ResolvedFindingIDs {
				confirmed[id] = true
			}
		}
	}
	byID := map[string]int{}
	for _, attempt := range slices.Sorted(maps.Keys(gates)) {
		g := gates[attempt]
		if len(g.Findings) == 0 {
			continue
		}
		before, err := w.reviewedDraft(run.ID, reviewed[attempt])
		if err != nil {
			return nil, err
		}
		for i, f := range g.Findings {
			id := fmt.Sprintf("review-%d-%d", attempt, i+1)
			row := map[string]any{"id": id, "round": attempt, "attempt": attempt, "severity": f.Severity, "status": "open", "raw": map[string]string{"title": f.Title, "evidence": f.Evidence}}
			m := reportFindingTitle.FindStringSubmatch(f.Title)
			var ev reviewEvidence
			if len(m) == 4 && json.Unmarshal([]byte(f.Evidence), &ev) == nil && strings.TrimSpace(ev.Quote) != "" {
				cites := []map[string]string{}
				valid := true
				add := func(key, excerpt string) {
					source, ok := sources[key]
					if !ok || strings.TrimSpace(excerpt) == "" || !strings.Contains(source.Text, excerpt) {
						valid = false
						return
					}
					cites = append(cites, map[string]string{"source": key, "title": source.Title, "excerpt": excerpt})
				}
				if ev.SourceID != "" {
					add(ev.SourceID, ev.Quote)
				}
				for _, ref := range ev.Sources {
					key := ref.ID
					if key == "" {
						key = ref.SourceID
					}
					if ref.SourceID != "" && ref.SourceID != key {
						valid = false
					}
					add(key, ref.Excerpt)
				}
				section, found := before.byKey[m[2]]
				quoted := found && strings.Contains(section.Body, ev.Quote)
				if valid && (quoted || len(cites) > 0) {
					id = m[1]
					delete(row, "raw")
					row["id"], row["sectionKey"], row["problem"], row["quote"], row["suggestion"], row["evidence"] = id, m[2], m[3], ev.Quote, ev.Suggestion, cites
					row["sectionId"], row["heading"], row["revisionLabel"] = section.ID, section.Heading, before.revision.Label
					if found && latest.revision.Seq > before.revision.Seq {
						for _, after := range latest.byKey {
							if after.ID == section.ID && after.Body != section.Body && (quoted && !strings.Contains(after.Body, ev.Quote) || confirmed[id] && n.Attempt > attempt) {
								row["status"], row["resolvedIn"], row["resolvedInLabel"] = "resolved", latest.revision.Label, latest.revision.Label
							}
						}
					}
				}
			}
			if idx, ok := byID[id]; ok {
				result[idx] = row
			} else {
				byID[id] = len(result)
				result = append(result, row)
			}
		}
	}
	return result, nil
}
