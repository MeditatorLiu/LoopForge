// LF_DOC_REPORTS_FIXTURE — in-browser stand-in for the report API, used only by
// doc-reports-fixtures.html during frontend development. It is not the
// backend, not the relay, and not acceptance evidence.
import * as d from "./data";

export function installFixtures(scenario) {
  const state = {
    scenario,
    view:
      scenario === "manual" ||
      scenario === "project" ||
      scenario === "composer-ready"
        ? null
        : d.pipelineView(scenario),
    listeners: new Set(),
  };
  const json = (status, body) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  const push = () => {
    for (const fn of state.listeners) fn(state.view);
  };
  const bump = (patch) => {
    const v = state.view;
    state.view = {
      ...v,
      ...patch,
      pipeline: {
        ...v.pipeline,
        ...(patch.pipeline || {}),
        runRevision: v.pipeline.runRevision + 1,
        rowVersion: v.pipeline.rowVersion + 1,
      },
    };
    push();
    return state.view;
  };

  window.fetch = async (input, init = {}) => {
    const url = new URL(
      typeof input === "string" ? input : input.url,
      location.origin,
    );
    const path = url.pathname,
      method = (init.method || "GET").toUpperCase();
    const body =
      init.body && typeof init.body === "string" ? JSON.parse(init.body) : {};
    await new Promise((r) => setTimeout(r, 120));
    if (path === "/api/auth/current")
      return json(200, {
        authRequired: true,
        user: { id: 11, loginName: "lin" },
      });
    if (path === "/api/projects")
      return json(200, [
        {
          id: "p-river",
          name: d.space.name,
          ownerId: 11,
          members: d.users.map((u) => ({ userId: u.userId })),
        },
      ]);
    if (path === "/api/users")
      return json(
        200,
        d.users.map((u) => ({ id: u.userId, loginName: u.name })),
      );
    const sp = "/api/doc-report-spaces/p-river";
    if (path === sp) return json(200, d.space);
    if (path === sp + "/reports") return json(200, d.projectReports);
    if (path === sp + "/queue") return json(200, []);
    if (path === sp + "/decisions")
      return json(200, [
        {
          reportId: "r-river",
          title: "澄湾河段 11 月监测月报",
          status: "awaiting_signoff",
          gate: "signoff",
          nodeName: "签发",
          since: new Date().toISOString(),
        },
      ]);
    if (path === sp + "/materials") return json(200, d.materials);
    if (path === sp + "/ai-readiness")
      return json(
        200,
        d.readiness(scenario === "composer-ready" ? "ready" : "blocked"),
      );
    if (path === sp + "/ai-config")
      return json(200, {
        rowVersion: 1,
        writerExecutor: { executorId: "codex" },
        reviewerExecutor: { executorId: "claude-code" },
        gates: { outline: false, humanReview: false },
        requireMaterials: true,
        availableExecutors: [
          { executorId: "codex", label: "Codex", isTestRelay: false },
          {
            executorId: "claude-code",
            label: "Claude Code",
            isTestRelay: false,
          },
        ],
      });
    if (path === sp + "/tasks" && method === "POST") {
      if (scenario !== "composer-ready") {
        state.view = d.pipelineView("blocked");
      } else state.view = d.pipelineView("running");
      return json(201, { report: { id: "r-river" }, pipeline: state.view });
    }
    if (path.startsWith(sp)) return json(200, []);
    const rp = "/api/doc-reports/r-river";
    if (path === rp + "/pipeline") {
      if (method === "GET")
        return json(
          200,
          state.view || {
            pipeline: null,
            conversion: { allowed: true, reason: "" },
            caps: { convert: true, view: true },
          },
        );
      state.view = d.pipelineView("running");
      return json(201, state.view);
    }
    if (path === rp)
      return json(
        200,
        d.reportData(
          state.view?.pipeline?.status === "released" ? "released" : scenario,
        ),
      );
    if (path === rp + "/revisions/draft")
      return json(
        200,
        d.draftSnapshot(
          d.reportData(scenario).sections.length
            ? d.reportData(scenario).sections
            : [],
        ),
      );
    if (path === rp + "/revisions")
      return json(200, d.history(state.view?.pipeline?.status === "released"));
    if (path === rp + "/diff") return json(200, d.diff);
    if (path === rp + "/actions/sign") {
      if (!body.idempotencyKey) return json(400, { code: "invalid_request" });
      // Same envelope as the backend: {pipeline: PipelineView, release, report, decisionEventId}.
      const label = body.bump === "minor" ? "v0.1" : "v1";
      const signed = bump({
        pipeline: {
          status: "released",
          latestReleaseLabel: label,
          statusSince: new Date().toISOString(),
        },
        decision: null,
        caps: {
          ...state.view.caps,
          sign: false,
          returnTo: false,
          start: true,
        },
      });
      return json(200, {
        pipeline: signed,
        release: { id: "rel_1", reportId: "r-river", label },
        report: d.reportData("released").report,
        decisionEventId: 41,
      });
    }
    if (path === rp + "/pipeline/decide") {
      if (body.decisionId !== state.view?.decision?.id)
        return json(409, {
          code: "decision_conflict",
          current: {
            ...state.view,
            lastDecision: {
              actor: { name: "王工" },
              action: "return",
              at: new Date().toISOString(),
            },
          },
        });
      return json(
        200,
        bump({
          pipeline: { status: "running", writing: true },
          decision: null,
          caps: { ...state.view.caps, pause: true, cancel: true, sign: false },
        }),
      );
    }
    if (path.startsWith(rp + "/pipeline/"))
      return json(
        200,
        bump({
          pipeline: { status: "running", writing: true },
          decision: null,
        }),
      );
    if (path.startsWith(rp))
      return json(
        200,
        path.endsWith("/comments") || path.endsWith("/suggestions") ? [] : {},
      );
    return json(404, { code: "not_found" });
  };

  class FixtureEventSource {
    constructor() {
      this.handlers = {};
      this.fn = (view) => view && this.emit("pipeline", view);
      state.listeners.add(this.fn);
      setTimeout(() => state.view && this.emit("snapshot", state.view), 60);
    }
    emit(type, data) {
      for (const h of this.handlers[type] || [])
        h({ type, data: JSON.stringify(data) });
    }
    addEventListener(type, h) {
      (this.handlers[type] ||= []).push(h);
    }
    close() {
      state.listeners.delete(this.fn);
    }
  }
  window.EventSource = FixtureEventSource;
  return state;
}
