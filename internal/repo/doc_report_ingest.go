package repo

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"agentflow/internal/docreport"
	"agentflow/internal/domain"
	"gorm.io/gorm"
)

type reportDraftOutput struct {
	Schema, ContextSnapshotID, BaseRevisionID, Title string
	BaseStructureVersion                             int
	Sections                                         []struct {
		Key, SectionID, Heading, Body string
		Gaps                          []string
	}
	RemovedSectionIDs []string
}

func (w *reportWorkspace) readRun() (domain.Run, error) {
	p := w.pipeline
	var row runRow
	if err := w.tx.Where("id=?", p.RunID).Take(&row).Error; err != nil {
		return domain.Run{}, err
	}
	run := runFromRow(row)
	ref := run.WorkflowSnapshot.ReportContext
	if ref == nil || ref.ReportID != w.report.ID || ref.ProjectID != w.project.ID || ref.SnapshotID != p.ContextSnapshotID || run.ExecutionContext.IssueID != p.IssueID {
		return run, drError(500, "integrity_error")
	}
	return run, w.runs.loadRunNodesFrom(w.tx, &run)
}

func (w *reportWorkspace) artifact(run domain.Run, node, name string) (domain.Artifact, error) {
	n := run.Nodes[node]
	if n == nil {
		return domain.Artifact{}, gorm.ErrRecordNotFound
	}
	var row runArtifactRow
	if err := w.tx.Where("run_id=? AND node_id=? AND name=? AND attempt=?", run.ID, node, name, n.Attempt).Order("created_at DESC,id DESC").Take(&row).Error; err != nil {
		return domain.Artifact{}, err
	}
	art := artifactFromRow(row, true)
	r := RunsRepo{deps: &deps{DB: w.tx}}
	if err := r.hydrateArtifact(&art); err != nil {
		return art, err
	}
	if digest(art.Content) != art.SHA256 {
		return art, drError(500, "integrity_error")
	}
	return art, nil
}
func (w *reportWorkspace) frozenSources() (map[string]docreport.Source, error) {
	var snap reportContextSnapshot
	if err := w.tx.Where("project_id=? AND report_id=? AND id=?", w.project.ID, w.report.ID, w.pipeline.ContextSnapshotID).Take(&snap).Error; err != nil {
		return nil, err
	}
	sources := map[string]docreport.Source{}
	for _, item := range snap.Items {
		if !slices.Contains([]string{"material", "glossary", "template", "knowledge"}, item.Kind) {
			continue
		}
		var blob docReportBlob
		if err := w.tx.Where("hash=?", item.SHA256).Take(&blob).Error; err != nil {
			return nil, err
		}
		if digest(blob.Content) != item.SHA256 {
			return nil, drError(500, "integrity_error")
		}
		text := []rune(blob.Content)
		for i := 0; i < len(text); i += 1500 {
			key := fmt.Sprintf("%s_%d", item.ID, i/1500+1)
			sources[key] = docreport.Source{Marker: key, Kind: "material", Ref: item.ID, Title: item.Title, Text: string(text[i:min(i+1500, len(text))])}
		}
	}
	return sources, nil
}

// Check the artifact against the same working baseline at review admission and
// at ingestion.
func (w *reportWorkspace) draftBase(run domain.Run, art domain.Artifact, d *reportDraftOutput) ([]DocReportSection, string, error) {
	if err := json.Unmarshal([]byte(art.Content), d); err != nil || d.Schema != "loopforge.report.draft/v1" || d.ContextSnapshotID != w.pipeline.ContextSnapshotID || !validTitle(&d.Title) || len(d.Sections) == 0 {
		return nil, "needs_rerun", nil
	}
	if d.BaseRevisionID != w.report.LatestRevisionID || d.BaseStructureVersion != w.report.StructureVersion {
		return nil, "needs_merge", nil
	}
	rows, err := w.sections()
	if err != nil {
		return nil, "", err
	}
	matches, err := w.matchesDraftHandoff(run, rows)
	if err != nil {
		return nil, "", err
	}
	if !matches {
		return nil, "needs_merge", nil
	}
	return rows, "", nil
}

func (w *reportWorkspace) ingested(art domain.Artifact) bool {
	return w.pipeline.LastArtifactID == art.ID && w.pipeline.LastArtifactSHA == art.SHA256
}

func (w *reportWorkspace) ingestDraft(run domain.Run, art domain.Artifact) (string, error) {
	p := w.pipeline
	if w.ingested(art) {
		return "", nil
	}
	var d reportDraftOutput
	old, status, err := w.draftBase(run, art, &d)
	if status != "" || err != nil {
		return status, err
	}
	byID := map[string]DocReportSection{}
	for _, s := range old {
		byID[s.SectionID] = s
	}
	seen := map[string]bool{}
	keys := map[string]bool{}
	rows := make([]DocReportSection, 0, len(d.Sections))
	sources, err := w.frozenSources()
	if err != nil {
		return "", err
	}
	all := make([]docreport.Source, 0, len(sources))
	for _, s := range sources {
		all = append(all, s)
	}
	refs := map[string][]docreport.Source{}
	structural := len(d.Sections) != len(old)
	for i, part := range d.Sections {
		if part.Key == "" || keys[part.Key] || strings.TrimSpace(part.Heading) == "" || utf8.RuneCountInString(part.Heading) > 300 || strings.TrimSpace(part.Body) == "" {
			return "needs_rerun", nil
		}
		keys[part.Key] = true
		row, exists := byID[part.SectionID]
		if part.SectionID != "" && (!exists || seen[part.SectionID]) {
			return "needs_rerun", nil
		}
		if !exists {
			row = DocReportSection{ReportID: w.report.ID, SectionID: drID("sec")}
		}
		seen[row.SectionID] = true
		if !exists || row.Position != i {
			structural = true
		}
		row.Heading, row.Body, row.Position, row.LastEditSource, row.UpdatedBy = part.Heading, part.Body, i, "ai_loop", p.ResponsibleID
		row.Version++
		_, used, unknown := docreport.FilterCitations(part.Body, all)
		if unknown {
			return "needs_rerun", nil
		}
		refs[row.SectionID] = used
		rows = append(rows, row)
	}
	for _, id := range d.RemovedSectionIDs {
		if _, ok := byID[id]; !ok || seen[id] {
			return "needs_rerun", nil
		}
		seen[id] = true
	}
	for id := range byID {
		if !seen[id] {
			return "needs_rerun", nil
		}
	}
	// All artifact and baseline checks precede any edits. Every update below
	// shares the report transaction with the revision and ingestion receipt.
	actor := w.actor
	w.actor.ID = p.ResponsibleID
	defer func() { w.actor = actor }()
	for _, id := range d.RemovedSectionIDs {
		if err := w.tx.Where("report_id=? AND section_id=?", w.report.ID, id).Delete(&DocReportSection{}).Error; err != nil {
			return "", err
		}
	}
	for _, row := range rows {
		if err := w.tx.Save(&row).Error; err != nil {
			return "", err
		}
		if err := w.pruneCitations(row.SectionID, row.Body); err != nil {
			return "", err
		}
		for _, src := range refs[row.SectionID] {
			if err := w.putCitation(row.SectionID, src); err != nil {
				return "", err
			}
		}
	}
	if structural {
		w.report.StructureVersion++
	}
	w.report.StateVersion++
	w.report.Title = d.Title
	rev, err := w.freeze("ai_draft", "", "AI 流程成稿", "")
	if err != nil {
		return "", err
	}
	pin := run.WorkflowSnapshot.ReportContext.Executors["draft"]
	label := pin.ExecutorID
	if pin.ExecutorID == "relay-test" {
		label = "测试中继（非模型）"
	} else if executor, ok := BuiltInExecutor(pin.ExecutorID); ok {
		label = executor.Name
	}
	rev.Provenance = map[string]any{"executorLabel": label, "aiProvider": pin.ExecutorID, "executorId": pin.ExecutorID, "isTestRelay": pin.ExecutorID == "relay-test", "runId": run.ID, "nodeId": "draft", "attempt": art.Attempt, "artifactId": art.ID, "artifactSha256": art.SHA256, "contextSnapshotId": p.ContextSnapshotID}
	if err = w.tx.Save(rev).Error; err != nil {
		return "", err
	}
	if err = w.tx.Save(&w.report).Error; err != nil {
		return "", err
	}
	p.LastArtifactID, p.LastArtifactSHA = art.ID, art.SHA256
	if err = w.tx.Save(p).Error; err != nil {
		return "", err
	}
	return "", w.event("ai_draft", art.ID, "", "drafting")
}

func (w *reportWorkspace) reconcileRun() (domain.Run, error) {
	run, err := w.readRun()
	if err != nil {
		return run, err
	}
	p := w.pipeline
	status, _, _ := reportRunStatus(run)
	if n := run.Nodes["draft"]; run.Status != "cancelled" && n != nil && n.Status == "succeeded" && run.Nodes["cite_check"] != nil && run.Nodes["cite_check"].Status == "succeeded" {
		art, err := w.artifact(run, "draft", "draft")
		if err != nil {
			return run, err
		}
		next, err := w.ingestDraft(run, art)
		if err != nil {
			return run, err
		}
		if next != "" {
			status = next
		}
	}
	if (status == "awaiting_signoff" || status == "awaiting_human_review") && w.report.State == "drafting" {
		current, err := w.reviewedTextCurrent(run)
		if err != nil {
			return run, err
		}
		if !current {
			status = "needs_merge"
		}
	}
	if p.Status == "signed_pending_run" || p.Status == "released" {
		issue, err := reportIssueForUpdate(w.tx, p.ProjectID, p.IssueID)
		if err != nil {
			return run, err
		}
		if run.Status == "succeeded" && reportIssueDelivered(issue) {
			status = "released"
		} else {
			status = "signed_pending_run"
		}
	}
	if p.Status != status {
		p.Status = status
		p.RowVersion++
		if err = w.tx.Save(p).Error; err != nil {
			return run, err
		}
	}
	return run, nil
}

// Older runs can arrive at a human gate with working text that differs from
// their ingested artifact. Route that manuscript through explicit merge too.
func (w *reportWorkspace) reviewedTextCurrent(run domain.Run) (bool, error) {
	if w.report.LatestRevisionID == "" {
		return false, nil
	}
	var rev docReportRevision
	if err := w.tx.Where("id=? AND report_id=?", w.report.LatestRevisionID, w.report.ID).Take(&rev).Error; err != nil {
		return false, err
	}
	if rev.Kind != "ai_draft" || rev.Provenance["runId"] != run.ID || rev.Provenance["artifactId"] != w.pipeline.LastArtifactID {
		return false, nil
	}
	frozen, err := w.blobSections(rev.ContentHash)
	if err != nil {
		return false, err
	}
	rows, err := w.sections()
	return sameReportText(frozen, rows), err
}

func reportWriting(status string, run domain.Run) bool {
	if status == "running" || status == "dispatching" {
		return true
	}
	draft, cite := run.Nodes["draft"], run.Nodes["cite_check"]
	mergeReview := status == "needs_merge" && draft != nil && draft.Status == "succeeded" && cite != nil && cite.Status == "succeeded"
	for id, node := range run.Nodes {
		if node == nil {
			continue
		}
		// Review admission checks this same baseline before invoking the
		// executor. A review of the conflicting draft waits for the writer.
		if mergeReview && id == "review" && node.Status == "running" {
			if underlying, _, _ := reportRunStatus(run); underlying == "running" {
				continue
			}
		}
		if node.Status == "running" || node.Status == "queued" {
			return true
		}
	}
	return false
}

func reportTextLocked(status string, run domain.Run) bool {
	return status == "ready" || status == "dispatch_failed" || status == "signed_pending_run" || reportWriting(status, run)
}
func (w *reportWorkspace) pipelineEditor() bool {
	return w.caps.Interactive && w.caps.Member && (w.caps.AssignedWriter || w.caps.Admin)
}
func (w *reportWorkspace) canEditPipeline(run domain.Run) bool {
	return w.pipelineEditor() && w.project.ArchivedAt == nil && w.report.State == "drafting" &&
		slices.Contains([]string{"paused", "failed", "needs_rerun", "awaiting_gaps", "awaiting_outline", "needs_merge"}, w.pipeline.Status) &&
		!reportTextLocked(w.pipeline.Status, run)
}

func reportRunStatus(run domain.Run) (status, gate, node string) {
	if run.Status == "cancelled" {
		return "cancelled", "", ""
	}
	if run.PauseRequested {
		return "paused", "", ""
	}
	for _, d := range run.WorkflowSnapshot.Nodes {
		n := run.Nodes[d.ID]
		if n == nil {
			continue
		}
		if n.Status == "waiting_approval" {
			if d.Type == "approval" && d.ReportGate != "" {
				return "awaiting_" + d.ReportGate, d.ReportGate, d.ID
			}
			return "needs_rerun", "needs_rerun", d.ID
		}
		if n.Status == "failed" {
			if d.ID == "gaps_check" && strings.Contains(n.Error, "exit status 3") {
				return "awaiting_gaps", "gaps", d.ID
			}
			if d.RejectTo != "" && run.Nodes[d.RejectTo] != nil && run.Nodes[d.RejectTo].ReworkCount >= d.MaxReworks {
				return "needs_rerun", "needs_rerun", d.ID
			}
			return "failed", "failed", d.ID
		}
	}
	return "running", "", ""
}

func (w *reportWorkspace) liveRunView(view map[string]any, run domain.Run) error {
	p := w.pipeline
	findings, err := w.runFindings(run)
	if err != nil {
		return err
	}
	view["findings"] = findings
	v := view["pipeline"].(map[string]any)
	caps := view["caps"].(map[string]bool)
	caps["edit"] = w.canEditPipeline(run)
	v["runRevision"], v["runStatus"], v["status"] = run.Revision, run.Status, p.Status
	v["writing"] = reportWriting(p.Status, run)
	v["startedAt"] = run.CreatedAt
	relay := false
	for _, pin := range run.WorkflowSnapshot.ReportContext.Executors {
		relay = relay || pin.ExecutorID == "relay-test"
	}
	view["relay"] = map[string]any{"enabled": relay}
	nodes := view["nodes"].([]map[string]any)
	for _, item := range nodes {
		id := item["id"].(string)
		n := run.Nodes[id]
		if n == nil {
			continue
		}
		item["status"], item["attempt"], item["reworkCount"], item["summary"], item["gateDecision"], item["activity"] = n.Status, n.Attempt, n.ReworkCount, n.Output, n.GateResult, n.Activity
		if n.Error != "" {
			item["error"] = map[string]string{"message": n.Error}
		}
		if !n.StartedAt.IsZero() {
			item["startedAt"] = n.StartedAt
		}
		if !n.FinishedAt.IsZero() {
			item["endedAt"] = n.FinishedAt
			item["durationMs"] = n.FinishedAt.Sub(n.StartedAt).Milliseconds()
		}
	}
	if w.report.LatestRevisionID != "" {
		var rev docReportRevision
		if err := w.tx.Where("report_id=? AND id=?", p.ReportID, w.report.LatestRevisionID).Take(&rev).Error; err != nil {
			return err
		}
		draft := map[string]any{"revisionId": rev.ID, "label": rev.Label, "kind": rev.Kind, "ingestedAt": rev.CreatedAt, "attempt": rev.Provenance["attempt"], "structureVersion": w.report.StructureVersion, "stateVersion": w.report.StateVersion}
		for _, key := range []string{"isTestRelay", "executorId", "executorLabel"} {
			if value, ok := rev.Provenance[key]; ok {
				draft[key] = value
			}
		}
		if snapshotID, ok := rev.Provenance["contextSnapshotId"].(string); ok && snapshotID != "" {
			var origin reportContextSnapshot
			if err := w.tx.Select("id,seq").Where("project_id=? AND report_id=? AND id=?", p.ProjectID, p.ReportID, snapshotID).Take(&origin).Error; err != nil {
				return err
			}
			draft["contextSnapshotId"], draft["contextSnapshotSeq"] = origin.ID, origin.Seq
		}
		v["draft"] = draft
	}
	if w.report.LatestReleaseID != "" {
		v["latestReleaseLabel"] = docreport.FormatReleaseLabel(w.report.ReleaseMajor, w.report.ReleaseMinor)
	}
	_, gate, id := reportRunStatus(run)
	if p.Status == "needs_merge" || p.Status == "needs_rerun" && gate != "needs_rerun" {
		gate, id = p.Status, "draft"
	}
	writer := w.caps.Admin || w.caps.AssignedWriter
	writable := w.caps.Member && w.project.ArchivedAt == nil && w.report.State != "archived"
	writer = writer && writable
	independent := w.space.Settings.AllowSelfReview || w.actor.ID != p.InitiatorID && w.actor.ID != p.ResponsibleID
	if p.Status == "signed_pending_run" && p.SignEventID > 0 {
		rel, e := w.signedRelease()
		if e != nil {
			return e
		}
		info := SignoffRecovery{rel.ID, p.SignEventID, rel.CreatedAt.Add(signoffRetryDelay)}
		v["signoffRecovery"] = info
		caps["retrySignoff"] = w.mayRetrySignoff() && !time.Now().Before(info.RetryAt)
	}
	caps["refreshContext"] = writer && w.actor.Interactive && p.Status == "released"
	caps["pause"] = writer && p.Status == "running"
	caps["resume"] = writer && p.Status == "paused"
	caps["cancel"] = writable && (w.actor.ID == p.InitiatorID || w.caps.Admin) && !slices.Contains([]string{"signed_pending_run", "released", "cancelled"}, p.Status)
	caps["retry"] = writer && (p.Status == "failed" || p.Status == "needs_rerun")
	caps["merge"] = writer && w.actor.Interactive && p.Status == "needs_merge" && caps["edit"]
	caps["decideGaps"] = writer && gate == "gaps"
	caps["decideOutline"] = writer && gate == "outline"
	caps["sign"] = writable && w.caps.Interactive && independent && (w.caps.Admin || w.caps.AssignedSigner) && p.Status == "awaiting_signoff"
	caps["decideHumanReview"] = writable && w.caps.Interactive && independent && (w.caps.Admin || w.caps.AssignedReviewer) && p.Status == "awaiting_human_review"
	caps["returnTo"] = caps["sign"] || caps["decideHumanReview"] || caps["decideOutline"]
	reviewNode := run.Nodes["review"]
	reviewPassed := reviewNode != nil && reviewNode.Status == "succeeded" && reviewNode.GateResult != nil && reviewNode.GateResult.Decision == "pass"
	caps["sign"] = caps["sign"] && reviewPassed
	if gate == "" || p.Status == "signed_pending_run" || p.Status == "released" {
		return nil
	}
	n := run.Nodes[id]
	if n == nil {
		return errors.New("missing report gate node")
	}
	var open int64
	if err := w.tx.Model(&docReportComment{}).Where("report_id=? AND status='open'", p.ReportID).Count(&open).Error; err != nil {
		return err
	}
	allowed := map[string][]string{"needs_merge": {"merge_ai", "merge_choose"}, "signoff": {"sign", "return"}, "outline": {"approve", "return"}, "human_review": {"approve", "return"}, "gaps": {"continue", "add_materials"}, "needs_rerun": {"retry"}, "failed": {"retry"}}
	if gate == "signoff" && !reviewPassed {
		allowed[gate] = []string{"return"}
	}
	major, minor, _ := docreport.NextReleaseVersion(w.report.ReleaseMajor, w.report.ReleaseMinor, "major")
	minorMajor, minorNum, _ := docreport.NextReleaseVersion(w.report.ReleaseMajor, w.report.ReleaseMinor, "minor")
	targets := []map[string]string{}
	for _, d := range run.WorkflowSnapshot.Nodes {
		if d.ID == id {
			break
		}
		if slices.Contains([]string{"organize", "outline", "draft"}, d.ID) {
			targets = append(targets, map[string]string{"nodeId": d.ID, "name": d.Name})
		}
	}
	draftLabel := ""
	if draft, ok := v["draft"].(map[string]any); ok {
		draftLabel, _ = draft["label"].(string)
	}
	counts := map[string]int{}
	openFindings := 0
	for _, f := range findings {
		severity, _ := f["severity"].(string)
		counts[severity]++
		if f["status"] != "resolved" {
			openFindings++
		}
	}
	review := map[string]any{"findings": counts, "open": openFindings}
	if n := run.Nodes["review"]; n != nil {
		review["rounds"] = n.Attempt
		if n.GateResult != nil {
			review["decision"] = n.GateResult.Decision
		}
	}
	view["decision"] = map[string]any{"draftLabel": draftLabel, "reviewSummary": review, "id": fmt.Sprintf("%s-%s-%d", run.ID, id, n.Attempt), "nodeId": id, "gate": gate, "attempt": n.Attempt, "since": n.StartedAt, "reason": n.Activity, "allowed": allowed[gate], "returnTargets": targets, "draftRevisionId": w.report.LatestRevisionID, "stateVersion": w.report.StateVersion, "structureVersion": w.report.StructureVersion, "openComments": open, "nextReleaseLabel": map[string]string{"major": docreport.FormatReleaseLabel(major, minor), "minor": docreport.FormatReleaseLabel(minorMajor, minorNum)}}
	if gate == "needs_merge" {
		conflict, err := w.mergeEvidence(run)
		if err != nil {
			return err
		}
		view["decision"].(map[string]any)["merge"] = conflict
	}

	return nil
}

// ReportReviewNeedsMerge is a read-only admission check. It runs before the
// review executor receives the draft, including on retries after review rework.
func (r *DocReportsRepo) ReportReviewNeedsMerge(ctx context.Context, run domain.Run) (bool, error) {
	var merge bool
	err := r.withRunDraft(ctx, run, func(w *reportWorkspace, art domain.Artifact) error {
		if w.ingested(art) {
			return nil
		}
		_, status, err := w.draftBase(run, art, &reportDraftOutput{})
		merge = status == "needs_merge"
		return err
	})
	return merge, err
}

func (r *DocReportsRepo) withRunDraft(ctx context.Context, run domain.Run, f func(*reportWorkspace, domain.Artifact) error) error {
	ref := run.WorkflowSnapshot.ReportContext
	if ref == nil {
		return drError(409, "invalid_state")
	}
	return r.DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := r.projects.lockProjectInTx(tx, ref.ProjectID); err != nil {
			return err
		}
		var p reportPipeline
		if err := r.locking(tx).Where("project_id=? AND report_id=? AND run_id=? AND context_snapshot_id=?", ref.ProjectID, ref.ReportID, run.ID, ref.SnapshotID).Take(&p).Error; err != nil {
			return err
		}
		w := reportWorkspace{tx: tx, pipeline: &p, actor: DocReportActor{ID: p.ResponsibleID}, runs: r.runs}
		if err := r.locking(tx).Where("project_id=? AND id=?", ref.ProjectID, ref.ReportID).Take(&w.report).Error; err != nil {
			return err
		}
		art, err := w.artifact(run, "draft", "draft")
		if err != nil {
			return err
		}
		return f(&w, art)
	})
}

// ReportReworkHandoff freezes the draft that was actually reviewed before a
// native reject resets its nodes. The next attempt must name this baseline.
func (r *DocReportsRepo) ReportReworkHandoff(ctx context.Context, run domain.Run) ([]byte, error) {
	var raw []byte
	err := r.withRunDraft(ctx, run, func(w *reportWorkspace, art domain.Artifact) error {
		p := w.pipeline
		var err error
		w.project, err = r.projects.projectWithMembersInTx(w.tx, p.ProjectID)
		if err != nil {
			return err
		}
		if w.project.ArchivedAt != nil || !w.project.HasMember(p.ResponsibleID) {
			return drError(409, "responsible_user_invalid")
		}
		if w.report.State != "drafting" {
			return drError(409, "draft_frozen")
		}
		if err = w.loadProjectRoles(); err != nil {
			return err
		}
		if err = w.loadParticipants(); err != nil {
			return err
		}
		if w.project.OwnerID != p.ResponsibleID && !w.assigned(p.ResponsibleID, "writer") {
			return drError(409, "responsible_user_invalid")
		}
		next, err := w.ingestDraft(run, art)
		if err != nil {
			return err
		}
		if next != "" {
			return drError(409, next)
		}
		rows, err := w.sections()
		if err != nil {
			return err
		}
		raw, err = json.Marshal(map[string]any{"contextSnapshotId": p.ContextSnapshotID, "baseRevisionId": w.report.LatestRevisionID, "baseStructureVersion": w.report.StructureVersion, "sections": rows})
		return err
	})
	return raw, err
}
