// LF_DOC_REPORTS_FIXTURE — development-only sample data. Never imported by the
// production entry (guarded by tests/doc-reports-fixture-isolation.test.js).
// All content is synthetic drill material (fictional 澄湾河段); not evidence.

const T0 = Date.now();
const at = (min) => new Date(T0 - min * 60000).toISOString();

export const users = [
  { userId: 11, name: "林工" },
  { userId: 12, name: "宋工" },
  { userId: 13, name: "王工" },
  { userId: 14, name: "只读成员" },
];

export const space = {
  projectId: "p-river",
  name: "澄湾河段演练项目",
  actorId: 11,
  rowVersion: 4,
  enabled: true,
  settings: {
    aiEnabled: true,
    allowSharedKnowledge: true,
    allowSelfReview: false,
  },
  members: users,
  roles: [
    { projectId: "p-river", userId: 11, role: "writer" },
    { projectId: "p-river", userId: 12, role: "reviewer" },
    { projectId: "p-river", userId: 13, role: "signer" },
    { projectId: "p-river", userId: 12, role: "signer" },
  ],
  releases: [],
  caps: {
    member: true,
    admin: true,
    interactive: true,
    writerRole: true,
    signerRole: false,
  },
  allowedActions: [
    "create",
    "configure",
    "roles",
    "upload",
    "delete_material",
    "bind",
    "approve_binding",
    "revoke_binding",
  ],
};

export const materials = [
  {
    id: "mat_a",
    name: "采样记录.txt",
    size: 2210,
    uploadedBy: 11,
    textStatus: "ok",
    createdAt: at(300),
  },
  {
    id: "mat_b",
    name: "交接记录.txt",
    size: 1980,
    uploadedBy: 11,
    textStatus: "ok",
    createdAt: at(300),
  },
  {
    id: "mat_g",
    name: "编校约定.txt",
    size: 860,
    uploadedBy: 12,
    textStatus: "ok",
    createdAt: at(400),
  },
  {
    id: "mat_c",
    name: "补测交接单.txt",
    size: 640,
    uploadedBy: 11,
    textStatus: "ok",
    createdAt: at(5),
  },
];

const exec = (relay) =>
  relay
    ? {
        executorId: "relay-test",
        label: "测试中继（非模型）",
        isTestRelay: true,
        credentialSubject: null,
        runner: null,
      }
    : null;

export function readiness(kind) {
  if (kind === "ready")
    return {
      ready: true,
      checkedAt: at(0),
      requireMaterials: true,
      executors: {
        writer: {
          executorId: "codex",
          label: "Codex",
          isTestRelay: false,
          ready: true,
          credentialSubject: { userId: 11, name: "林工" },
          runner: { id: "runner-01", name: "runner-01", online: true },
        },
        reviewer: {
          executorId: "claude-code",
          label: "Claude Code",
          isTestRelay: false,
          ready: true,
          credentialSubject: { userId: 11, name: "林工" },
          runner: { id: "runner-01", name: "runner-01", online: true },
        },
      },
      budget: { dailyTokenLimit: 200000, usedToday: 0 },
      blockers: [],
    };
  return {
    ready: false,
    checkedAt: at(0),
    requireMaterials: true,
    executors: {
      writer: {
        executorId: "codex",
        label: "Codex",
        isTestRelay: false,
        ready: false,
        credentialSubject: { userId: 11, name: "林工" },
        runner: null,
      },
      reviewer: {
        executorId: "claude-code",
        label: "Claude Code",
        isTestRelay: false,
        ready: false,
        credentialSubject: { userId: 11, name: "林工" },
        runner: null,
      },
    },
    budget: { dailyTokenLimit: 200000, usedToday: 0 },
    blockers: [
      {
        code: "credential_missing",
        role: "writer",
        message: "负责人尚未保存 Codex 凭据",
        ownerRole: "responsible",
        fixHref: "#/settings",
      },
      {
        code: "runner_offline",
        role: "reviewer",
        message: "尚未绑定可用的执行机器",
        ownerRole: "responsible",
        fixHref: "#/settings",
      },
    ],
  };
}

const body1 =
  "本月三个断面共采集 90 份[[cite:mat_a_1]]，首批全部签收[[cite:mat_b_1]]。\n\n〔待补：下游断面签收时间〕";
const body2 =
  "本月三个断面共采集 45 份[[cite:mat_a_1]]：上游 12 份、中游 18 份、下游 15 份。首批签收 45 份，与采集的是同一批[[cite:mat_b_1]]，不重复计数。\n\n〔待补：下游断面签收时间〕";
const body3 =
  "按批次和单位核对，采集与签收逐项对应[[cite:mat_g_1]]。交接链条完整，无缺失批次[[cite:mat_b_1]]。";

export const sectionsV1 = [
  { sectionId: "sec_a", heading: "一、监测概况", body: body1, version: 3 },
  { sectionId: "sec_b", heading: "二、交叉复核", body: body3, version: 2 },
];
export const sectionsV2 = [
  { sectionId: "sec_a", heading: "一、监测概况", body: body2, version: 4 },
  { sectionId: "sec_b", heading: "二、交叉复核", body: body3, version: 2 },
];

const renderBody = (text) =>
  text
    .split("\n\n")
    .map((p, i) => {
      let n = 0;
      return (
        "<p>" +
        p.replace(
          /\[\[cite:([^\]]+)\]\]/g,
          () => '<button data-source-number="' + ++n + '">[' + n + "]</button>",
        ) +
        "</p>"
      );
    })
    .join("");

export function draftSnapshot(sections) {
  return {
    projectId: "p-river",
    title: "澄湾河段 11 月监测月报",
    label: "draft",
    sections: sections.map((s) => ({
      id: s.sectionId,
      heading: s.heading,
      body: s.body,
    })),
    rendered: sections.map((s) => renderBody(s.body)),
    sources: {
      sec_a: [
        { title: "采样记录.txt", ref: "mat_a", marker: "mat_a_1" },
        { title: "交接记录.txt", ref: "mat_b", marker: "mat_b_1" },
      ],
      sec_b: [
        { title: "编校约定.txt", ref: "mat_g", marker: "mat_g_1" },
        { title: "交接记录.txt", ref: "mat_b", marker: "mat_b_1" },
      ],
    },
  };
}

export const history = (released) => ({
  revisions: [
    {
      id: "rev_4",
      label: "rev-4",
      kind: "ai_draft",
      createdAt: at(30),
      provenance: {
        executorLabel: "测试中继（非模型）",
        isTestRelay: true,
        runId: "run_9f2a",
        nodeId: "draft",
        attempt: 1,
      },
    },
    {
      id: "rev_5",
      label: "rev-5",
      kind: "ai_draft",
      createdAt: at(12),
      provenance: {
        executorLabel: "测试中继（非模型）",
        isTestRelay: true,
        runId: "run_9f2a",
        nodeId: "draft",
        attempt: 2,
      },
    },
  ],
  releases: released
    ? [{ id: "rel_1", label: "v1", createdAt: at(2), releasedByName: "王工" }]
    : [],
});

export const diff = {
  from: "rev-4",
  to: "rev-5",
  files: [
    {
      assetName: "一、监测概况",
      lines: [
        ["del", "本月三个断面共采集 90 份，首批全部签收。"],
        [
          "add",
          "本月三个断面共采集 45 份：上游 12 份、中游 18 份、下游 15 份。",
        ],
        ["add", "首批签收 45 份，与采集的是同一批，不重复计数。"],
        ["ctx", "〔待补：下游断面签收时间〕"],
      ],
    },
  ],
  moved: [],
};

const snapshotItems = (seq) => [
  { kind: "brief", id: "brief", title: "目标与范围", sha256: "b1", bytes: 312 },
  {
    kind: "material",
    id: "mat_a",
    title: "采样记录.txt",
    sha256: "a1",
    bytes: 2210,
    authorization: { source: "project_material" },
  },
  {
    kind: "material",
    id: "mat_b",
    title: "交接记录.txt",
    sha256: "a2",
    bytes: 1980,
    authorization: { source: "project_material" },
  },
  {
    kind: "glossary",
    id: "mat_g",
    title: "编校约定.txt",
    sha256: "a3",
    bytes: 860,
  },
  {
    kind: "knowledge",
    id: "kb_1:3",
    title: "演练编校资料 · 第 3 段",
    sha256: "k1",
    bytes: 1500,
    authorization: {
      bindingId: "kb_1",
      approvedBy: { userId: 12, name: "宋工" },
      approvedAt: at(1400),
    },
  },
  ...(seq > 1
    ? [
        {
          kind: "decision",
          id: "evt_88",
          title: "按现有资料继续，标注下游签收时间待补",
          sha256: "d1",
          bytes: 96,
        },
      ]
    : []),
];

const NODES = [
  ["organize", "资料整理", "agent"],
  ["gaps_check", "缺项检查", "script"],
  ["outline", "提纲", "agent"],
  ["draft", "成稿", "agent"],
  ["cite_check", "引用核对", "script"],
  ["review", "独立校审", "agent"],
  ["signoff", "签发", "approval"],
];

function nodes(states, relay) {
  return NODES.map(([id, name, kind]) => {
    const st = states[id] || { status: "pending" };
    return {
      id,
      name,
      kind,
      attempt: st.attempt || (st.status === "pending" ? 0 : 1),
      maxAttempts: 2,
      reworkCount: st.reworkCount || 0,
      maxReworks: id === "draft" ? 2 : 0,
      status: st.status,
      durationMs: st.durationMs,
      summary: st.summary || "",
      activity: st.activity || "",
      gateDecision: st.gateDecision || null,
      error: st.error || null,
      executor:
        kind === "agent"
          ? {
              label: relay
                ? "测试中继（非模型）"
                : id === "review"
                  ? "Claude Code"
                  : "Codex",
              isTestRelay: relay,
            }
          : null,
    };
  });
}

const findingF2 = (status) => ({
  id: "F2",
  round: 1,
  attempt: 1,
  severity: "major",
  sectionKey: "s1",
  sectionId: "sec_a",
  heading: "一、监测概况",
  quote: "本月三个断面共采集 90 份",
  problem: "首批采集与签收是同一批，被重复计数。",
  evidence: [
    {
      source: "mat_b_1",
      title: "交接记录.txt",
      excerpt: "首批签收 45 份，与采集的是同一批",
    },
  ],
  suggestion: "改为 45 份，并分列采集数与签收数。",
  status,
  resolvedIn: status === "resolved" ? "rev-5" : "",
});
const findingF3 = {
  id: "F3",
  round: 2,
  attempt: 2,
  severity: "minor",
  sectionKey: "s1",
  sectionId: "sec_a",
  heading: "一、监测概况",
  quote: "〔待补：下游断面签收时间〕",
  problem: "签收时间仍缺，正文已标注待补，签发前请确认是否接受。",
  evidence: [
    {
      source: "mat_b_1",
      title: "交接记录.txt",
      excerpt: "下游批次签收单未注明时间",
    },
  ],
  suggestion: "保留待补标注，或补充签收单后修订。",
  status: "open",
};

const baseCaps = {
  view: true,
  start: false,
  pause: false,
  resume: false,
  cancel: false,
  retry: false,
  refreshContext: false,
  decideGaps: false,
  decideOutline: false,
  decideHumanReview: false,
  merge: false,
  edit: false,
  returnTo: false,
  sign: false,
  configure: false,
  convert: false,
};

export function pipelineView(scenario) {
  const relay = scenario !== "blocked";
  const executors = relay
    ? { writer: exec(true), reviewer: exec(true) }
    : {
        writer: {
          executorId: "codex",
          label: "Codex",
          isTestRelay: false,
          credentialSubject: { userId: 11, name: "林工" },
        },
        reviewer: {
          executorId: "claude-code",
          label: "Claude Code",
          isTestRelay: false,
          credentialSubject: { userId: 11, name: "林工" },
        },
      };
  const p = {
    reportId: "r-river",
    projectId: "p-river",
    projectName: "澄湾河段演练项目",
    issueId: "issue-42",
    issueNumber: 42,
    status: "running",
    statusSince: at(3),
    rowVersion: 5,
    runId: "run_9f2a",
    runRevision: 200,
    runStatus: "running",
    goal: {
      goal: "给调度科的月度监测结论，分列采集数与签收数，并注明出处。",
      scope: "三个断面；不含水质评价",
      audience: "调度科",
      deadline: "2026-12-05",
    },
    initiator: { userId: 11, name: "林工" },
    responsible: { userId: 11, name: "林工" },
    signers: [{ userId: 13, name: "王工" }],
    definition: {
      workflowId: "report-ai-first",
      sha256: "4be1",
      gates: { outline: false, humanReview: false },
    },
    contextSnapshot: {
      id: "ctx_1",
      seq: 1,
      sha256: "9a0c",
      createdAt: at(40),
      createdBy: { userId: 11, name: "林工" },
      itemCount: 5,
      bytes: 6862,
      items: snapshotItems(1),
    },
    pendingContextChanges: [],
    executors,
    blockers: [],
    blockedCode: "",
    origin: {
      kind: "main_bot",
      conversationId: "conv_31",
      conversationTitle: "11 月月报",
    },
    draft: null,
    latestReleaseLabel: "",
    usage: { tokens: 0 },
    startedAt: at(40),
    updatedAt: at(1),
  };
  let view = {
    pipeline: p,
    nodes: [],
    decision: null,
    findings: [],
    caps: { ...baseCaps },
    relay: { enabled: relay },
  };
  const done = (summary, extra = {}) => ({
    status: "succeeded",
    durationMs: 90000,
    summary,
    ...extra,
  });
  switch (scenario) {
    case "running":
      p.status = "running";
      view.nodes = nodes(
        {
          organize: done("整理 3 份资料，1 项非阻塞缺项"),
          gaps_check: done(""),
          outline: done("2 章：监测概况、交叉复核"),
          draft: {
            status: "running",
            activity: "正在写「一、监测概况」，核对采样与签收数量",
          },
        },
        relay,
      );
      view.caps = { ...baseCaps, pause: true, cancel: true };
      break;
    case "gaps":
      p.status = "awaiting_gaps";
      p.runStatus = "failed";
      view.nodes = nodes(
        {
          organize: done("整理 2 份资料，1 项阻塞缺项"),
          gaps_check: {
            status: "failed",
            error: { code: "gaps_blocking", message: "存在 1 项阻塞缺项" },
          },
        },
        relay,
      );
      view.decision = {
        id: "dec_gaps_1",
        gate: "gaps",
        nodeId: "gaps_check",
        attempt: 1,
        since: at(4),
        reason: "资料整理发现下游断面没有签收记录，结论无法分列签收数。",
        actionRequired:
          "补充下游断面签收资料，或确认按现有资料继续并在正文标注待补。",
        gaps: [
          {
            item: "下游断面签收记录",
            why: "结论要求分列采集数与签收数",
            blocking: true,
          },
          { item: "下游签收时间", why: "交接链条需注明时点", blocking: false },
        ],
        allowed: ["continue", "cancel"],
        returnTargets: [],
      };
      p.pendingContextChanges = [
        {
          kind: "material_added",
          id: "mat_c",
          title: "补测交接单.txt",
          at: at(2),
          by: { userId: 11, name: "林工" },
        },
      ];
      view.caps = {
        ...baseCaps,
        decideGaps: true,
        refreshContext: true,
        cancel: true,
        edit: false,
      };
      break;
    case "failed":
      p.status = "failed";
      p.runStatus = "failed";
      view.nodes = nodes(
        {
          organize: done("整理 3 份资料"),
          gaps_check: done(""),
          outline: done("2 章"),
          draft: {
            status: "failed",
            attempt: 2,
            error: {
              code: "node_timeout",
              message: "执行超时（30 分钟），未收到成稿",
            },
          },
        },
        relay,
      );
      view.decision = {
        id: "dec_fail_1",
        gate: "failed",
        nodeId: "draft",
        attempt: 2,
        since: at(6),
        reason: "成稿第 2 次尝试超时，未产出 report/draft.json。",
        actionRequired: "",
        allowed: ["retry", "return", "cancel"],
        returnTargets: [
          { nodeId: "organize", name: "资料整理" },
          { nodeId: "outline", name: "提纲" },
        ],
      };
      view.caps = {
        ...baseCaps,
        retry: true,
        returnTo: true,
        cancel: true,
        edit: true,
        refreshContext: true,
      };
      p.draft = {
        revisionId: "rev_4",
        label: "rev-4",
        kind: "ai_draft",
        attempt: 1,
        ingestedAt: at(30),
        structureVersion: 3,
        // Written from C1; the task has since moved to C2 (stale origin).
        contextSnapshotId: "ctx_1",
        contextSnapshotSeq: 1,
      };
      view.findings = [findingF2("open")];
      break;
    case "needs_merge":
      p.status = "needs_merge";
      view.nodes = nodes(
        {
          organize: done(""),
          gaps_check: done(""),
          outline: done(""),
          draft: done("", { attempt: 2, reworkCount: 1 }),
          cite_check: done(""),
          review: { status: "running", attempt: 2 },
        },
        relay,
      );
      p.draft = {
        revisionId: "rev_5",
        label: "rev-5",
        kind: "reviewer_edit",
        attempt: 2,
        ingestedAt: at(8),
        structureVersion: 3,
      };
      view.decision = {
        id: "dec_merge_1",
        gate: "needs_merge",
        nodeId: "draft",
        attempt: 2,
        since: at(3),
        reason:
          "AI 第 2 稿基于 rev-4，而王工在暂停期间修改了「一、监测概况」（rev-5）。",
        allowed: ["merge_ai", "merge_choose"],
        returnTargets: [],
        merge: {
          sections: [
            {
              sectionId: "sec_a",
              heading: "一、监测概况",
              current: body2,
              ai: body1,
            },
          ],
          baseRevisionId: "rev_4",
          currentRevisionId: "rev_5",
        },
      };
      view.caps = { ...baseCaps, merge: true, edit: true };
      break;
    case "blocked":
      p.status = "blocked_no_ai";
      p.runId = "";
      p.runRevision = 0;
      p.blockers = readiness("blocked").blockers;
      view.nodes = nodes({}, false);
      view.caps = { ...baseCaps, start: true, cancel: true };
      break;
    case "released":
      p.status = "released";
      p.latestReleaseLabel = "v1";
      p.draft = {
        revisionId: "rev_5",
        label: "rev-5",
        kind: "ai_draft",
        attempt: 2,
        ingestedAt: at(12),
        structureVersion: 3,
        contextSnapshotId: "ctx_2",
        contextSnapshotSeq: 2,
      };
      view.nodes = nodes(
        Object.fromEntries(NODES.map(([id]) => [id, done("")])),
        relay,
      );
      view.findings = [
        findingF2("resolved"),
        { ...findingF3, status: "resolved", resolvedIn: "v1" },
      ];
      view.caps = { ...baseCaps, start: true };
      break;
    case "signoff":
    case "relay":
    default:
      p.status = "awaiting_signoff";
      p.statusSince = at(2);
      p.runStatus = "waiting";
      p.runRevision = 433;
      p.draft = {
        revisionId: "rev_5",
        label: "rev-5",
        kind: "ai_draft",
        attempt: 2,
        ingestedAt: at(12),
        structureVersion: 3,
        contextSnapshotId: "ctx_2",
        contextSnapshotSeq: 2,
      };
      view.nodes = nodes(
        {
          organize: done("整理 3 份资料，1 项非阻塞缺项", {
            durationMs: 128000,
          }),
          gaps_check: done("无阻塞缺项", { durationMs: 2000 }),
          outline: done("2 章：监测概况、交叉复核", { durationMs: 64000 }),
          draft: done("依 F2 修订：首批 45 份，分列采集与签收", {
            attempt: 2,
            reworkCount: 1,
            durationMs: 380000,
          }),
          cite_check: done("6 处引用全部可解析", {
            attempt: 2,
            durationMs: 1500,
          }),
          review: done("数量与来源一致", {
            attempt: 2,
            durationMs: 150000,
            gateDecision: { decision: "pass", reason: "数量与来源一致" },
          }),
          signoff: { status: "waiting_approval" },
        },
        relay,
      );
      view.decision = {
        id: "dec_signoff_1",
        gate: "signoff",
        nodeId: "signoff",
        attempt: 1,
        since: at(2),
        reason: "整稿已通过独立校审（第 2 轮），引用核对通过。",
        actionRequired: "",
        allowed: ["sign", "return"],
        returnTargets: [
          { nodeId: "organize", name: "资料整理" },
          { nodeId: "outline", name: "提纲" },
          { nodeId: "draft", name: "成稿" },
        ],
        draftRevisionId: "rev_5",
        draftLabel: "rev-5",
        structureVersion: 3,
        stateVersion: 9,
        openComments: 0,
        nextReleaseLabel: { major: "v1", minor: "v0.1" },
        reviewSummary: {
          decision: "pass",
          rounds: 2,
          findings: { blocker: 0, major: 1, minor: 1 },
          open: 1,
        },
      };
      view.findings = [findingF2("resolved"), findingF3];
      view.caps = { ...baseCaps, sign: true, returnTo: true };
      p.pendingContextChanges = [
        {
          kind: "material_added",
          id: "mat_c",
          title: "补测交接单.txt",
          at: at(1),
          by: { userId: 11, name: "林工" },
        },
      ];
  }
  if (scenario !== "blocked" && scenario !== "running") {
    p.contextSnapshot = {
      ...p.contextSnapshot,
      id: "ctx_2",
      seq: 2,
      itemCount: 6,
      items: snapshotItems(2),
      createdAt: at(20),
    };
  }
  if (scenario === "running")
    p.executors = { writer: exec(true), reviewer: exec(true) };
  p.writing = scenario === "running";
  return view;
}

export function reportData(scenario) {
  const sections =
    scenario === "running" || scenario === "blocked"
      ? []
      : scenario === "failed"
        ? sectionsV1
        : sectionsV2;
  return {
    actorId: 11,
    report: {
      id: "r-river",
      projectId: "p-river",
      title: "澄湾河段 11 月监测月报",
      state: scenario === "released" ? "released" : "drafting",
      stateVersion: 9,
      structureVersion: 3,
      latestRevisionId: "rev_5",
      latestReleaseId: scenario === "released" ? "rel_1" : "",
      releaseMajor: scenario === "released" ? 1 : 0,
      releaseMinor: 0,
    },
    sections,
    participants: [
      { reportId: "r-river", userId: 11, role: "writer" },
      { reportId: "r-river", userId: 13, role: "signer" },
    ],
    caps: {
      member: true,
      admin: false,
      assignedWriter: true,
      assignedSigner: false,
      interactive: true,
    },
    allowedActions: ["edit", "comment"],
    openComments: 0,
    releases:
      scenario === "released"
        ? [
            {
              id: "rel_1",
              reportId: "r-river",
              label: "v1",
              title: "澄湾河段 11 月监测月报",
            },
          ]
        : [],
    latestRevision: { id: "rev_5", label: "rev-5", kind: "ai_draft" },
  };
}

export const projectReports = [
  {
    id: "r-river",
    title: "澄湾河段 11 月监测月报",
    state: "drafting",
    pipeline: {
      status: "awaiting_signoff",
      gate: "signoff",
      currentNodeId: "signoff",
      currentNodeName: "签发",
      updatedAt: at(2),
      isTestRelay: true,
    },
  },
  {
    id: "r-brief",
    title: "10 月复核简报",
    state: "drafting",
    pipeline: {
      status: "running",
      gate: "",
      currentNodeId: "review",
      currentNodeName: "独立校审",
      updatedAt: at(1),
      isTestRelay: true,
    },
  },
  {
    id: "r-q3",
    title: "三季度汇总（人工流程）",
    state: "released",
    pipeline: null,
  },
];
