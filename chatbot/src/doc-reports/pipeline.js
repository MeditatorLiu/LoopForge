// AI report pipeline client. Contract: docs/api/doc-report-pipeline.md.
// The browser never produces AI content: drafts, findings and revisions are
// read back from the server. Writes carry one idempotency key per intent.
import { api, reportPath, spacePath } from "./http";
import { newUUID } from "./ids";

export const pipelinePath = (id) => reportPath(id) + "/pipeline";
export const livePath = (id) => reportPath(id) + "/live";

const intents = new Map();
export function intentKey(parts) {
  const key = JSON.stringify(parts);
  if (!intents.has(key)) intents.set(key, newUUID());
  return { key, id: intents.get(key) };
}
export async function once(parts, path, body, method = "POST") {
  const intent = intentKey(parts);
  const value = await api(path, method, {
    ...body,
    idempotencyKey: intent.id,
  });
  intents.delete(intent.key);
  return value;
}
export const forgetIntents = () => intents.clear();

export const readiness = (projectId, signal) =>
  api(spacePath(projectId) + "/ai-readiness", "GET", undefined, signal);
export const aiConfig = (projectId, signal) =>
  api(spacePath(projectId) + "/ai-config", "GET", undefined, signal);
export const decisions = (projectId, signal) =>
  api(spacePath(projectId) + "/decisions", "GET", undefined, signal);
export const loadPipeline = (id, signal) =>
  api(pipelinePath(id), "GET", undefined, signal);

const runParts = (view) => [
  view.pipeline.reportId,
  view.pipeline.runId,
  view.pipeline.runRevision,
];

export const control = (view, op, extra = {}) =>
  once(
    [...runParts(view), op, extra],
    pipelinePath(view.pipeline.reportId) + "/" + op,
    {
      expectedRunRevision: view.pipeline.runRevision,
      expectedRowVersion: view.pipeline.rowVersion,
      ...extra,
    },
  );

export function decide(view, action, extra = {}) {
  const d = view.decision;
  return once(
    [...runParts(view), "decide", d.id, action, extra],
    pipelinePath(view.pipeline.reportId) + "/decide",
    {
      decisionId: d.id,
      gate: d.gate,
      action,
      expectedRunRevision: view.pipeline.runRevision,
      expectedRowVersion: view.pipeline.rowVersion,
      ...extra,
    },
  );
}

export function sign(view, { bump, note }) {
  const d = view.decision;
  return once(
    [...runParts(view), "sign", d.draftRevisionId, bump, note],
    reportPath(view.pipeline.reportId) + "/actions/sign",
    {
      expectedDraftRevisionId: d.draftRevisionId,
      expectedStateVersion: d.stateVersion,
      expectedStructureVersion: d.structureVersion,
      expectedOpenComments: d.openComments,
      expectedRunRevision: view.pipeline.runRevision,
      bump,
      note,
    },
  );
}

// The frozen sign-off a finishing pipeline still has to close, or null when
// the server did not send a complete one. Only these two values are sent
// back; a retry is never a second sign-off.
export function signoffRecovery(view) {
  const r = view?.pipeline?.signoffRecovery;
  if (!r || typeof r !== "object") return null;
  const releaseId = typeof r.releaseId === "string" ? r.releaseId.trim() : "";
  const decisionEventId = r.decisionEventId;
  if (!releaseId || !Number.isSafeInteger(decisionEventId)) return null;
  const at = Date.parse(r.retryAt);
  return {
    releaseId,
    decisionEventId,
    retryAt: Number.isFinite(at) ? at : null,
    key: view.pipeline.reportId + "/" + releaseId + "/" + decisionEventId,
  };
}

// POST …/pipeline/retry-signoff replies with a bare PipelineView. The
// request is idempotent on the server for the same decision.
export function retrySignoff(view) {
  const r = signoffRecovery(view);
  if (!r) return Promise.reject(new Error("missing signoff recovery"));
  return api(pipelinePath(view.pipeline.reportId) + "/retry-signoff", "POST", {
    releaseId: r.releaseId,
    decisionEventId: r.decisionEventId,
  });
}

export function refreshContext(
  view,
  { add = [], remove = [], rerunFrom, note },
) {
  return once(
    [
      ...runParts(view),
      "context",
      view.pipeline.contextSnapshot?.id,
      add,
      remove,
      rerunFrom,
    ],
    pipelinePath(view.pipeline.reportId) + "/context",
    {
      baseSnapshotId: view.pipeline.contextSnapshot?.id,
      add,
      remove,
      rerunFrom,
      note,
      expectedRunRevision: view.pipeline.runRevision,
    },
  );
}

export const createTask = (projectId, body, draftKey) =>
  once(["task", projectId, draftKey], spacePath(projectId) + "/tasks", body);

// The server fingerprints the whole request, so the key covers every field:
// a retry after a failure reuses it, a changed choice gets a new one.
export const convertReport = (report, body) => {
  const request = {
    ...body,
    materialIds: [...(body.materialIds || [])].sort(),
    signerIds: [...(body.signerIds || [])].sort((a, b) => a - b),
    expectedStateVersion: report.stateVersion,
    expectedStructureVersion: report.structureVersion,
  };
  return once(
    ["convert", report.id, request],
    pipelinePath(report.id),
    request,
  );
};

// What a person should do after a conversion request fails. Messages name the
// field to fix in this form rather than the manual-review wording.
export function conversionError(error, t) {
  const code = error?.code;
  const status = error?.status;
  if (status === 401 || code === "authentication_required")
    return {
      kind: "session",
      text: t(
        "登录已失效。正在前往登录页，重新登录后请回到此报告再次提交；报告和版本没有变化。",
        "Your session expired. You are being taken to sign in; return to this report and submit again. Nothing was changed.",
      ),
    };
  const known = {
    materials_required: [
      "请至少选择一份交给 AI 的资料。",
      "Select at least one piece of material for the AI.",
      "materials",
    ],
    participants_required: ["请选择一名签发人。", "Choose a signer.", "signer"],
    invalid_participant: [
      "所选成员没有签发资格。请重新选择，或请管理员在设置中授予签发资格。",
      "That member cannot sign. Choose another, or ask an administrator to grant the signer role.",
      "signer",
    ],
    self_signoff_forbidden: [
      "不能选择自己作为签发人，请选择另一名具备签发资格的成员。",
      "You cannot sign your own task. Choose another member with the signer role.",
      "signer",
    ],
    invalid_task: [
      "请填写这次修订的目标。",
      "Describe the goal of this revision.",
      "goal",
    ],
    manual_review_in_progress: [
      "报告正在人工送审中。请先完成校审或撤回送审，再交给 AI。",
      "A manual review is in progress. Finish or withdraw it before handing the report to AI.",
      "",
    ],
    pipeline_exists: [
      "此报告已在 AI 流程中，正在打开任务。",
      "This report already has an AI task; opening it.",
      "exists",
    ],
    state_conflict: [
      "报告状态刚有变化，已重新读取。请核对底稿后再提交。",
      "The report changed. It has been reloaded; check the base and submit again.",
      "reload",
    ],
    structure_conflict: [
      "章节结构刚有变化，已重新读取。请核对底稿后再提交。",
      "The section structure changed. It has been reloaded; check and submit again.",
      "reload",
    ],
    draft_changed: [
      "有人刚保存了新修订，已重新读取。请核对新的底稿后再提交。",
      "Someone saved a newer revision. It has been reloaded; check the new base and submit again.",
      "reload",
    ],
    idempotency_mismatch: [
      "提交内容与上一次不一致，请重新提交。",
      "This differs from the previous attempt. Submit again.",
      "",
    ],
  }[code];
  if (known) return { kind: known[2] || "other", text: t(known[0], known[1]) };
  return {
    kind: "other",
    text:
      error?.message ||
      t("提交失败，请稍后重试。", "Submission failed. Try again later."),
  };
}

// ---- status vocabulary ----------------------------------------------------
// tone: run | wait | bad | ok | idle. Tones map to Harness state colors only.
export const statusMeta = {
  ready: { tone: "idle", icon: "play", zh: "待开始", en: "Ready" },
  blocked_no_ai: {
    tone: "bad",
    icon: "server-unavailable",
    zh: "AI 不可用",
    en: "AI unavailable",
  },
  dispatch_failed: {
    tone: "bad",
    icon: "alert",
    zh: "派发失败",
    en: "Dispatch failed",
  },
  running: { tone: "run", icon: "run-live", zh: "AI 进行中", en: "AI working" },
  awaiting_gaps: {
    tone: "wait",
    icon: "pending-approval",
    zh: "待决定：缺资料",
    en: "Decision: missing material",
  },
  awaiting_outline: {
    tone: "wait",
    icon: "pending-approval",
    zh: "待确认提纲",
    en: "Confirm outline",
  },
  awaiting_human_review: {
    tone: "wait",
    icon: "pending-review",
    zh: "待人工校审",
    en: "Awaiting human review",
  },
  needs_rerun: {
    tone: "bad",
    icon: "warning",
    zh: "需要重新运行",
    en: "Rerun needed",
  },
  needs_merge: {
    tone: "wait",
    icon: "branch",
    zh: "需合并修改",
    en: "Merge needed",
  },
  awaiting_signoff: {
    tone: "wait",
    icon: "gate",
    zh: "待签发",
    en: "Ready to sign",
  },
  paused: { tone: "idle", icon: "stop", zh: "已暂停", en: "Paused" },
  failed: { tone: "bad", icon: "alert", zh: "失败", en: "Failed" },
  signed_pending_run: {
    tone: "ok",
    icon: "check",
    zh: "已签发 · 收尾中",
    en: "Signed · finishing",
  },
  released: { tone: "ok", icon: "check", zh: "已发布", en: "Released" },
  cancelled: { tone: "idle", icon: "close", zh: "已取消", en: "Cancelled" },
};
export const describeStatus = (status, t) => {
  const meta = statusMeta[status] || {
    tone: "idle",
    icon: "dot",
    zh: status,
    en: status,
  };
  return { ...meta, label: t(meta.zh, meta.en) };
};

export const nodeStatusMeta = {
  succeeded: { tone: "ok", icon: "check", zh: "已完成", en: "Done" },
  running: { tone: "run", icon: "spinner", zh: "进行中", en: "Running" },
  queued: { tone: "idle", icon: "queue", zh: "排队中", en: "Queued" },
  pending: { tone: "idle", icon: "circle", zh: "未开始", en: "Not started" },
  waiting_approval: {
    tone: "wait",
    icon: "pending-approval",
    zh: "等待人决定",
    en: "Waiting for a person",
  },
  failed: { tone: "bad", icon: "alert", zh: "失败", en: "Failed" },
  paused: { tone: "idle", icon: "stop", zh: "已暂停", en: "Paused" },
  cancelled: { tone: "idle", icon: "close", zh: "已取消", en: "Cancelled" },
  skipped: { tone: "idle", icon: "skip", zh: "已跳过", en: "Skipped" },
};
export const describeNode = (status, t) => {
  const meta = nodeStatusMeta[status] || nodeStatusMeta.pending;
  return { ...meta, label: t(meta.zh, meta.en) };
};

// Known LOOP node ids get interface names in both languages; any other node
// keeps the name the server sent.
export const nodeName = {
  organize: ["资料整理", "Organize"],
  gaps_check: ["缺项检查", "Gap check"],
  outline: ["提纲", "Outline"],
  outline_gate: ["提纲确认", "Outline check"],
  draft: ["成稿", "Draft"],
  cite_check: ["引用核对", "Citation check"],
  review: ["独立校审", "Independent review"],
  human_review: ["人工校审", "Human review"],
  signoff: ["签发", "Sign-off"],
};
export const nameOf = (node, t) =>
  nodeName[node?.id] ? t(...nodeName[node.id]) : node?.name || node?.id || "";
export const executorLabel = (executor, t) =>
  !executor
    ? ""
    : executor.isTestRelay
      ? t("测试中继（非模型）", "Test relay (not a model)")
      : executor.label || executor.executorId || "";

export const nodeRole = {
  organize: ["整理资料，判断缺项", "Organize material and find gaps"],
  gaps_check: ["核对缺项是否阻塞", "Check whether gaps block writing"],
  outline: ["拟定提纲", "Draft the outline"],
  outline_gate: ["人确认提纲", "A person confirms the outline"],
  draft: ["撰写整稿与修订", "Write and revise the full draft"],
  cite_check: ["核对引用与结构", "Check citations and structure"],
  review: ["独立校审依据与缺项", "Independent evidence review"],
  human_review: ["人工校审", "Human review"],
  signoff: ["人签发正式版", "A person signs the release"],
};

// Which gate this view is waiting on, and whether the actor may act on it.
export function gateActions(view) {
  const d = view?.decision,
    caps = view?.caps || {};
  if (!d) return [];
  const can = {
    gaps: caps.decideGaps,
    outline: caps.decideOutline,
    human_review: caps.decideHumanReview,
    needs_merge: caps.merge || caps.retry,
    needs_rerun: caps.retry,
    failed: caps.retry,
    signoff: caps.sign || caps.returnTo,
  }[d.gate];
  if (!can) return [];
  // Each action still needs its own capability; the server's list says what
  // exists, caps say whether this person may use it.
  return (d.allowed || []).filter((a) =>
    a === "sign"
      ? caps.sign
      : a === "return"
        ? caps.returnTo || d.gate !== "signoff"
        : a === "retry" || a === "rerun"
          ? caps.retry
          : a === "merge_ai" || a === "merge_choose"
            ? caps.merge
            : true,
  );
}

// ---- findings ---------------------------------------------------------------
export function severityRank(s) {
  return { blocker: 0, major: 1, minor: 2 }[s] ?? 3;
}
export function groupFindings(findings = []) {
  const open = findings.filter(
    (f) => f.status !== "resolved" && f.status !== "dismissed",
  );
  const done = findings.filter((f) => !open.includes(f));
  const sort = (rows) =>
    [...rows].sort(
      (a, b) =>
        severityRank(a.severity) - severityRank(b.severity) ||
        (a.id || "").localeCompare(b.id || ""),
    );
  return { open: sort(open), done: sort(done) };
}

// ---- live cursor ------------------------------------------------------------
// Views are ordered per run: a new run starts from a low revision and must
// never be discarded because the previous run had reached a higher one.
export function newerView(current, next) {
  if (!next?.pipeline) return false;
  if (!current?.pipeline) return true;
  const a = current.pipeline,
    b = next.pipeline;
  if (a.runId !== b.runId) return true;
  if ((b.runRevision ?? 0) !== (a.runRevision ?? 0))
    return (b.runRevision ?? 0) > (a.runRevision ?? 0);
  return (b.rowVersion ?? 0) >= (a.rowVersion ?? 0);
}

export function liveQuery(cursor) {
  const q = new URLSearchParams();
  if (cursor.after) q.set("after", String(cursor.after));
  if (cursor.runId) {
    q.set("runId", cursor.runId);
    q.set("runRevision", String(cursor.runRevision || 0));
  }
  const s = q.toString();
  return s ? "?" + s : "";
}

export function relativeTime(iso, t, now = Date.now()) {
  if (!iso) return "";
  const ms = now - new Date(iso).getTime();
  if (!Number.isFinite(ms)) return "";
  const min = Math.round(ms / 60000);
  if (min < 1) return t("刚刚", "just now");
  if (min < 60) return t(min + " 分钟前", min + " min ago");
  const h = Math.round(min / 60);
  if (h < 24) return t(h + " 小时前", h + " h ago");
  return new Date(iso).toLocaleDateString();
}
export function duration(ms, t) {
  if (!ms && ms !== 0) return "";
  const s = Math.round(ms / 1000);
  if (s < 60) return t(s + " 秒", s + "s");
  const m = Math.round(s / 60);
  return m < 60
    ? t(m + " 分", m + "m")
    : t(
        Math.floor(m / 60) + " 时 " + (m % 60) + " 分",
        Math.floor(m / 60) + "h " + (m % 60) + "m",
      );
}

// What the shown draft can truthfully say about itself. Every part comes from
// the draft's own metadata; a missing field yields no claim, never the
// pipeline's current context or executor as a guess.
export function draftOrigin(draft, pipeline, t) {
  if (!draft) return null;
  const seq = Number(draft.contextSnapshotSeq);
  const known = Number.isInteger(seq) && seq > 0;
  const attempt = Number(draft.attempt);
  const kind =
    draft.kind === "ai_draft"
      ? attempt > 0
        ? t("AI 第 " + attempt + " 稿", "AI draft " + attempt)
        : t("AI 稿", "AI draft")
      : draft.kind === "edit"
        ? t("人工修改稿", "Human edit")
        : draft.kind === "reviewer_edit"
          ? t("校审人修改稿", "Reviewer edit")
          : draft.kind === "submission"
            ? t("人工送审稿", "Manual submission")
            : "";
  const executor =
    draft.kind === "ai_draft" && (draft.isTestRelay || draft.executorLabel)
      ? executorLabel(
          { isTestRelay: draft.isTestRelay, label: draft.executorLabel },
          t,
        )
      : "";
  const current = pipeline?.contextSnapshot;
  const stale =
    !!draft.contextSnapshotId &&
    !!current?.id &&
    draft.contextSnapshotId !== current.id;
  return {
    label: typeof draft.label === "string" ? draft.label : "",
    kind,
    executor,
    context: known ? t("基于上下文 C" + seq, "Context C" + seq) : "",
    stale: stale
      ? t(
          "此稿基于" +
            (known ? " C" + seq : "较早的上下文") +
            "；当前上下文为 C" +
            current.seq +
            "，AI 交回新稿后会替换。",
          "This draft is based on " +
            (known ? "C" + seq : "an earlier context") +
            "; the current context is C" +
            current.seq +
            ". It is replaced when the AI returns a new draft.",
        )
      : "",
    ingestedAt: draft.ingestedAt || "",
  };
}

// Sign-off wording from server fields only. A missing label is described,
// never printed as "undefined" and never invented.
export function signoffText(decision, bump, t) {
  const raw = decision?.nextReleaseLabel?.[bump];
  const target = typeof raw === "string" && raw.trim() ? raw.trim() : "";
  const kind =
    bump === "minor" ? t("小版本", "minor release") : t("正式版", "release");
  const draft =
    typeof decision?.draftLabel === "string" && decision.draftLabel.trim()
      ? decision.draftLabel.trim()
      : "";
  const what = draft || t("当前整稿", "The current draft");
  return {
    target,
    option: target ? kind + " " + target : kind,
    button: target
      ? t("签发 " + target, "Sign " + target)
      : t("签发" + kind, "Sign " + kind),
    title: target
      ? t("签发 " + target + "？", "Sign " + target + "?")
      : t("签发" + kind + "？", "Sign " + kind + "?"),
    message: target
      ? t(
          "签发后 " +
            what +
            " 冻结为正式版本 " +
            target +
            "，引用和导出不再随草稿变化。",
          what +
            " will be frozen as " +
            target +
            ". Citations and exports will no longer follow the draft.",
        )
      : t(
          "签发后" +
            what +
            "冻结为新的" +
            kind +
            "（版本号由服务器分配），引用和导出不再随草稿变化。",
          what +
            " will be frozen as a new " +
            kind +
            " (numbered by the server). Citations and exports will no longer follow the draft.",
        ),
    draft,
    // Without the revision id the server cannot check what is being signed.
    ready:
      typeof decision?.draftRevisionId === "string" &&
      decision.draftRevisionId !== "",
  };
}

// Normalize any server reply into the PipelineView for this report.
// Control actions reply with the view itself; sign-off replies with
// {pipeline: PipelineView, release, report, decisionEventId}. Anything else,
// or a view for another report, yields null so callers re-read instead of
// rendering a partial object (which once produced /doc-reports/undefined/…).
export function viewFrom(value, reportId) {
  const candidates = [value, value?.pipeline];
  for (const v of candidates) {
    const p = v?.pipeline;
    if (
      p &&
      typeof p === "object" &&
      typeof p.reportId === "string" &&
      p.reportId !== "" &&
      (!reportId || p.reportId === reportId) &&
      Array.isArray(v.nodes)
    )
      return v;
  }
  return null;
}
