import React from "react";
import HarnessIcon from "../HarnessIcon";
import { executorLabel, groupFindings } from "./pipeline";
import { useT } from "./ui";

const severity = {
  blocker: ["阻断", "Blocker", "bad"],
  major: ["重要", "Major", "wait"],
  minor: ["一般", "Minor", "idle"],
};

// Findings from the independent AI review, each with its quoted text, the
// evidence it relied on and what happened to it in later drafts.
export function TaskFindings({ view, onOpenSection }) {
  const t = useT();
  const { open, done } = groupFindings(view.findings);
  const review = view.nodes?.find((n) => n.id === "review");
  if (!open.length && !done.length)
    return (
      <div className="dr-empty" role="status">
        <HarnessIcon
          name="review"
          size={20}
          interactive={false}
          aria-hidden="true"
        />
        <strong>
          {review?.status === "running"
            ? t("独立校审进行中", "Independent review in progress")
            : review?.status === "succeeded"
              ? t("校审未提出意见", "The review raised no findings")
              : t("尚未进入独立校审", "Review has not started")}
        </strong>
        <small>
          {t(
            "校审 AI 与写作分开运行，只读整稿与上下文，并为每条意见附上依据。",
            "The reviewer runs separately from the writer, reads only the draft and context, and cites evidence for each finding.",
          )}
        </small>
      </div>
    );
  return (
    <div className="dr-findings">
      <p className="dr-findings-summary">
        {t("未解决 ", "Open ")}
        <strong>{open.length}</strong>
        {t(" · 已处理 ", " · Resolved ")}
        <strong>{done.length}</strong>
        {review?.executor?.label && (
          <>
            {" "}
            · {t("校审：", "Reviewer: ")}
            {executorLabel(review.executor, t)}
          </>
        )}
      </p>
      {[
        [open, t("未解决", "Open")],
        [done, t("已处理", "Resolved")],
      ].map(
        ([rows, title]) =>
          !!rows.length && (
            <section key={title} aria-label={title}>
              <h3 className="dr-subhead">{title}</h3>
              <ul className="dr-finding-list">
                {rows.map((f) => (
                  <Finding
                    key={f.id + ":" + f.round}
                    f={f}
                    onOpenSection={onOpenSection}
                  />
                ))}
              </ul>
            </section>
          ),
      )}
    </div>
  );
}

function Finding({ f, onOpenSection }) {
  const t = useT();
  const sev = severity[f.severity] || [
    f.severity || "—",
    f.severity || "—",
    "idle",
  ];
  if (f.raw)
    return (
      <li className="dr-finding" data-tone="idle">
        <strong>{f.raw.title}</strong>
        <pre>{f.raw.evidence}</pre>
      </li>
    );
  return (
    <li className="dr-finding" data-tone={sev[2]} data-status={f.status}>
      <div className="dr-finding-head">
        <span className="dr-chip" data-tone={sev[2]}>
          {t(sev[0], sev[1])}
        </span>
        <strong>{f.id}</strong>
        {f.heading && (
          <button
            type="button"
            className="dr-link-button"
            onClick={() => onOpenSection?.(f.sectionId)}
          >
            {f.heading}
          </button>
        )}
        <small>{t("第 " + f.round + " 轮", "Round " + f.round)}</small>
        {f.status === "resolved" && (
          <span className="dr-chip" data-tone="ok">
            {resolvedLabel(f)
              ? t(
                  "已处理 · " + resolvedLabel(f),
                  "Resolved · " + resolvedLabel(f),
                )
              : t("已处理", "Resolved")}
          </span>
        )}
      </div>
      <p className="dr-finding-problem">{f.problem}</p>
      {f.quote && (
        <blockquote>
          <small>{t("原文", "Text")}</small>
          {f.quote}
        </blockquote>
      )}
      {!!f.evidence?.length && (
        <div className="dr-evidence">
          <small>{t("依据", "Evidence")}</small>
          {f.evidence.map((e, i) => (
            <p key={i}>
              <HarnessIcon
                name="paperclip"
                size={12}
                interactive={false}
                aria-hidden="true"
              />
              <strong>{e.title || e.source}</strong>
              {e.excerpt && <>「{e.excerpt}」</>}
              {e.title && <small> · {e.source}</small>}
            </p>
          ))}
        </div>
      )}
      {!f.evidence?.length && (
        <p className="dr-muted" data-evidence="missing">
          {t("未附可核对的依据。", "No verifiable evidence attached.")}
        </p>
      )}
      {f.suggestion && (
        <p className="dr-muted">
          {t("建议：", "Suggestion: ")}
          {f.suggestion}
        </p>
      )}
    </li>
  );
}

// Only a version label the server gave is shown; internal ids are not.
function resolvedLabel(f) {
  const label = f.resolvedInLabel || f.resolvedIn;
  return typeof label === "string" && /^(rev-\d+|v\d+(\.\d+)?)$/.test(label)
    ? label
    : "";
}
