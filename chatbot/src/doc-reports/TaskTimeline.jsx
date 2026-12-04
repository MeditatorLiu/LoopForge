import React from "react";
import HarnessIcon from "../HarnessIcon";
import {
  describeNode,
  duration,
  executorLabel,
  nameOf,
  nodeRole,
} from "./pipeline";
import { useT } from "./ui";

// AI progress: one row per LOOP node, in run order. Scripts and approvals are
// shown as checks and human steps; agent rows name the executor that ran them.
export function TaskTimeline({ view }) {
  const t = useT();
  const nodes = view.nodes || [];
  const current = nodes.find((n) =>
    ["running", "waiting_approval", "failed", "paused"].includes(n.status),
  );
  return (
    <section
      className="dr-task-card dr-timeline"
      aria-labelledby="dr-timeline-title"
    >
      <div className="dr-card-head">
        <h3 id="dr-timeline-title">{t("AI 进度", "AI progress")}</h3>
        {view.pipeline.runId && (
          <a
            className="dr-quiet-link"
            href={"#/runs/" + encodeURIComponent(view.pipeline.runId)}
          >
            {t("运行详情", "Run details")}
            <HarnessIcon name="arrow-right" size={14} />
          </a>
        )}
      </div>
      <ol className="dr-steps" aria-label={t("AI 节点", "AI steps")}>
        {nodes.map((n) => {
          const meta = describeNode(n.status, t);
          const role = nodeRole[n.id];
          const isCurrent = current?.id === n.id;
          return (
            <li
              key={n.id}
              className="dr-step"
              data-tone={meta.tone}
              data-kind={n.kind}
              aria-current={isCurrent ? "step" : undefined}
            >
              <span className="dr-step-mark" aria-hidden="true">
                <HarnessIcon
                  name={
                    n.kind === "approval" && n.status === "pending"
                      ? "user"
                      : meta.icon
                  }
                  size={14}
                  interactive={false}
                />
              </span>
              <div className="dr-step-body">
                <div className="dr-step-title">
                  <strong>{nameOf(n, t)}</strong>
                  {n.attempt > 1 && (
                    <span
                      className="dr-chip"
                      title={t("第几次尝试", "Attempt")}
                    >
                      {n.id === "draft" && n.reworkCount
                        ? t("修订 #" + n.attempt, "Revision #" + n.attempt)
                        : "#" + n.attempt}
                    </span>
                  )}
                </div>
                <small className="dr-step-meta">
                  {[
                    role ? t(role[0], role[1]) : "",
                    n.kind === "agent" && executorLabel(n.executor, t),
                    n.durationMs != null && duration(n.durationMs, t),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
                {isCurrent && (n.activity || view.pipeline.activity) && (
                  <small className="dr-step-activity" aria-live="polite">
                    {n.activity || view.pipeline.activity}
                  </small>
                )}
                {n.summary && n.status === "succeeded" && (
                  <small className="dr-step-summary">{n.summary}</small>
                )}
                {n.gateDecision?.decision === "rework" && (
                  <small className="dr-step-summary" data-tone="wait">
                    {t("要求返工：", "Rework requested: ")}
                    {n.gateDecision.reason}
                  </small>
                )}
                {n.error?.message && (
                  <small className="dr-step-summary" data-tone="bad">
                    {n.error.message}
                  </small>
                )}
              </div>
              <span className="dr-step-state">{meta.label}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
