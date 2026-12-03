import React from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Shell } from "../src/doc-reports/ui";
import * as P from "../src/doc-reports/pipeline";
import {
  changesRoute,
  parseRoute,
  reportRoute,
  sectionRoute,
} from "../src/doc-reports/route";
import { ReportPage, TaskView } from "../src/doc-reports/Task";
import { timeline } from "../src/doc-reports/TaskChanges";
import { TaskComposer } from "../src/doc-reports/Composer";
import { Project } from "../src/doc-reports/Project";
import { useReportLive } from "../src/doc-reports/useReportLive";
// Synthetic sample data shared with the dev preview. Tests may read it; the
// production entry never imports it (see doc-reports-fixture-isolation.test.js).
import * as fx from "../src/doc-reports/dev-fixtures/data";

const RP = "/api/doc-reports/r-river";
const SP = "/api/doc-report-spaces/p-river";
let routes, writes, shell;
class SilentSource {
  static all = [];
  constructor(url) {
    this.url = url;
    this.handlers = {};
    SilentSource.all.push(this);
  }
  addEventListener(type, fn) {
    (this.handlers[type] ||= []).push(fn);
  }
  emit(type, data) {
    for (const fn of this.handlers[type] || [])
      fn({ type, data: JSON.stringify(data) });
  }
  close() {
    this.closed = true;
  }
}

beforeEach(() => {
  P.forgetIntents();
  SilentSource.all = [];
  writes = [];
  shell = {
    user: () => ({ id: 11 }),
    route: () => "#/reports",
    t: (zh) => zh,
    navigate: vi.fn(),
    confirm: vi.fn(async () => true),
    guard: { current: null },
  };
  routes = {
    ["GET " + RP + "/revisions/draft"]: () =>
      Response.json(fx.draftSnapshot(fx.sectionsV2)),
    ["GET " + RP + "/revisions"]: () => Response.json(fx.history(false)),
    ["GET " + RP + "/diff"]: () => Response.json(fx.diff),
    ["GET " + RP]: () => Response.json(fx.reportData("signoff")),
    ["GET " + SP]: () => Response.json(fx.space),
    ["GET " + SP + "/materials"]: () => Response.json(fx.materials),
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path, opts = {}) => {
      const method = opts.method || "GET";
      const key = method + " " + path.split("?")[0];
      const body = opts.body ? JSON.parse(opts.body) : undefined;
      if (method !== "GET") writes.push({ key, body });
      const handler = routes[key];
      if (handler) return handler(body);
      return method === "GET"
        ? Response.json([])
        : Response.json({}, { status: 500 });
    }),
  );
  vi.stubGlobal("EventSource", SilentSource);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const view = (node) =>
  render(<Shell.Provider value={shell}>{node}</Shell.Provider>);
const route = (extra = {}) => ({
  page: "workspace",
  id: "r-river",
  tab: "draft",
  ...extra,
});
const clickButton = async (name) => {
  const el = await screen.findByRole("button", { name });
  await act(async () => fireEvent.click(el));
};

// ---------------------------------------------------------------- routes ---
test("parses task sub-routes and recognises current project tabs", () => {
  expect(parseRoute(reportRoute("r"))).toEqual({
    page: "workspace",
    id: "r",
    tab: "draft",
  });
  expect(parseRoute(reportRoute("r", "review"))).toEqual({
    page: "workspace",
    id: "r",
    tab: "review",
  });
  expect(parseRoute(reportRoute("r", "context")).tab).toBe("context");
  expect(parseRoute(changesRoute("r", "rev-4", "v1"))).toEqual({
    page: "workspace",
    id: "r",
    tab: "changes",
    from: "rev-4",
    to: "v1",
  });
  expect(parseRoute("#/reports/r/r/changes")).toEqual({
    page: "workspace",
    id: "r",
    tab: "changes",
  });
  expect(parseRoute("#/reports/r/r/changes/rev-1..evil")).toBeNull();
  expect(parseRoute("#/reports/r/r/review/x")).toBeNull();
  for (const tab of [
    "queue",
    "materials",
    "knowledge",
    "tasks",
    "constructor",
    "__proto__",
    "toString",
    "hasOwnProperty",
    "valueOf",
    "nope",
  ])
    expect(parseRoute("#/reports/p/p/" + tab)).toBeNull();
  for (const tab of ["", "decisions", "context", "learnings", "settings"])
    expect(parseRoute("#/reports/p/p" + (tab ? "/" + tab : ""))).toEqual({
      page: "project",
      id: "p",
      tab,
    });
  expect(parseRoute(sectionRoute("r", "s")).section).toBe("s");
  // retired standalone routes stay unrecognised
  expect(parseRoute("#/r/abc")).toBeNull();
  expect(parseRoute("#/p/abc")).toBeNull();
});

// ---------------------------------------------------------------- model ----
test("orders live views per run so a new run's low revision is never dropped", () => {
  const a = { pipeline: { runId: "run1", runRevision: 50, rowVersion: 3 } };
  expect(
    P.newerView(a, {
      pipeline: { runId: "run2", runRevision: 1, rowVersion: 4 },
    }),
  ).toBe(true);
  expect(
    P.newerView(a, {
      pipeline: { runId: "run1", runRevision: 49, rowVersion: 9 },
    }),
  ).toBe(false);
  expect(
    P.newerView(a, {
      pipeline: { runId: "run1", runRevision: 50, rowVersion: 4 },
    }),
  ).toBe(true);
  expect(
    P.newerView(a, {
      pipeline: { runId: "run1", runRevision: 50, rowVersion: 2 },
    }),
  ).toBe(false);
  expect(P.newerView(null, a)).toBe(true);
  expect(P.newerView(a, {})).toBe(false);
  expect(P.liveQuery({ after: 7, runId: "run1", runRevision: 3 })).toBe(
    "?after=7&runId=run1&runRevision=3",
  );
  expect(P.liveQuery({})).toBe("");
});

test("derives gate actions from server caps only", () => {
  const v = fx.pipelineView("signoff");
  expect(P.gateActions(v)).toEqual(["sign", "return"]);
  expect(P.gateActions({ ...v, caps: { ...v.caps, sign: false } })).toEqual([
    "return",
  ]);
  expect(P.gateActions({ ...v, caps: {} })).toEqual([]);
  expect(P.gateActions(fx.pipelineView("running"))).toEqual([]);
  expect(P.gateActions({ ...fx.pipelineView("gaps"), caps: {} })).toEqual([]);
});

test("labels statuses, groups findings", () => {
  const t = (zh) => zh;
  expect(P.describeStatus("awaiting_signoff", t)).toMatchObject({
    tone: "wait",
    label: "待签发",
  });
  expect(P.describeStatus("mystery", t).label).toBe("mystery");
  expect(P.describeNode("waiting_approval", t).label).toBe("等待人决定");
  expect(P.describeNode("weird", t).label).toBe("未开始");
  const g = P.groupFindings([
    { id: "b", severity: "minor", status: "open" },
    { id: "a", severity: "blocker", status: "open" },
    { id: "c", severity: "major", status: "resolved" },
  ]);
  expect(g.open.map((f) => f.id)).toEqual(["a", "b"]);
  expect(g.done.map((f) => f.id)).toEqual(["c"]);
  expect(P.duration(5000, t)).toBe("5 秒");
  expect(P.duration(600000, t)).toBe("10 分");
  expect(P.duration(3900000, t)).toBe("1 时 5 分");
  expect(P.relativeTime(new Date().toISOString(), t)).toBe("刚刚");
  expect(P.relativeTime("", t)).toBe("");
});

test("reuses one idempotency key per intent until it succeeds", async () => {
  let calls = 0;
  routes["POST /api/x"] = () =>
    ++calls === 1
      ? Response.json({ code: "x" }, { status: 503 })
      : Response.json({ ok: true });
  await expect(P.once(["intent", 1], "/api/x", { a: 1 })).rejects.toThrow();
  await P.once(["intent", 1], "/api/x", { a: 1 });
  expect(writes[0].body.idempotencyKey).toBe(writes[1].body.idempotencyKey);
  await P.once(["intent", 1], "/api/x", { a: 1 });
  expect(writes[2].body.idempotencyKey).not.toBe(writes[1].body.idempotencyKey);
  expect(writes[0].body.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
});

// ---------------------------------------------------------------- live -----
function LiveProbe({ initial, onState }) {
  const live = useReportLive("r-river", initial);
  onState(live);
  return (
    <p data-testid="probe">
      {live.status +
        ":" +
        live.view.pipeline.runId +
        ":" +
        live.view.pipeline.runRevision}
    </p>
  );
}

test("live view accepts snapshots, keeps per-run order, and falls back to polling", async () => {
  vi.useFakeTimers();
  const initial = fx.pipelineView("running");
  let latest;
  view(<LiveProbe initial={initial} onState={(s) => (latest = s)} />);
  expect(SilentSource.all[0].url).toContain(
    "/api/doc-reports/r-river/live?runId=run_9f2a&runRevision=200",
  );
  const next = {
    ...initial,
    pipeline: { ...initial.pipeline, runId: "run_new", runRevision: 2 },
  };
  await act(async () => SilentSource.all[0].emit("snapshot", next));
  expect(screen.getByTestId("probe").textContent).toBe("live:run_new:2");
  const stale = {
    ...initial,
    pipeline: { ...initial.pipeline, runId: "run_new", runRevision: 1 },
  };
  await act(async () => SilentSource.all[0].emit("pipeline", stale));
  expect(screen.getByTestId("probe").textContent).toBe("live:run_new:2");
  await act(async () =>
    SilentSource.all[0].emit("run", {
      runId: "run_new",
      runRevision: 3,
      nodes: [{ id: "draft", status: "succeeded" }],
    }),
  );
  expect(screen.getByTestId("probe").textContent).toBe("live:run_new:3");
  expect(latest.view.nodes.find((n) => n.id === "draft").status).toBe(
    "succeeded",
  );
  // A frame shaped like the sign envelope is unwrapped; junk is ignored.
  const wrapped = {
    pipeline: { ...next, pipeline: { ...next.pipeline, runRevision: 4 } },
    release: {},
  };
  await act(async () => SilentSource.all[0].emit("pipeline", wrapped));
  expect(screen.getByTestId("probe").textContent).toBe("live:run_new:4");
  await act(async () => SilentSource.all[0].emit("pipeline", { release: {} }));
  await act(async () =>
    SilentSource.all[0].emit("pipeline", {
      ...next,
      pipeline: { ...next.pipeline, reportId: "x", runRevision: 99 },
    }),
  );
  expect(screen.getByTestId("probe").textContent).toBe("live:run_new:4");
  expect(latest.apply({ nope: true })).toBe(false);
  await act(async () => SilentSource.all[0].emit("report_event", { id: 41 }));
  routes["GET " + RP + "/pipeline"] = () =>
    Response.json({ ...next, pipeline: { ...next.pipeline, runRevision: 9 } });
  await act(async () => SilentSource.all[0].onerror());
  expect(screen.getByTestId("probe").textContent).toMatch(/^reconnecting/);
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(SilentSource.all[1].url).toContain("after=41");
  expect(SilentSource.all[1].url).toContain("runId=run_new");
  await act(async () => SilentSource.all[1].onerror());
  await act(async () => vi.advanceTimersByTimeAsync(2000));
  await act(async () => SilentSource.all[2].onerror());
  await act(async () => vi.advanceTimersByTimeAsync(10));
  expect(screen.getByTestId("probe").textContent).toBe("polling:run_new:9");
});

// ---------------------------------------------------------------- views ----
// Sign-off replies with an envelope, not a bare view (finishReportControl in
// internal/httpapi/doc_report_dispatch.go): {pipeline: PipelineView, release,
// report, decisionEventId}. Idempotent replays return the same stored JSON.
function releasedView(v) {
  return {
    ...v,
    pipeline: {
      ...v.pipeline,
      status: "released",
      latestReleaseLabel: "v1",
      runRevision: 434,
      rowVersion: v.pipeline.rowVersion + 1,
    },
    decision: null,
    caps: { ...v.caps, sign: false, returnTo: false, start: true },
  };
}
function signEnvelope(pipelineView) {
  return {
    pipeline: pipelineView,
    release: {
      id: "rel_1",
      reportId: "r-river",
      label: "v1",
      major: 1,
      minor: 0,
      sourceRevisionId: "rev_5",
    },
    report: { ...fx.reportData("released").report },
    decisionEventId: 41,
  };
}
const requestedUrls = () =>
  globalThis.fetch.mock.calls.map(([url]) => String(url));

test("a sign-off envelope keeps the report id, refreshes and never requests undefined", async () => {
  const v = fx.pipelineView("signoff");
  routes["POST " + RP + "/actions/sign"] = () =>
    Response.json(signEnvelope(releasedView(v)));
  view(
    <TaskView initial={v} report={fx.reportData("signoff")} route={route()} />,
  );
  await screen.findByText(/首批签收 45 份/);
  const reportReadsBefore = requestedUrls().filter((u) => u === RP).length;
  await clickButton("签发 v1");
  expect(
    await screen.findByRole("heading", { name: "已发布 v1" }),
  ).toBeInTheDocument();
  await waitFor(() =>
    expect(requestedUrls().filter((u) => u === RP).length).toBe(
      reportReadsBefore + 1,
    ),
  );
  expect(requestedUrls().filter((u) => u.includes("undefined"))).toEqual([]);
  expect(
    requestedUrls().every(
      (u) => !u.startsWith("/api/doc-reports/") || u.startsWith(RP),
    ),
  ).toBe(true);
  expect(screen.queryByText(/返回内容不完整|无法读取最新状态/)).toBeNull();
  expect(
    screen.getByRole("link", { name: "打开正式版" }).getAttribute("href"),
  ).toBe("#/reports/r/r-river/v/v1");
  // The draft view kept rendering the report's text throughout.
  expect(screen.getByText(/首批签收 45 份/)).toBeInTheDocument();
});

test("a 2xx sign reply that is not a usable view is re-read, not rendered", async () => {
  const v = fx.pipelineView("signoff");
  routes["POST " + RP + "/actions/sign"] = () =>
    Response.json({
      release: { id: "rel_1", label: "v1" },
      report: fx.reportData("released").report,
    });
  routes["GET " + RP + "/pipeline"] = () => Response.json(releasedView(v));
  view(
    <TaskView initial={v} report={fx.reportData("signoff")} route={route()} />,
  );
  await clickButton("签发 v1");
  expect(
    await screen.findByText(
      "服务器已受理，返回内容不完整；已重新读取最新状态。",
    ),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("heading", { name: "已发布 v1" }),
  ).toBeInTheDocument();
  expect(requestedUrls()).toContain(RP + "/pipeline");
  expect(requestedUrls().filter((u) => u.includes("undefined"))).toEqual([]);
});

test("if the re-read also fails the page keeps the last state and says so", async () => {
  const v = fx.pipelineView("signoff");
  routes["POST " + RP + "/actions/sign"] = () => Response.json({ ok: true });
  routes["GET " + RP + "/pipeline"] = () =>
    Response.json({ code: "unavailable" }, { status: 503 });
  view(
    <TaskView initial={v} report={fx.reportData("signoff")} route={route()} />,
  );
  await clickButton("签发 v1");
  expect(
    await screen.findByText(/操作已提交，但暂时无法读取最新状态/),
  ).toBeInTheDocument();
  // No invented success: the sign-off gate is still what the page shows.
  expect(
    screen.getByRole("heading", { name: "整稿待签发" }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: /已发布/ })).toBeNull();
  expect(requestedUrls().filter((u) => u.includes("undefined"))).toEqual([]);
});

test("an envelope for a different report is ignored and the view is re-read", async () => {
  const v = fx.pipelineView("signoff");
  const other = releasedView(v);
  other.pipeline = { ...other.pipeline, reportId: "someone-else" };
  routes["POST " + RP + "/actions/sign"] = () =>
    Response.json(signEnvelope(other));
  routes["GET " + RP + "/pipeline"] = () => Response.json(releasedView(v));
  view(
    <TaskView initial={v} report={fx.reportData("signoff")} route={route()} />,
  );
  await clickButton("签发 v1");
  expect(
    await screen.findByText(
      "服务器已受理，返回内容不完整；已重新读取最新状态。",
    ),
  ).toBeInTheDocument();
  expect(requestedUrls().some((u) => u.includes("someone-else"))).toBe(false);
});

test("a context update with an unusable reply keeps the dialog open after a failed re-read", async () => {
  const v = fx.pipelineView("gaps");
  routes["POST " + RP + "/pipeline/context"] = () =>
    Response.json({ accepted: true });
  routes["GET " + RP + "/pipeline"] = () =>
    Response.json({ code: "unavailable" }, { status: 503 });
  view(<TaskView initial={v} report={fx.reportData("gaps")} route={route()} />);
  await clickButton("补充资料");
  const group = await screen.findByRole("group", { name: "更新上下文" });
  await within(group).findByLabelText("补测交接单.txt");
  await act(async () =>
    fireEvent.click(
      within(group).getByRole("button", { name: "生成新快照并重跑" }),
    ),
  );
  expect(
    await within(group).findByText(/已提交，但暂时无法读取最新状态/),
  ).toBeInTheDocument();
  expect(screen.getByRole("group", { name: "更新上下文" })).toBeInTheDocument();
  expect(requestedUrls().filter((u) => u.includes("undefined"))).toEqual([]);
});

test("viewFrom accepts a bare view or the sign envelope and nothing else", () => {
  const v = fx.pipelineView("signoff");
  expect(P.viewFrom(v, "r-river")).toBe(v);
  expect(P.viewFrom(signEnvelope(v), "r-river")).toBe(v);
  expect(P.viewFrom(signEnvelope(v))).toBe(v);
  expect(P.viewFrom(v, "other")).toBeNull();
  expect(P.viewFrom({ pipeline: { ...v.pipeline } }, "r-river")).toBeNull();
  expect(
    P.viewFrom(
      { pipeline: { ...v.pipeline, reportId: "" }, nodes: [] },
      "r-river",
    ),
  ).toBeNull();
  expect(P.viewFrom({ release: {}, report: {} }, "r-river")).toBeNull();
  expect(P.viewFrom({ pipeline: null, conversion: {} }, "r-river")).toBeNull();
  for (const bad of [null, undefined, "x", 3, []])
    expect(P.viewFrom(bad, "r-river")).toBeNull();
});

// Draft origin: the reader states the context a draft was written from, taken
// only from that draft's own metadata (draft.contextSnapshotId/Seq).
test.each([
  [1, "基于上下文 C1"],
  [undefined, null],
])(
  "the draft uses its frozen origin %s while the task uses C2",
  async (seq, label) => {
    const v = fx.pipelineView("signoff");
    v.pipeline.contextSnapshot = { ...v.pipeline.contextSnapshot, seq: 2 };
    v.pipeline.draft = {
      ...v.pipeline.draft,
      contextSnapshotSeq: seq,
      contextSnapshotId: seq ? "ctx_1" : undefined,
    };
    view(
      <TaskView
        initial={v}
        report={fx.reportData("signoff")}
        route={route()}
      />,
    );
    await screen.findByText(/首批签收 45 份/);
    const meta = document.querySelector(".dr-reader-meta");
    expect(meta).toBeInTheDocument();
    expect(meta).not.toHaveTextContent("基于上下文 C2");
    if (label) expect(meta).toHaveTextContent(label);
    else expect(meta).not.toHaveTextContent("上下文");
  },
);

test("an earlier-context draft says so while the new context is being written", async () => {
  const v = fx.pipelineView("failed");
  routes["GET " + RP + "/revisions/draft"] = () =>
    Response.json(fx.draftSnapshot(fx.sectionsV1));
  view(
    <TaskView initial={v} report={fx.reportData("failed")} route={route()} />,
  );
  const note = await screen.findByText(/此稿基于 C1；当前上下文为 C2/);
  expect(note).toHaveAttribute("data-origin", "stale");
  const meta = document.querySelector(".dr-reader-meta");
  expect(meta).toHaveTextContent("rev-4");
  expect(meta).toHaveTextContent("AI 第 1 稿");
  expect(meta).toHaveTextContent("基于上下文 C1");
  expect(meta).not.toHaveTextContent("C2");
});

test("a draft without metadata makes no claims and never prints undefined", async () => {
  const v = fx.pipelineView("signoff");
  v.pipeline.draft = { revisionId: "rev_5" };
  view(
    <TaskView initial={v} report={fx.reportData("signoff")} route={route()} />,
  );
  await screen.findByText(/首批签收 45 份/);
  const head = document.querySelector(".dr-reader-head");
  expect(head).not.toHaveTextContent("undefined");
  expect(head).not.toHaveTextContent("上下文");
  expect(head).not.toHaveTextContent("AI 第");
  expect(head).not.toHaveTextContent("测试中继");
  expect(document.querySelector("[data-origin=stale]")).toBeNull();
});

test("the revision picker skips rows the diff API cannot address", () => {
  const t = (zh) => zh;
  const rows = timeline(
    {
      revisions: [
        {
          label: "rev-2",
          kind: "ai_draft",
          createdAt: "2026-12-02T02:00:00Z",
          provenance: null,
        },
        { id: "rev_x", kind: "ai_draft", createdAt: "2026-12-02T01:00:00Z" },
        { label: "rev-1", kind: "submission" },
      ],
      releases: [
        { label: "v1", createdAt: "2026-12-02T03:00:00Z" },
        { createdAt: "2026-12-02T04:00:00Z" },
      ],
    },
    t,
  );
  expect(rows.map((r) => r.ref)).toEqual(["rev-2", "v1", "rev-1"]);
  expect(rows.map((r) => r.label).join("|")).not.toContain("undefined");
  expect(rows[0]).toMatchObject({ label: "AI 稿 rev-2", who: "AI" });
  expect(rows[2]).toMatchObject({ label: "修订 rev-1", who: "成员" });
});

test("draft origin and sign-off wording come only from server fields", () => {
  const t = (zh) => zh;
  const current = { contextSnapshot: { id: "ctx_2", seq: 2 } };
  expect(
    P.draftOrigin(
      {
        label: "rev-2",
        kind: "ai_draft",
        attempt: 2,
        contextSnapshotId: "ctx_1",
        contextSnapshotSeq: 1,
        isTestRelay: true,
      },
      current,
      t,
    ),
  ).toMatchObject({
    label: "rev-2",
    kind: "AI 第 2 稿",
    executor: "测试中继（非模型）",
    context: "基于上下文 C1",
    stale: "此稿基于 C1；当前上下文为 C2，AI 交回新稿后会替换。",
  });
  // Unknown origin: no context claim, and a stale id without a number says so plainly.
  expect(
    P.draftOrigin({ kind: "ai_draft", contextSnapshotId: "ctx_0" }, current, t),
  ).toMatchObject({
    kind: "AI 稿",
    context: "",
    stale: "此稿基于较早的上下文；当前上下文为 C2，AI 交回新稿后会替换。",
  });
  expect(
    P.draftOrigin(
      { kind: "reviewer_edit", contextSnapshotSeq: "x" },
      current,
      t,
    ),
  ).toMatchObject({
    kind: "校审人修改稿",
    context: "",
    executor: "",
    stale: "",
  });
  expect(P.draftOrigin({ kind: "mystery" }, current, t).kind).toBe("");
  expect(P.draftOrigin(null, current, t)).toBeNull();

  const full = P.signoffText(
    {
      nextReleaseLabel: { major: "v2", minor: "v1.1" },
      draftLabel: "rev-4",
      draftRevisionId: "rev_x",
    },
    "minor",
    t,
  );
  expect(full).toMatchObject({
    target: "v1.1",
    button: "签发 v1.1",
    title: "签发 v1.1？",
    option: "小版本 v1.1",
    ready: true,
  });
  expect(full.message).toContain("rev-4 冻结为正式版本 v1.1");
  const bare = P.signoffText({}, "major", t);
  expect(bare).toMatchObject({
    target: "",
    button: "签发正式版",
    title: "签发正式版？",
    option: "正式版",
    draft: "",
    ready: false,
  });
  expect(bare.message).toBe(
    "签发后当前整稿冻结为新的正式版（版本号由服务器分配），引用和导出不再随草稿变化。",
  );
  for (const text of Object.values(bare))
    expect(String(text)).not.toContain("undefined");
  expect(
    P.signoffText({ nextReleaseLabel: { major: "  " } }, "major", t).target,
  ).toBe("");
});

test("sign-off without version labels still reads cleanly and needs the revision id", async () => {
  const v = fx.pipelineView("signoff");
  const d = { ...v.decision };
  delete d.nextReleaseLabel;
  d.draftLabel = "";
  const signed = [];
  routes["POST " + RP + "/actions/sign"] = (body) => {
    signed.push(body);
    return Response.json(signEnvelope({ ...v, decision: null }));
  };
  const a = view(
    <TaskView
      initial={{ ...v, decision: d }}
      report={fx.reportData("signoff")}
      route={route()}
    />,
  );
  expect(screen.getByLabelText("正式版")).toBeChecked();
  await clickButton("签发正式版");
  const asked = shell.confirm.mock.calls.at(-1)[0];
  expect(asked.title).toBe("签发正式版？");
  expect(asked.message).toContain("当前整稿冻结为新的正式版");
  expect(JSON.stringify(asked)).not.toContain("undefined");
  expect(signed).toHaveLength(1);
  a.unmount();
  const noRevision = { ...d, draftRevisionId: "" };
  view(
    <TaskView
      initial={{ ...v, decision: noRevision }}
      report={fx.reportData("signoff")}
      route={route()}
    />,
  );
  expect(screen.getByRole("button", { name: "签发正式版" })).toBeDisabled();
  expect(screen.getByText(/缺少整稿版本信息，暂不能签发/)).toBeInTheDocument();
});

test("sign-off shows the draft, evidence-backed review and signs with all preconditions", async () => {
  const v = fx.pipelineView("signoff");
  routes["POST " + RP + "/actions/sign"] = (body) =>
    body.idempotencyKey && body.expectedDraftRevisionId === "rev_5"
      ? Response.json(signEnvelope(releasedView(v)))
      : Response.json({ code: "draft_changed" }, { status: 409 });
  view(
    <TaskView initial={v} report={fx.reportData("signoff")} route={route()} />,
  );
  expect(
    screen.getByText("测试中继：本稿不是真实模型结果"),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("heading", { name: "整稿待签发" }),
  ).toBeInTheDocument();
  expect(
    await screen.findByRole("heading", { name: "一、监测概况" }),
  ).toBeInTheDocument();
  expect(screen.getByText(/首批签收 45 份/)).toBeInTheDocument();
  const steps = screen.getByRole("list", { name: "AI 节点" });
  expect(within(steps).getAllByRole("listitem")).toHaveLength(7);
  expect(within(steps).getByText("修订 #2")).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText(/小版本/));
  fireEvent.click(screen.getByLabelText(/正式版 v1/));
  await clickButton("签发 v1");
  expect(shell.confirm).toHaveBeenCalledWith(
    expect.objectContaining({
      title: "签发 v1？",
      message: expect.stringContaining("rev-5 冻结为正式版本 v1"),
    }),
  );
  const sign = writes.find((w) => w.key === "POST " + RP + "/actions/sign");
  expect(sign.body).toMatchObject({
    expectedDraftRevisionId: "rev_5",
    expectedStateVersion: 9,
    expectedStructureVersion: 3,
    expectedOpenComments: 0,
    expectedRunRevision: 433,
    bump: "major",
  });
  expect(
    await screen.findByRole("heading", { name: "已发布 v1" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Word" }).getAttribute("href")).toBe(
    RP + "/revisions/v1/export?format=docx",
  );
});

test("a non-signer sees the sign-off gate without actions", async () => {
  const v = fx.pipelineView("signoff");
  view(
    <TaskView
      initial={{ ...v, caps: { ...v.caps, sign: false, returnTo: false } }}
      report={fx.reportData("signoff")}
      route={route()}
    />,
  );
  expect(
    screen.getByText("等待签发人签发。你可以阅读整稿和校审意见。"),
  ).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /签发 v1/ })).toBeNull();
});

test("returning requires a note and targets the chosen node", async () => {
  const v = fx.pipelineView("signoff");
  routes["POST " + RP + "/pipeline/decide"] = () =>
    Response.json({
      ...v,
      decision: null,
      pipeline: { ...v.pipeline, writing: true, status: "running" },
    });
  view(
    <TaskView initial={v} report={fx.reportData("signoff")} route={route()} />,
  );
  await clickButton("退回");
  expect(screen.getByText("请填写退回说明。")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText(/说明/), {
    target: { value: "补测后重写第一章" },
  });
  fireEvent.change(screen.getByLabelText("退回到哪一步"), {
    target: { value: "outline" },
  });
  await clickButton("退回");
  const d = writes.find((w) => w.key === "POST " + RP + "/pipeline/decide");
  expect(d.body).toMatchObject({
    gate: "signoff",
    action: "return",
    targetNodeId: "outline",
    note: "补测后重写第一章",
    decisionId: "dec_signoff_1",
    expectedRunRevision: 433,
  });
});

test("a decision conflict refreshes the view and names who acted first", async () => {
  const v = fx.pipelineView("gaps");
  routes["POST " + RP + "/pipeline/decide"] = () =>
    Response.json(
      {
        code: "decision_conflict",
        current: {
          ...v,
          decision: null,
          pipeline: {
            ...v.pipeline,
            writing: true,
            status: "running",
            runRevision: 201,
          },
          lastDecision: {
            actor: { name: "宋工" },
            action: "continue",
            at: new Date().toISOString(),
          },
        },
      },
      { status: 409 },
    );
  view(<TaskView initial={v} report={fx.reportData("gaps")} route={route()} />);
  expect(screen.getByText("下游断面签收记录")).toBeInTheDocument();
  expect(screen.getByText("阻塞")).toBeInTheDocument();
  await clickButton("按现有资料继续并标注缺项");
  expect(await screen.findByText(/宋工 已于/)).toBeInTheDocument();
  expect(
    screen.getByRole("heading", { name: "暂无需要你决定的事项" }),
  ).toBeInTheDocument();
});

test("adding material creates an explicit new snapshot and reruns from organize", async () => {
  const v = fx.pipelineView("gaps");
  routes["POST " + RP + "/pipeline/context"] = () =>
    Response.json({
      ...v,
      decision: null,
      pipeline: {
        ...v.pipeline,
        status: "running",
        writing: true,
        contextSnapshot: { ...v.pipeline.contextSnapshot, seq: 3 },
        pendingContextChanges: [],
      },
    });
  view(<TaskView initial={v} report={fx.reportData("gaps")} route={route()} />);
  expect(screen.getByText("1 项新变化尚未交给 AI")).toBeInTheDocument();
  await clickButton("补充资料");
  const group = await screen.findByRole("group", { name: "更新上下文" });
  expect(await within(group).findByLabelText("补测交接单.txt")).toBeChecked();
  expect(within(group).getByLabelText("从哪一步重跑")).toHaveValue("organize");
  await act(async () =>
    fireEvent.click(
      within(group).getByRole("button", { name: "生成新快照并重跑" }),
    ),
  );
  const w = writes.find((x) => x.key === "POST " + RP + "/pipeline/context");
  expect(w.body).toMatchObject({
    baseSnapshotId: "ctx_2",
    add: [{ kind: "material", id: "mat_c" }],
    remove: [],
    rerunFrom: "organize",
  });
  expect(await screen.findByText("C3")).toBeInTheDocument();
});

test("with no AI executor the task cannot start and no simulated draft is shown", async () => {
  const v = fx.pipelineView("blocked");
  routes["GET " + RP + "/revisions/draft"] = () =>
    Response.json({ sections: [], rendered: [] });
  routes["POST " + RP + "/pipeline/start"] = () =>
    Response.json({ code: "ai_unavailable", current: v }, { status: 409 });
  view(
    <TaskView initial={v} report={fx.reportData("blocked")} route={route()} />,
  );
  expect(
    screen.getByRole("heading", { name: "AI 尚不可用，任务不能启动" }),
  ).toBeInTheDocument();
  expect(screen.getByText("负责人尚未保存 Codex 凭据")).toBeInTheDocument();
  expect(screen.getByText(/平台不会用模拟结果代替/)).toBeInTheDocument();
  expect(screen.getByText("还没有整稿")).toBeInTheDocument();
  expect(screen.queryByText("测试中继：本稿不是真实模型结果")).toBeNull();
  await clickButton("重新检查并开始");
  expect(writes.at(-1)).toMatchObject({
    key: "POST " + RP + "/pipeline/start",
    body: { expectedRunRevision: 0 },
  });
  expect(
    await screen.findByText("AI 尚不可用，任务不能启动。"),
  ).toHaveAttribute("role", "status");
});

test("a failed step offers a rerun with the reviewer's findings still visible", async () => {
  const v = fx.pipelineView("failed");
  routes["GET " + RP + "/revisions/draft"] = () =>
    Response.json(fx.draftSnapshot(fx.sectionsV1));
  routes["POST " + RP + "/pipeline/retry"] = () =>
    Response.json({
      ...v,
      decision: null,
      pipeline: { ...v.pipeline, writing: true, status: "running" },
    });
  view(
    <TaskView initial={v} report={fx.reportData("failed")} route={route()} />,
  );
  expect(
    screen.getAllByText("执行超时（30 分钟），未收到成稿").length,
  ).toBeGreaterThan(0);
  fireEvent.change(screen.getByLabelText(/说明/), {
    target: { value: "注意 45 份" },
  });
  const edit = await screen.findAllByRole("button", { name: "介入编辑" });
  fireEvent.click(edit[0]);
  expect(shell.navigate).toHaveBeenCalledWith(sectionRoute("r-river", "sec_a"));
  await clickButton("重新运行这一步");
  // The server retries through /pipeline/retry and checks node and attempt.
  expect(writes.at(-1)).toMatchObject({
    key: "POST " + RP + "/pipeline/retry",
    body: {
      nodeId: "draft",
      expectedAttempt: 2,
      expectedRunRevision: 200,
      note: "注意 45 份",
    },
  });
  expect(writes.at(-1).body.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "介入编辑" })).toBeNull(),
  );
});

test("a held review allows editing and both merge actions until redrafting starts", async () => {
  const v = fx.pipelineView("needs_merge");
  routes["POST " + RP + "/pipeline/decide"] = () =>
    Response.json(fx.pipelineView("running"));
  view(
    <TaskView
      initial={v}
      report={fx.reportData("needs_merge")}
      route={route()}
    />,
  );
  expect(v.nodes.find((n) => n.id === "review").status).toBe("running");
  expect(
    (await screen.findAllByRole("button", { name: "介入编辑" }))[0],
  ).toBeEnabled();
  expect(
    screen.getByRole("button", { name: "让 AI 基于最新稿重做" }),
  ).toBeEnabled();
  expect(screen.queryByText(/AI 正在工作，正文暂时只读/)).toBeNull();
  const group = screen.getByRole("radiogroup", { name: "一、监测概况" });
  fireEvent.click(within(group).getByLabelText("采用 AI 稿"));
  await clickButton("按所选保留并继续");
  expect(writes.at(-1).body).toMatchObject({
    action: "merge_choose",
    sections: [{ sectionId: "sec_a", keep: "ai" }],
  });
  expect(
    await screen.findByText(/AI 正在工作，正文暂时只读/),
  ).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "介入编辑" })).toBeNull();
});

test("the review tab lists findings with quoted text, evidence and outcome", async () => {
  const v = fx.pipelineView("signoff");
  view(
    <TaskView
      initial={{
        ...v,
        findings: [
          ...v.findings,
          {
            id: "X",
            round: 3,
            raw: { title: "[??] 无法解析", evidence: "{bad" },
          },
        ],
      }}
      report={fx.reportData("signoff")}
      route={route({ tab: "review" })}
    />,
  );
  expect(
    screen.getByText("首批采集与签收是同一批，被重复计数。"),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/首批签收 45 份，与采集的是同一批/),
  ).toBeInTheDocument();
  expect(screen.getByText("已处理 · rev-5")).toBeInTheDocument();
  expect(screen.getByText("[??] 无法解析")).toBeInTheDocument();
  fireEvent.click(screen.getAllByRole("button", { name: "一、监测概况" })[0]);
  expect(shell.navigate).toHaveBeenCalledWith(
    reportRoute("r-river") + "#dr-sec-sec_a",
  );
});

test("the changes tab compares the last two revisions and marks relay output", async () => {
  view(
    <TaskView
      initial={fx.pipelineView("signoff")}
      report={fx.reportData("signoff")}
      route={route({ tab: "changes" })}
    />,
  );
  expect(
    await screen.findByText(/本月三个断面共采集 90 份/),
  ).toBeInTheDocument();
  expect(screen.getAllByText("新增：").length).toBe(2);
  expect(screen.getAllByText("测试中继").length).toBeGreaterThan(0);
  const pick = screen.getAllByRole("button", { name: "起点" });
  fireEvent.click(pick[1]);
  expect(shell.navigate).toHaveBeenCalledWith(
    changesRoute("r-river", "rev-5", "rev-5"),
  );
});

{
  const cases = [
    ["pipeline", RP + "/pipeline", () => <ReportPage route={route()} />],
    [
      "readiness",
      SP + "/ai-readiness",
      () => <TaskComposer space={fx.space} />,
    ],
    [
      "settings",
      SP + "/ai-config",
      () => (
        <Project route={{ page: "project", id: "p-river", tab: "settings" }} />
      ),
    ],
    [
      "decisions",
      SP + "/decisions",
      () => (
        <Project route={{ page: "project", id: "p-river", tab: "decisions" }} />
      ),
    ],
  ];
  for (const [name, path, component] of cases) {
    test.each([403, 404])(
      `${name} shows a retryable read error for HTTP %i`,
      async (status) => {
        const fail = vi.fn(() =>
          status === 403
            ? Response.json({ code: "forbidden" }, { status })
            : new Response("404 page not found", { status }),
        );
        routes["GET " + path] = fail;
        view(component());
        const alert = await screen.findByRole("alert");
        expect(alert).toHaveTextContent(
          status === 403
            ? "当前账号没有此操作权限。"
            : "服务暂时不可用（HTTP 404）。请稍后重试。",
        );
        if (name === "readiness")
          expect(
            screen.getByRole("button", { name: /保存任务|交给 AI 开始/ }),
          ).toBeDisabled();
        const before = fail.mock.calls.length;
        fireEvent.click(within(alert).getByRole("button", { name: "重试" }));
        await waitFor(() => expect(fail).toHaveBeenCalledTimes(before + 1));
        expect(fetch.mock.calls.some(([url]) => url === SP + "/queue")).toBe(
          false,
        );
        if (name === "pipeline")
          expect(fetch.mock.calls.some(([url]) => url === RP)).toBe(false);
      },
    );
  }
}

test("a hand-written report converts only with explicit material and an independent signer", async () => {
  routes["GET " + RP + "/pipeline"] = () =>
    Response.json({
      pipeline: null,
      conversion: { allowed: true },
      caps: { convert: true },
    });
  let calls = 0;
  routes["POST " + RP + "/pipeline"] = () =>
    ++calls === 1
      ? Response.json({ code: "materials_required" }, { status: 422 })
      : Response.json(fx.pipelineView("running"), { status: 201 });
  view(<ReportPage route={route()} />);
  await clickButton("交给 AI 继续修订");
  const signer = await screen.findByLabelText("签发人");
  expect(signer).toHaveValue("");
  expect(screen.getByLabelText("采样记录.txt")).not.toBeChecked();
  fireEvent.change(screen.getByLabelText("这次修订要达到什么目标？"), {
    target: { value: "补测后更新到 47 份" },
  });
  fireEvent.change(signer, { target: { value: "13" } });
  expect(screen.getByRole("button", { name: "交给 AI 开始" })).toBeDisabled();
  fireEvent.click(screen.getByLabelText("采样记录.txt"));
  await clickButton("交给 AI 开始");
  expect(
    await screen.findByText("请至少选择一份交给 AI 的资料。"),
  ).toBeInTheDocument();
  await clickButton("交给 AI 开始");
  const sent = writes.filter((x) => x.key === "POST " + RP + "/pipeline");
  expect(sent[1].body).toMatchObject({
    goal: "补测后更新到 47 份",
    materialIds: ["mat_a"],
    signerIds: [13],
    baseRevisionId: "rev_5",
    expectedStateVersion: 9,
    expectedStructureVersion: 3,
    start: true,
  });
  expect(sent[1].body.idempotencyKey).toBe(sent[0].body.idempotencyKey);
});

test("conversion errors say what to do", () => {
  const t = (zh) => zh;
  expect(P.conversionError({ status: 405 }, t).kind).toBe("other");
  expect(P.conversionError({ status: 401 }, t).kind).toBe("session");
  expect(
    P.conversionError({ status: 422, code: "participants_required" }, t),
  ).toMatchObject({ kind: "signer", text: "请选择一名签发人。" });
  expect(
    P.conversionError({ status: 409, code: "draft_changed" }, t).kind,
  ).toBe("reload");
});

test("a report with a pipeline opens as an AI task", async () => {
  routes["GET " + RP + "/pipeline"] = () =>
    Response.json(fx.pipelineView("running"));
  routes["GET " + RP + "/revisions/draft"] = () =>
    Response.json({
      sections: [{ id: "sec_a", heading: "一、监测概况", body: "" }],
      rendered: [""],
    });
  view(<ReportPage route={route()} />);
  expect(
    await screen.findByRole("heading", { name: "AI 进度" }),
  ).toBeInTheDocument();
  expect(screen.getByText("AI 正在准备整稿")).toBeInTheDocument();
  expect(screen.getByText(/正在写「一、监测概况」/)).toBeInTheDocument();
});

// ---------------------------------------------------------------- composer --
test("the composer saves but does not start without an executor", async () => {
  routes["GET " + SP + "/ai-readiness"] = () =>
    Response.json(fx.readiness("blocked"));
  view(<TaskComposer space={fx.space} />);
  expect(
    await screen.findByText("负责人尚未保存 Codex 凭据"),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "保存任务（等待 AI 接入）" }),
  ).toBeDisabled();
});

test("one brief starts the task with material, signer and an idempotency key", async () => {
  routes["GET " + SP + "/ai-readiness"] = () =>
    Response.json(fx.readiness("ready"));
  routes["POST " + SP + "/tasks"] = () =>
    Response.json(
      {
        report: { id: "r-new" },
        pipeline: fx.pipelineView("running").pipeline,
      },
      { status: 201 },
    );
  view(<TaskComposer space={fx.space} />);
  expect(
    await screen.findByText(/写作 Codex（林工 的凭据）/),
  ).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("报告标题"), {
    target: { value: "澄湾河段 11 月监测月报" },
  });
  fireEvent.change(screen.getByLabelText("要 AI 写成什么样？"), {
    target: { value: "分列采集数与签收数" },
  });
  fireEvent.click(await screen.findByLabelText("采样记录.txt"));
  fireEvent.click(screen.getByLabelText("交接记录.txt"));
  await clickButton("范围、读者、期限…");
  fireEvent.change(screen.getByLabelText("读者"), {
    target: { value: "调度科" },
  });
  await clickButton("交给 AI 开始");
  const w = writes.find((x) => x.key === "POST " + SP + "/tasks");
  expect(w.body).toMatchObject({
    title: "澄湾河段 11 月监测月报",
    goal: "分列采集数与签收数",
    audience: "调度科",
    materialIds: ["mat_a", "mat_b"],
    signerIds: [12],
    writerIds: [11],
    start: true,
  });
  expect(w.body.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
  expect(shell.navigate).toHaveBeenCalledWith(reportRoute("r-new"));
});

// ---------------------------------------------------------------- project ---
test("the project lists AI tasks with status", async () => {
  routes["GET " + SP + "/reports"] = () => Response.json(fx.projectReports);
  routes["GET " + SP + "/ai-readiness"] = () =>
    Response.json(fx.readiness("blocked"));
  const v1 = view(
    <Project route={{ page: "project", id: "p-river", tab: "" }} />,
  );
  expect(await screen.findByText("澄湾河段 11 月监测月报")).toBeInTheDocument();
  expect(screen.getByText("待签发")).toBeInTheDocument();
  expect(screen.getByText(/手工 · /)).toBeInTheDocument();
  v1.unmount();
});

test("project decisions list pipeline gates when the API exists", async () => {
  routes["GET " + SP + "/decisions"] = () =>
    Response.json([
      {
        reportId: "r-river",
        title: "澄湾河段 11 月监测月报",
        status: "awaiting_signoff",
      },
    ]);
  view(
    <Project route={{ page: "project", id: "p-river", tab: "decisions" }} />,
  );
  expect(await screen.findByText("待签发")).toBeInTheDocument();
});

// ---------------------------------------------------------------- editing ---
test("a person can step in and edit a section while the AI is not writing", async () => {
  const v = fx.pipelineView("failed");
  routes["GET " + RP + "/revisions/draft"] = () =>
    Response.json(fx.draftSnapshot(fx.sectionsV1));
  routes["GET " + RP] = () => Response.json(fx.reportData("failed"));
  routes["PUT " + RP + "/sections/sec_a"] = (body) =>
    Response.json({ ...fx.sectionsV1[0], ...body, version: 4 });
  view(
    <TaskView
      initial={v}
      report={fx.reportData("failed")}
      route={route({ section: "sec_a" })}
    />,
  );
  const heading = await screen.findByLabelText("章节标题");
  expect(heading).toHaveValue("一、监测概况");
  fireEvent.change(screen.getByLabelText("章节正文"), {
    target: { value: "本月三个断面共采集 45 份[[cite:mat_a_1]]。" },
  });
  expect(screen.getByText("待保存")).toBeInTheDocument();
  await clickButton("完成编辑");
  const put = writes.find((w) => w.key === "PUT " + RP + "/sections/sec_a");
  expect(put.body).toMatchObject({
    baseVersion: 3,
    body: "本月三个断面共采集 45 份[[cite:mat_a_1]]。",
  });
  await waitFor(() =>
    expect(shell.navigate).toHaveBeenCalledWith(reportRoute("r-river")),
  );
});

test("the section deep link opens during a held review and closes while dispatching", async () => {
  const v = fx.pipelineView("needs_merge");
  const task = (initial) => (
    <Shell.Provider value={shell}>
      <TaskView
        initial={initial}
        report={fx.reportData("needs_merge")}
        route={route({ section: "sec_a" })}
      />
    </Shell.Provider>
  );
  const held = render(task(v));
  expect(await screen.findByLabelText("章节正文")).toBeInTheDocument();
  held.unmount();
  render(
    task({
      ...v,
      pipeline: { ...v.pipeline, status: "dispatching", writing: true },
      nodes: [],
      caps: { edit: false },
      decision: null,
    }),
  );
  expect(
    await screen.findByText(/AI 正在工作，正文暂时只读/),
  ).toBeInTheDocument();
  expect(screen.queryByLabelText("章节正文")).toBeNull();
});

test("an edit deep link requires caps.edit even at a stopped gate", async () => {
  const v = fx.pipelineView("failed");
  view(
    <TaskView
      initial={{ ...v, caps: { ...v.caps, edit: false } }}
      report={fx.reportData("failed")}
      route={{ ...route(), section: "sec_a" }}
    />,
  );
  await waitFor(() =>
    expect(document.querySelector(".dr-reader")).toBeInTheDocument(),
  );
  expect(screen.queryByRole("button", { name: "介入编辑" })).toBeNull();
  expect(screen.queryByLabelText("章节正文")).toBeNull();
});
test("editing is closed while the AI writes", async () => {
  const v = fx.pipelineView("running");
  view(
    <TaskView
      initial={{ ...v, caps: { ...v.caps, edit: true } }}
      report={fx.reportData("signoff")}
      route={route()}
    />,
  );
  expect(
    await screen.findByText(/AI 正在工作，正文暂时只读/),
  ).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "介入编辑" })).toBeNull();
  await clickButton("暂停");
  expect(writes.at(-1)).toMatchObject({
    key: "POST " + RP + "/pipeline/pause",
    body: { expectedRunRevision: 200 },
  });
});

test("pause and cancel ask the server and cancel is confirmed first", async () => {
  const v = fx.pipelineView("running");
  routes["POST " + RP + "/pipeline/cancel"] = () =>
    Response.json({
      ...v,
      pipeline: { ...v.pipeline, status: "cancelled" },
      caps: {},
    });
  view(
    <TaskView initial={v} report={fx.reportData("running")} route={route()} />,
  );
  await clickButton("取消任务");
  expect(shell.confirm).toHaveBeenCalledWith(
    expect.objectContaining({ danger: true }),
  );
  expect(
    await screen.findByRole("heading", { name: "任务已取消" }),
  ).toBeInTheDocument();
});

test("paused and released states offer resume and a revision", async () => {
  const paused = { ...fx.pipelineView("running"), caps: { resume: true } };
  paused.pipeline = { ...paused.pipeline, status: "paused" };
  routes["POST " + RP + "/pipeline/resume"] = () =>
    Response.json(fx.pipelineView("running"));
  const a = view(
    <TaskView
      initial={paused}
      report={fx.reportData("running")}
      route={route()}
    />,
  );
  await clickButton("继续");
  expect(writes.at(-1).key).toBe("POST " + RP + "/pipeline/resume");
  a.unmount();
  routes["GET " + RP + "/revisions"] = () => Response.json(fx.history(true));
  view(
    <TaskView
      initial={fx.pipelineView("released")}
      report={fx.reportData("released")}
      route={route()}
    />,
  );
  expect(
    screen.getByRole("link", { name: "打开正式版" }).getAttribute("href"),
  ).toBe("#/reports/r/r-river/v/v1");
  await clickButton("开启修订");
  expect(writes.at(-1).key).toBe("POST " + RP + "/pipeline/start");
});

test("on phones the decision comes first and progress has its own tab", async () => {
  vi.stubGlobal("matchMedia", (query) => ({
    matches: /max-width/.test(query),
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }));
  const v = fx.pipelineView("gaps");
  view(<TaskView initial={v} report={fx.reportData("gaps")} route={route()} />);
  const tabs = screen.getByRole("tablist", { name: "报告任务视图" });
  expect(
    within(tabs)
      .getAllByRole("tab")
      .map((t) => t.textContent),
  ).toEqual(["整稿", "修订差异", "校审意见", "进度", "上下文"]);
  const first = document.querySelector(".dr-task-mobile").firstElementChild;
  expect(first).toHaveClass("dr-decision");
  fireEvent.click(within(tabs).getByRole("tab", { name: "进度" }));
  expect(screen.getByRole("list", { name: "AI 节点" })).toBeInTheDocument();
  fireEvent.click(within(tabs).getByRole("tab", { name: "上下文" }));
  expect(shell.navigate).toHaveBeenCalledWith(
    reportRoute("r-river", "context"),
  );
});

test("the context tab shows the frozen snapshot with approval details", async () => {
  vi.stubGlobal("matchMedia", (query) => ({
    matches: query.includes("1199"),
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }));
  view(
    <TaskView
      initial={fx.pipelineView("signoff")}
      report={fx.reportData("signoff")}
      route={route({ tab: "context" })}
    />,
  );
  expect(screen.getByText("演练编校资料 · 第 3 段")).toBeInTheDocument();
  expect(screen.getByText("批准：宋工")).toBeInTheDocument();
  expect(screen.getByText(/凭据：林工/)).toBeInTheDocument();
});

// ---------------------------------------------------------------- settings --
test("administrators set executors and optional gates", async () => {
  routes["GET " + SP + "/ai-config"] = () =>
    Response.json({
      rowVersion: 1,
      writerExecutor: { executorId: "codex" },
      reviewerExecutor: { executorId: "codex" },
      gates: { outline: false, humanReview: false },
      requireMaterials: true,
      availableExecutors: [
        { executorId: "codex", label: "Codex" },
        { executorId: "claude-code", label: "Claude Code" },
      ],
    });
  routes["PUT " + SP + "/ai-config"] = (body) => Response.json(body);
  const a = view(
    <Project route={{ page: "project", id: "p-river", tab: "settings" }} />,
  );
  expect(await screen.findByText(/校审独立性较弱/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("校审执行器"), {
    target: { value: "claude-code" },
  });
  fireEvent.click(screen.getByLabelText("确认提纲"));
  fireEvent.click(screen.getByLabelText("新建任务必须附资料"));
  await clickButton("保存 AI 流程设置");
  const put = writes.find((w) => w.key === "PUT " + SP + "/ai-config");
  expect(put.body).toMatchObject({
    rowVersion: 1,
    reviewerExecutor: { executorId: "claude-code" },
    gates: { outline: true },
    requireMaterials: false,
  });
  expect(put.body.availableExecutors).toBeUndefined();
  expect(screen.getByLabelText(/宋工 签发/)).toBeChecked();
  a.unmount();
});

// ------------------------------------------------- sign-off finishing ---
// A frozen sign-off whose native run has not closed yet. The stale decision
// object is kept on purpose: it must never bring the sign button back.
const pendingSignoff = ({ retry = false, retryAt, rowVersion = 6 } = {}) => {
  const v = fx.pipelineView("signoff");
  return {
    ...v,
    caps: { view: true, sign: true, returnTo: true, retrySignoff: retry },
    pipeline: {
      ...v.pipeline,
      status: "signed_pending_run",
      rowVersion,
      signoffRecovery: {
        releaseId: "rel_v1",
        decisionEventId: 77,
        retryAt: new Date(retryAt ?? Date.now() + 120000).toISOString(),
      },
    },
  };
};
const releasedAfter = (base, rowVersion = 8) => ({
  ...fx.pipelineView("released"),
  pipeline: {
    ...fx.pipelineView("released").pipeline,
    runId: base.pipeline.runId,
    runRevision: base.pipeline.runRevision + 1,
    rowVersion,
  },
});
const renderPending = (v) =>
  view(
    <TaskView initial={v} report={fx.reportData("signoff")} route={route()} />,
  );
const countPipelineReads = (reply) => {
  const reads = { n: 0 };
  routes["GET " + RP + "/pipeline"] = () => {
    reads.n += 1;
    return Response.json(reply());
  };
  return reads;
};

test("a finishing sign-off keeps the signed wording and offers nothing to people who may not retry", async () => {
  const reads = countPipelineReads(() => pendingSignoff());
  renderPending(pendingSignoff());
  expect(
    screen.getByRole("heading", { name: "已签发，流程正在收尾" }),
  ).toBeInTheDocument();
  expect(screen.getByText(/无需重复签发/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /签发/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "重试收尾" })).toBeNull();
  expect(screen.queryByText(/你无需操作/)).toBeNull();
  expect(writes).toEqual([]);
  expect(reads.n).toBe(0);
});

test("retry finishing sends only the frozen release and decision, never a new sign-off", async () => {
  const pending = pendingSignoff({ retry: true });
  let release;
  routes["POST " + RP + "/pipeline/retry-signoff"] = () =>
    new Promise((resolve) => {
      release = () => resolve(Response.json(releasedAfter(pending)));
    });
  renderPending(pending);
  expect(screen.getByText(/不会再次签发或生成新版本/)).toBeInTheDocument();
  const button = screen.getByRole("button", { name: "重试收尾" });
  // A double click before the first reply sends one request.
  await act(async () => {
    fireEvent.click(button);
    fireEvent.click(button);
  });
  expect(screen.getByRole("button", { name: "正在重试收尾…" })).toBeDisabled();
  await act(async () => release());
  expect(writes).toEqual([
    {
      key: "POST " + RP + "/pipeline/retry-signoff",
      body: { releaseId: "rel_v1", decisionEventId: 77 },
    },
  ]);
  expect(writes.some((w) => w.key.endsWith("/actions/sign"))).toBe(false);
  expect(
    await screen.findByRole("heading", { name: "已发布 v1" }),
  ).toBeInTheDocument();
});

test("a slow retry reply never replaces a newer state from the live stream", async () => {
  const pending = pendingSignoff({ retry: true });
  let release;
  routes["POST " + RP + "/pipeline/retry-signoff"] = () =>
    new Promise((resolve) => {
      release = () => resolve(Response.json(pendingSignoff({ retry: true })));
    });
  renderPending(pending);
  await clickButton("重试收尾");
  await act(async () =>
    SilentSource.all[0].emit("pipeline", releasedAfter(pending)),
  );
  expect(
    screen.getByRole("heading", { name: "已发布 v1" }),
  ).toBeInTheDocument();
  await act(async () => release());
  expect(
    screen.getByRole("heading", { name: "已发布 v1" }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("alert")).toBeNull();
});

test("a 409 or 403 retry reloads the current capabilities and says why", async () => {
  const pending = pendingSignoff({ retry: true });
  routes["POST " + RP + "/pipeline/retry-signoff"] = () =>
    Response.json({ code: "state_conflict" }, { status: 409 });
  const reads = countPipelineReads(() => releasedAfter(pending));
  const a = renderPending(pending);
  await clickButton("重试收尾");
  expect(reads.n).toBe(1);
  expect(
    await screen.findByRole("heading", { name: "已发布 v1" }),
  ).toBeInTheDocument();
  expect(screen.getByText(/签发决定或正式版本刚有变化/)).toBeInTheDocument();
  a.unmount();

  routes["POST " + RP + "/pipeline/retry-signoff"] = () =>
    Response.json({ code: "forbidden" }, { status: 403 });
  const readsB = countPipelineReads(() => pendingSignoff({ retry: false }));
  renderPending(pendingSignoff({ retry: true }));
  await clickButton("重试收尾");
  expect(readsB.n).toBe(1);
  expect(await screen.findByText(/你没有重试收尾的权限/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "重试收尾" })).toBeNull();
});

test("other retry errors keep the button and the signed state", async () => {
  routes["POST " + RP + "/pipeline/retry-signoff"] = () =>
    Response.json({}, { status: 503 });
  renderPending(pendingSignoff({ retry: true }));
  await clickButton("重试收尾");
  expect(await screen.findByRole("alert")).toBeInTheDocument();
  expect(
    screen.getByRole("heading", { name: "已签发，流程正在收尾" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "重试收尾" })).toBeEnabled();
});

test("capabilities are re-read once when retryAt passes, then the timer stops", async () => {
  vi.useFakeTimers();
  const now = Date.now();
  const reads = countPipelineReads(() =>
    pendingSignoff({ retry: true, retryAt: now + 60000 }),
  );
  renderPending(pendingSignoff({ retryAt: now + 60000 }));
  await act(async () => vi.advanceTimersByTimeAsync(59000));
  expect(reads.n).toBe(0);
  await act(async () => vi.advanceTimersByTimeAsync(3000));
  expect(reads.n).toBe(1);
  expect(screen.getByRole("button", { name: "重试收尾" })).toBeInTheDocument();
  await act(async () => vi.advanceTimersByTimeAsync(120000));
  expect(reads.n).toBe(1);
});

test("people who may not retry are told so after at most one re-check; leaving clears the timer", async () => {
  vi.useFakeTimers();
  const now = Date.now();
  const reads = countPipelineReads(() =>
    pendingSignoff({ retryAt: now + 60000 }),
  );
  const a = renderPending(pendingSignoff({ retryAt: now + 60000 }));
  await act(async () => vi.advanceTimersByTimeAsync(62000));
  expect(reads.n).toBe(1);
  expect(screen.getByText(/你无需操作/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /签发|重试收尾/ })).toBeNull();
  // One reconciliation in case the two clocks differ, then nothing more.
  await act(async () => vi.advanceTimersByTimeAsync(31000));
  expect(reads.n).toBe(2);
  await act(async () => vi.advanceTimersByTimeAsync(300000));
  expect(reads.n).toBe(2);
  a.unmount();

  const readsB = countPipelineReads(() => pendingSignoff());
  const b = renderPending(pendingSignoff({ retryAt: Date.now() + 60000 }));
  b.unmount();
  await act(async () => vi.advanceTimersByTimeAsync(120000));
  expect(readsB.n).toBe(0);
});

test("a background tab whose timer was held back checks when it returns", async () => {
  vi.useFakeTimers();
  const now = Date.now();
  const reads = countPipelineReads(() =>
    pendingSignoff({ retry: true, retryAt: now + 60000 }),
  );
  renderPending(pendingSignoff({ retryAt: now + 60000 }));
  // The clock moves on while the throttled timer has not fired yet.
  vi.setSystemTime(now + 90000);
  expect(reads.n).toBe(0);
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(reads.n).toBe(1);
  expect(screen.getByRole("button", { name: "重试收尾" })).toBeInTheDocument();
});

test("an incomplete recovery record never offers a retry", async () => {
  const v = pendingSignoff({ retry: true });
  v.pipeline = {
    ...v.pipeline,
    signoffRecovery: { releaseId: "", decisionEventId: "77" },
  };
  renderPending(v);
  expect(screen.queryByRole("button", { name: "重试收尾" })).toBeNull();
  expect(P.signoffRecovery(v)).toBeNull();
  expect(P.signoffRecovery(pendingSignoff({ retryAt: 0 }))).toMatchObject({
    releaseId: "rel_v1",
    decisionEventId: 77,
    retryAt: 0,
  });
});

test("dispatch failure retries the same task through start; context updates follow refreshContext only", async () => {
  const failed = {
    ...fx.pipelineView("released"),
    caps: { view: true, start: true, refreshContext: false },
  };
  failed.pipeline = {
    ...failed.pipeline,
    status: "dispatch_failed",
    rowVersion: 12,
  };
  routes["POST " + RP + "/pipeline/start"] = () =>
    Response.json({ ...failed, caps: { view: true } });
  view(
    <TaskView
      initial={failed}
      report={fx.reportData("released")}
      route={route({ tab: "context" })}
    />,
  );
  expect(screen.queryByRole("button", { name: "更新上下文…" })).toBeNull();
  await clickButton("重新派发");
  expect(writes.at(-1)).toMatchObject({
    key: "POST " + RP + "/pipeline/start",
    body: {
      expectedRowVersion: 12,
      expectedRunRevision: failed.pipeline.runRevision,
    },
  });
  expect(writes.some((w) => w.key.endsWith("/pipeline/context"))).toBe(false);
});
