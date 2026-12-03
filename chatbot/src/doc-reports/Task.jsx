import React, { useEffect, useRef, useState } from "react";
import HarnessIcon from "../HarnessIcon";
import { api, reportPath } from "./http";
import { describeStatus, executorLabel, loadPipeline } from "./pipeline";
import { useReportLive } from "./useReportLive";
import { projectRoute, reportRoute, sectionRoute } from "./route";
import { Loading, Tabs, useResource, useShell, useT } from "./ui";
import { Workspace } from "./Workspace";
import { DecisionCard } from "./TaskDecision";
import { ConvertBanner } from "./Convert";
import { TaskTimeline } from "./TaskTimeline";
import { TaskDraft } from "./TaskDraft";
import { TaskChanges } from "./TaskChanges";
import { TaskFindings } from "./TaskFindings";
import { ContextRail } from "./TaskContext";

// Whether the decision card is on screen; the phone's sticky sign-off shortcut
// only appears once the card has scrolled away.
function useCardVisible(active) {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    if (!active || typeof IntersectionObserver === "undefined") return;
    const card = document.querySelector(".dr-task-mobile .dr-decision");
    if (!card) return;
    const io = new IntersectionObserver(
      ([entry]) => setVisible(entry.isIntersecting),
      { threshold: 0.15 },
    );
    io.observe(card);
    return () => io.disconnect();
  }, [active]);
  return active ? visible : true;
}

export function useMedia(query) {
  const get = () =>
    typeof window !== "undefined" && window.matchMedia
      ? window.matchMedia(query).matches
      : false;
  const [matches, setMatches] = useState(get);
  useEffect(() => {
    if (!window.matchMedia) return;
    const m = window.matchMedia(query);
    const on = () => setMatches(m.matches);
    on();
    m.addEventListener?.("change", on);
    return () => m.removeEventListener?.("change", on);
  }, [query]);
  return matches;
}

// A report opens as an AI task when it has a pipeline. Reports written by hand
// keep the original workbench.
export function ReportPage({ route }) {
  const loaded = useResource(
    async (signal) => {
      const view = await loadPipeline(route.id, signal);
      if (!view?.pipeline) return { manual: true, conversion: view };
      const report = await api(reportPath(route.id), "GET", undefined, signal);
      return { view, report };
    },
    [route.id],
  );
  if (!loaded.value) return <Loading resource={loaded} />;
  if (loaded.value.manual)
    return (
      <>
        {loaded.value.conversion?.caps?.convert && (
          <ConvertBanner id={route.id} onStarted={loaded.retry} />
        )}
        <Workspace route={route} />
      </>
    );
  return (
    <TaskView
      initial={loaded.value.view}
      report={loaded.value.report}
      route={route}
    />
  );
}

export function TaskView({ initial, report: initialReport, route }) {
  const t = useT(),
    shell = useShell();
  const live = useReportLive(route.id, initial);
  const view = live.view,
    p = view.pipeline;
  const [report, setReport] = useState(initialReport);
  const [openUpdate, setOpenUpdate] = useState(false);
  const [mobileTab, setMobileTab] = useState(
    view.decision ? "draft" : "progress",
  );
  const compact = useMedia("(max-width: 1199px)");
  const mobile = useMedia("(max-width: 760px)");
  const lastDraft = useRef(p.draft?.revisionId);
  async function reloadReport() {
    try {
      setReport(await api(reportPath(route.id)));
    } catch {
      /* keep the last copy; the live view still shows status */
    }
  }
  useEffect(() => {
    if (p.draft?.revisionId !== lastDraft.current) {
      lastDraft.current = p.draft?.revisionId;
      reloadReport();
    }
  }, [p.draft?.revisionId]);
  // Signing freezes a release and changes the report state; re-read it once
  // the view says so (the sign reply's own report copy is not relied upon).
  const lastStatus = useRef(p.status);
  useEffect(() => {
    if (p.status === lastStatus.current) return;
    lastStatus.current = p.status;
    if (p.status === "released" || p.status === "signed_pending_run")
      reloadReport();
  }, [p.status]);
  const status = describeStatus(p.status, t);
  const relay =
    p.executors?.writer?.isTestRelay || p.executors?.reviewer?.isTestRelay;
  const tab = route.tab || "draft";
  const go = (next) => shell.navigate(reportRoute(route.id, next));
  const openContext = () => {
    setOpenUpdate(true);
    if (compact) go("context");
  };
  const findingsOpen = (view.findings || []).filter(
    (f) => f.status !== "resolved" && f.status !== "dismissed",
  ).length;
  const tabs = [
    ["draft", t("整稿", "Draft")],
    ["changes", t("修订差异", "Changes")],
    [
      "review",
      t("校审意见", "Review") + (findingsOpen ? " · " + findingsOpen : ""),
    ],
    ...(compact ? [["context", t("上下文", "Context")]] : []),
  ];
  const editSection = route.section || "";
  const main =
    tab === "changes" ? (
      <TaskChanges reportId={route.id} view={view} route={route} />
    ) : tab === "review" ? (
      <TaskFindings
        view={view}
        onOpenSection={(sid) =>
          sid && shell.navigate(reportRoute(route.id) + "#dr-sec-" + sid)
        }
      />
    ) : tab === "context" && compact ? (
      <ContextRail
        view={view}
        onView={live.apply}
        onRefresh={live.refresh}
        openUpdate={openUpdate}
        setOpenUpdate={setOpenUpdate}
      />
    ) : (
      <TaskDraft
        reportId={route.id}
        view={view}
        report={report}
        editSection={editSection}
        onEdit={(sid) =>
          shell.navigate(
            sid ? sectionRoute(route.id, sid) : reportRoute(route.id),
          )
        }
        onReport={() =>
          Promise.allSettled([
            reloadReport(),
            loadPipeline(route.id).then(live.offer),
          ])
        }
      />
    );
  const decisionCard = (
    <DecisionCard
      view={view}
      onView={live.apply}
      onOffer={live.offer}
      onRefresh={live.refresh}
      onOpenContext={openContext}
      compact={mobile}
    />
  );
  // Once a release is frozen there is nothing left to sign, whatever a
  // lingering decision object says.
  const signReady =
    p.status === "awaiting_signoff" &&
    view.decision?.gate === "signoff" &&
    view.caps?.sign;
  const cardVisible = useCardVisible(mobile && signReady);
  return (
    <div
      className="dr-task"
      data-tone={status.tone}
      data-relay={relay ? "true" : undefined}
    >
      {relay && (
        <div className="dr-relay" role="note">
          <HarnessIcon
            name="flask"
            size={16}
            interactive={false}
            aria-hidden="true"
          />
          <div>
            <strong>
              {t(
                "测试中继：本稿不是真实模型结果",
                "Test relay: this draft is not real model output",
              )}
            </strong>
            <small>
              {t(
                "写作或校审由隔离验收环境中的测试中继代答，仅用于验证流程。",
                "Writing or review was answered through the isolated acceptance relay, only to verify the workflow.",
              )}
            </small>
          </div>
        </div>
      )}
      <header className="dr-task-head">
        <nav className="dr-crumbs" aria-label={t("位置", "Location")}>
          <a href={projectRoute(p.projectId)}>
            {p.projectName || t("项目", "Project")}
          </a>
          <HarnessIcon
            name="chevron-right"
            size={12}
            interactive={false}
            aria-hidden="true"
          />
          <span>{t("报告任务", "Report task")}</span>
        </nav>
        <div className="dr-task-title">
          <h2>{report?.report?.title}</h2>
          <span className="dr-status" data-tone={status.tone} role="status">
            <HarnessIcon
              name={status.icon}
              size={14}
              interactive={false}
              aria-hidden="true"
            />
            {status.label}
          </span>
        </div>
        <p className="dr-task-meta">
          {p.goal?.goal && <span className="dr-task-goal">{p.goal.goal}</span>}
          {p.goal?.deadline && (
            <span>
              {t("截止 ", "Due ")}
              {p.goal.deadline}
            </span>
          )}
          {!!p.signers?.length && (
            <span>
              {t("签发人 ", "Signer ")}
              {p.signers.map((s) => s.name).join("、")}
            </span>
          )}
          <span className="dr-meta-extra">
            {p.executors?.writer && (
              <span>
                {t("写作 ", "Writer ")}
                {executorLabel(p.executors.writer, t)} ·{" "}
                {t("校审 ", "Reviewer ")}
                {executorLabel(p.executors.reviewer, t)}
              </span>
            )}
            {p.issueNumber && (
              <a
                href={"?issueId=" + encodeURIComponent(p.issueId) + "#/issues"}
              >
                {t("需求 #", "Requirement #")}
                {p.issueNumber}
              </a>
            )}
            {p.origin?.kind === "main_bot" && p.origin.conversationId && (
              <a
                href={
                  "#/collaboration/" +
                  encodeURIComponent(p.origin.conversationId)
                }
              >
                <HarnessIcon
                  name="chat"
                  size={12}
                  interactive={false}
                  aria-hidden="true"
                />
                {t("由 Main Bot 会话发起", "Started from Main Bot")}
              </a>
            )}
          </span>
        </p>
      </header>
      {live.status !== "live" && live.status !== "connecting" && (
        <p className="dr-live-note" role="status">
          <HarnessIcon
            name="refresh"
            size={14}
            interactive={false}
            aria-hidden="true"
          />
          {live.status === "polling"
            ? t(
                "实时更新中断，正在定时刷新。",
                "Live updates are interrupted; refreshing periodically.",
              )
            : t(
                "实时更新中断，正在重连…",
                "Live updates interrupted. Reconnecting…",
              )}
        </p>
      )}
      {mobile ? (
        <div className="dr-task-mobile">
          {view.decision && decisionCard}
          <Tabs
            label={t("报告任务视图", "Report task views")}
            items={[
              ...tabs.filter(([k]) => k !== "context"),
              ["progress", t("进度", "Progress")],
              ["context", t("上下文", "Context")],
            ]}
            value={mobileTab === "progress" ? "progress" : tab}
            change={(k) => {
              if (k === "progress") return setMobileTab("progress");
              setMobileTab(k);
              go(k);
            }}
          />
          <div className="dr-task-main">
            {mobileTab === "progress" ? (
              <>
                {!view.decision && decisionCard}
                <TaskTimeline view={view} />
              </>
            ) : (
              main
            )}
          </div>
          {signReady && !cardVisible && (
            <div className="dr-sticky-action">
              <button
                type="button"
                className="button primary"
                onClick={() => {
                  setMobileTab("draft");
                  document.querySelector(".dr-decision .dr-sign")?.focus();
                  document
                    .querySelector(".dr-decision")
                    ?.scrollIntoView({ block: "start" });
                }}
              >
                <HarnessIcon name="gate" size={14} />
                {t("去签发", "Go to sign-off")}
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className={"dr-task-grid" + (compact ? " is-compact" : "")}>
          {!compact && (
            <aside
              className="dr-task-context"
              aria-label={t("项目上下文", "Project context")}
            >
              <ContextRail
                view={view}
                onView={live.apply}
                onRefresh={live.refresh}
                openUpdate={openUpdate}
                setOpenUpdate={setOpenUpdate}
              />
            </aside>
          )}
          <main className="dr-task-main">
            <Tabs
              label={t("报告任务视图", "Report task views")}
              items={tabs}
              value={tab}
              change={go}
            />
            {main}
          </main>
          <aside
            className="dr-task-side"
            aria-label={t("进度与决定", "Progress and decisions")}
          >
            {decisionCard}
            <TaskTimeline view={view} />
          </aside>
        </div>
      )}
    </div>
  );
}
