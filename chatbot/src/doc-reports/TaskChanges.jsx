import React from "react";
import HarnessIcon from "../HarnessIcon";
import { api, reportPath } from "./http";
import { changesRoute } from "./route";
import { relativeTime } from "./pipeline";
import { Loading, useResource, useShell, useT } from "./ui";

// What changed between two points of the revision history, and who changed it.
export function TaskChanges({ reportId, view, route }) {
  const t = useT(),
    shell = useShell();
  // The route's id is authoritative for requests; the view only adds state.
  const id = reportId || view.pipeline.reportId,
    path = reportPath(id);
  const history = useResource(
    (signal) => api(path + "/revisions", "GET", undefined, signal),
    [path, view.pipeline.draft?.revisionId],
  );
  const points = history.value ? timeline(history.value, t) : [];
  const last = points[points.length - 1]?.ref,
    prev = points[points.length - 2]?.ref;
  const from = route.from || prev,
    to = route.to || last;
  const diff = useResource(
    (signal) =>
      from && to && from !== to
        ? api(
            path +
              "/diff?from=" +
              encodeURIComponent(from) +
              "&to=" +
              encodeURIComponent(to),
            "GET",
            undefined,
            signal,
          )
        : null,
    [path, from, to],
  );
  if (!history.value) return <Loading resource={history} />;
  if (points.length < 2)
    return (
      <div className="dr-empty" role="status">
        <HarnessIcon
          name="history"
          size={20}
          interactive={false}
          aria-hidden="true"
        />
        <strong>{t("还没有可对比的修订", "Nothing to compare yet")}</strong>
        <small>
          {t(
            "AI 交回第二稿或有人修改后，这里会显示差异。",
            "Differences appear after a second draft or a human edit.",
          )}
        </small>
      </div>
    );
  const pick = (which, ref) =>
    shell.navigate(
      changesRoute(
        id,
        which === "from" ? ref : from,
        which === "to" ? ref : to,
      ),
    );
  return (
    <div className="dr-changes">
      <ol
        className="dr-rev-line"
        aria-label={t("修订时间线", "Revision timeline")}
      >
        {points.map((pt) => (
          <li
            key={pt.ref}
            data-kind={pt.kind}
            data-selected={
              pt.ref === from ? "from" : pt.ref === to ? "to" : undefined
            }
          >
            <span className="dr-rev-dot" aria-hidden="true" />
            <div>
              <strong>{pt.label}</strong>
              <small>
                {pt.who} · {relativeTime(pt.at, t)}
              </small>
              {pt.relay && (
                <span className="dr-chip" data-tone="wait">
                  {t("测试中继", "Test relay")}
                </span>
              )}
            </div>
            <div className="dr-rev-pick">
              <button
                type="button"
                className="button small"
                aria-pressed={pt.ref === from}
                onClick={() => pick("from", pt.ref)}
              >
                {t("起点", "From")}
              </button>
              <button
                type="button"
                className="button small"
                aria-pressed={pt.ref === to}
                onClick={() => pick("to", pt.ref)}
              >
                {t("终点", "To")}
              </button>
            </div>
          </li>
        ))}
      </ol>
      <section className="dr-task-card" aria-labelledby="dr-diff-title">
        <h3 id="dr-diff-title">
          {labelOf(points, from)} → {labelOf(points, to)}
        </h3>
        {!diff.value ? (
          diff.value === null ? (
            <p className="dr-muted">
              {t("请选择两个不同的修订。", "Choose two different revisions.")}
            </p>
          ) : (
            <Loading resource={diff} />
          )
        ) : (
          <DiffBody diff={diff.value} />
        )}
      </section>
    </div>
  );
}

function labelOf(points, ref) {
  return points.find((p) => p.ref === ref)?.label || ref;
}

export function timeline(history, t) {
  const rows = [
    ...(history.revisions || []).map((r) => {
      const prov = r.provenance;
      const ai = r.kind === "ai_draft" || !!prov?.runId;
      return {
        ref: r.label,
        at: r.createdAt,
        kind: ai ? "ai" : "human",
        relay: !!prov?.isTestRelay,
        label: ai
          ? t("AI 稿 ", "AI draft ") +
            r.label +
            (prov?.attempt
              ? t(
                  "（第 " + prov.attempt + " 稿）",
                  " (attempt " + prov.attempt + ")",
                )
              : "")
          : t("修订 ", "Revision ") + r.label,
        who: ai
          ? prov?.isTestRelay
            ? t("测试中继（非模型）", "Test relay (not a model)")
            : prov?.executorLabel || "AI"
          : r.authorName || t("成员", "Member"),
      };
    }),
    ...(history.releases || []).map((r) => ({
      ref: r.label,
      at: r.createdAt,
      kind: "release",
      label: t("正式版 ", "Release ") + r.label,
      who: r.releasedByName || t("签发人", "Signer"),
    })),
  ];
  // Only rows the diff API can address are offered; a row without a usable
  // label or time is left out of the picker or ordered last, never guessed.
  const when = (row) => {
    const ms = Date.parse(row.at);
    return Number.isFinite(ms) ? ms : Infinity;
  };
  return rows
    .filter(
      (row) =>
        typeof row.ref === "string" && /^(rev-\d+|v\d+(\.\d+)?)$/.test(row.ref),
    )
    .sort((a, b) => when(a) - when(b));
}

export function DiffBody({ diff }) {
  const t = useT();
  if (!diff.files?.length && !diff.moved?.length)
    return (
      <p className="dr-muted">
        {t(
          "两个修订的章节内容一致。",
          "Both revisions have identical sections.",
        )}
      </p>
    );
  return (
    <>
      {diff.files?.map((f, i) => (
        <section key={i} className="dr-diff-file">
          <h4>{f.assetName}</h4>
          <ul aria-label={f.assetName + t(" 的变化", " changes")}>
            {f.lines.map(([kind, line], n) => (
              <li key={n} className={"dr-" + kind}>
                {kind !== "ctx" && (
                  <b>
                    {kind === "add"
                      ? t("新增：", "Added: ")
                      : t("删除：", "Removed: ")}
                  </b>
                )}
                {line}
              </li>
            ))}
          </ul>
        </section>
      ))}
      {diff.moved?.map((m, i) => (
        <p key={i} className="dr-muted">
          {m.heading} ·{" "}
          {t(
            "第 " + m.from + " 节 → 第 " + m.to + " 节",
            "section " + m.from + " → " + m.to,
          )}
        </p>
      ))}
    </>
  );
}
