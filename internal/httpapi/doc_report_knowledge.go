package httpapi

import (
	"context"
	"encoding/json"
	"slices"
	"strings"
	"time"

	"agentflow/internal/docreport"
	"agentflow/internal/domain"
	"agentflow/internal/knowledge"
	"agentflow/internal/mcpclient"
	"agentflow/internal/repo"
)

func reportToolArg(t mcpclient.Tool, options ...string) string {
	var schema struct {
		Properties map[string]json.RawMessage `json:"properties"`
	}
	if json.Unmarshal(t.InputSchema, &schema) != nil {
		return ""
	}
	for _, k := range options {
		if _, ok := schema.Properties[k]; ok {
			return k
		}
	}
	return ""
}
func (h *docReportsHandlers) retrieveReportKnowledge(parent context.Context, b repo.DocReportBinding, job repo.DocReportJob, stillAllowed func() bool) ([]docreport.Source, []domain.KnowledgeRead) {
	if h.knowledgeExec == nil {
		return nil, nil
	}
	ctx, cancel := context.WithTimeout(parent, 20*time.Second)
	defer cancel()
	row := job.Suggestion
	ctx = knowledge.WithUsageCaller(ctx, domain.KnowledgeUsageCaller{Kind: domain.KnowledgeCallerReport, ProjectID: row.ProjectID, SessionID: row.ReportID, SessionTitle: job.Input.Title})
	ref := b.Ref()
	_, tools, err := h.knowledgeExec.ReferenceTools(ctx, b.OwnerUserID, ref)
	if err != nil {
		return nil, nil
	}
	var search, read mcpclient.Tool
	var queryArg, idArg string
	for _, t := range tools {
		if domain.IsKnowledgeCatalogTool(t.Name) || knowledge.IsKnowledgeToolMayWrite(t) || h.knowledgeExec.ToolMayWrite(ctx, b.OwnerUserID, ref, t.Name) {
			continue
		}
		if search.Name == "" && (strings.Contains(strings.ToLower(t.Name), "search") || strings.Contains(strings.ToLower(t.Name), "query")) {
			if key := reportToolArg(t, "query", "q", "keyword", "keywords"); key != "" {
				search = t
				queryArg = key
			}
		}
		if read.Name == "" && domain.IsKnowledgeReadTool(t.Name) {
			if key := reportToolArg(t, "document_id", "knowledge_id", "doc_id", "file_id", "page_id", "path", "id"); key != "" {
				read = t
				idArg = key
			}
		}
	}
	if search.Name == "" || !stillAllowed() {
		return nil, nil
	}
	query := strings.TrimSpace(job.Input.Instruction + " " + job.Input.Target.Heading)
	if query == "" {
		query = job.Input.Title
	}
	found, text, err := h.knowledgeExec.ExecuteReferenceToolWithHistory(ctx, b.OwnerUserID, ref, search.Name, map[string]any{queryArg: query}, "doc_report", nil)
	if err != nil || !domain.IsKnowledgeCitableStatus(found.Status) {
		return nil, nil
	}
	var sources []docreport.Source
	reads := []domain.KnowledgeRead{found}
	accept := func(e domain.KnowledgeEvidence) bool {
		return e.ID != "" && (b.Mode == "all" || slices.Contains(b.Sources, e.SourceID))
	}
	for _, ev := range found.Evidences {
		if !accept(ev) {
			continue
		}
		if len(sources) >= 2 {
			break
		}
		content := ev.Title
		hit := ev
		// Unfiltered search result text can describe several documents. Only
		// attach it directly when all documents are in the caller's personal scope.
		if b.Sharing == "personal" && b.Mode == "all" && len(found.Evidences) == 1 {
			content = text
		}
		if read.Name != "" && ev.DocumentID != "" && stillAllowed() {
			args := map[string]any{idArg: ev.DocumentID}
			if key := reportToolArg(read, "source_id", "source"); key != "" {
				args[key] = ev.SourceID
			}
			detail, body, e := h.knowledgeExec.ExecuteReferenceToolWithHistory(ctx, b.OwnerUserID, ref, read.Name, args, "doc_report", reads)
			if e == nil && domain.IsKnowledgeCitableStatus(detail.Status) && len(detail.Evidences) == 1 && accept(detail.Evidences[0]) && detail.Evidences[0].DocumentID == ev.DocumentID {
				hit = detail.Evidences[0]
				content = body
				reads = append(reads, detail)
			}
		}
		sources = append(sources, docreport.Source{Marker: hit.ID, Kind: "knowledge", BindingID: b.ID, Ref: hit.DocumentID, Title: hit.Title, Text: docreport.Clip(content, 1500)})
	}
	return sources, reads
}
