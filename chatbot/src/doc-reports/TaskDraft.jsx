import React, { useEffect, useRef, useState } from "react";
import HarnessIcon from "../HarnessIcon";
import { api, reportPath } from "./http";
import { useEditor } from "./useEditor";
import { draftOrigin, relativeTime } from "./pipeline";
import { SafeHTML, useResource, useShell, useT } from "./ui";

// The full draft as the AI handed it back (server-rendered), with sources per
// section. A person may step in only while the AI is not writing.
export function TaskDraft({
  reportId,
  view,
  report,
  editSection,
  onEdit,
  onReport,
}) {
  const t = useT();
  // The route's id is authoritative for requests; the view only adds state.
  const id = reportId || view.pipeline.reportId;
  const draftId = view.pipeline.draft?.revisionId || "";
  const [epoch, setEpoch] = useState(0);
  const draft = useResource(
    (signal) =>
      api(
        reportPath(id) + "/revisions/draft?render=1",
        "GET",
        undefined,
        signal,
      ),
    [id, draftId, epoch],
  );
  // Any running AI step makes the text read-only; the server enforces the
  // same rule (caps.edit is false and section writes return 409).
  const writing = view.nodes?.some(
    (n) => n.status === "running" || n.status === "queued",
  );
  if (!draftId && !draft.value?.sections?.some((s) => s.body)) {
    return (
      <div className="dr-empty" role="status">
        <HarnessIcon
          name="doc"
          size={20}
          interactive={false}
          aria-hidden="true"
        />
        <strong>
          {writing
            ? t("AI 正在准备整稿", "AI is preparing the draft")
            : t("还没有整稿", "No draft yet")}
        </strong>
        <small>
          {t(
            "资料整理、提纲和成稿完成后，整稿会自动显示在这里。",
            "The full draft appears here after material, outline and writing steps finish.",
          )}
        </small>
        {writing && (
          <div className="dr-skeleton" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
        )}
      </div>
    );
  }
  if (!draft.value)
    return draft.error ? (
      <p role="alert">
        {draft.error.message}{" "}
        <button type="button" className="button" onClick={draft.retry}>
          {t("重试", "Retry")}
        </button>
      </p>
    ) : (
      <div
        className="dr-skeleton is-reading"
        role="status"
        aria-label={t("读取整稿", "Loading draft")}
      >
        <span />
        <span />
        <span />
        <span />
      </div>
    );
  const snap = draft.value;
  const origin = draftOrigin(view.pipeline.draft, view.pipeline, t);
  const sections = report?.sections || [];
  return (
    <article className="dr-reader" aria-labelledby="dr-reader-title">
      <header className="dr-reader-head">
        <h2 id="dr-reader-title">{snap.title || report?.report?.title}</h2>
        {origin && (
          <p className="dr-reader-meta">
            {origin.label && <span className="dr-chip">{origin.label}</span>}
            {[
              origin.kind,
              origin.executor,
              origin.context,
              origin.ingestedAt && relativeTime(origin.ingestedAt, t),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        )}
        {origin?.stale && (
          <p className="dr-inline-note" role="status" data-origin="stale">
            <HarnessIcon
              name="history"
              size={14}
              interactive={false}
              aria-hidden="true"
            />
            {origin.stale}
          </p>
        )}
        {writing && (
          <p className="dr-inline-note" role="status">
            <HarnessIcon
              name="lock"
              size={14}
              interactive={false}
              aria-hidden="true"
            />
            {t(
              "AI 正在工作，正文暂时只读。需要修改请先暂停。",
              "AI is working, so the text is read-only. Pause first to edit.",
            )}
          </p>
        )}
      </header>
      {snap.sections.map((s, i) => {
        const stored = sections.find((x) => x.sectionId === s.id);
        const sources = snap.sources?.[s.id] || [];
        return (
          <section
            key={s.id}
            id={"dr-sec-" + s.id}
            className="dr-reader-section"
            aria-labelledby={"dr-h-" + s.id}
          >
            {editSection === s.id && stored ? (
              <InterveneEditor
                reportId={id}
                section={stored}
                onClose={(saved) => {
                  onEdit("");
                  if (saved) {
                    setEpoch((n) => n + 1);
                    onReport?.();
                  }
                }}
              />
            ) : (
              <>
                <div className="dr-reader-section-head">
                  <h3 id={"dr-h-" + s.id}>{s.heading}</h3>
                  {view.caps?.edit && !writing && stored && (
                    <button
                      type="button"
                      className="button hui-btn-soft small"
                      onClick={() => onEdit(s.id)}
                    >
                      <HarnessIcon name="edit" size={14} />
                      {t("介入编辑", "Edit")}
                    </button>
                  )}
                </div>
                <SafeHTML html={snap.rendered?.[i] || ""} heading={s.heading} />
                {!!sources.length && (
                  <ol
                    className="dr-sources"
                    aria-label={s.heading + t(" 的来源", " sources")}
                  >
                    {sources.map((src) => (
                      <li key={src.marker}>
                        <HarnessIcon
                          name="paperclip"
                          size={12}
                          interactive={false}
                          aria-hidden="true"
                        />
                        {src.title}
                        <small> · {src.marker}</small>
                      </li>
                    ))}
                  </ol>
                )}
              </>
            )}
          </section>
        );
      })}
    </article>
  );
}

function InterveneEditor({ reportId, section, onClose }) {
  const t = useT(),
    shell = useShell();
  const [saved, setSaved] = useState(false);
  const session = useEditor(reportPath(reportId), section, () =>
    setSaved(true),
  );
  const { s, edit, flush, composition } = session;
  const first = useRef(null);
  useEffect(() => first.current?.focus(), []);
  const status = {
    saved: t("已保存", "Saved"),
    dirty: t("待保存", "Unsaved"),
    saving: t("保存中…", "Saving…"),
    failed: t("未保存", "Not saved"),
  }[s.status];
  async function close() {
    try {
      await flush();
      onClose(saved || s.status === "saved");
    } catch {
      /* status shows the error; keep editing */
    }
  }
  return (
    <div
      className="dr-intervene"
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === "s") {
          e.preventDefault();
          flush().catch(() => {});
        }
        if (e.key === "Escape") close();
      }}
    >
      <div className="dr-reader-section-head">
        <label
          className="dr-visually-hidden"
          htmlFor={"dr-edit-h-" + section.sectionId}
        >
          {t("章节标题", "Section title")}
        </label>
        <input
          id={"dr-edit-h-" + section.sectionId}
          ref={first}
          className="dr-edit-heading"
          value={s.heading}
          maxLength={300}
          onChange={(e) => edit({ heading: e.target.value })}
          onCompositionStart={() => composition(true)}
          onCompositionEnd={() => composition(false)}
        />
        <small role="status">{status}</small>
      </div>
      <label
        className="dr-visually-hidden"
        htmlFor={"dr-edit-b-" + section.sectionId}
      >
        {t("章节正文", "Section text")}
      </label>
      <textarea
        id={"dr-edit-b-" + section.sectionId}
        className="dr-body"
        value={s.body}
        onChange={(e) => edit({ body: e.target.value })}
        onCompositionStart={() => composition(true)}
        onCompositionEnd={() => composition(false)}
      />
      <p className="dr-muted">
        {t(
          "你的修改会作为人工修订保存，并在 AI 下一步开始前交接给它；AI 不会擅自改回。",
          "Your edit is saved as a human revision and handed to the AI before its next step. The AI will not revert it.",
        )}
      </p>
      {s.error && <p role="alert">{s.error}</p>}
      {s.remote && (
        <div className="dr-row">
          <button
            type="button"
            className="button"
            onClick={() => session.adopt(false)}
          >
            {t("采用服务器上的版本", "Use the server version")}
          </button>
          <button
            type="button"
            className="button"
            onClick={() => session.adopt(true)}
          >
            {t("用我的修改覆盖", "Keep my edit")}
          </button>
        </div>
      )}
      <div className="dr-row">
        <button type="button" className="button primary" onClick={close}>
          <HarnessIcon name="check" size={14} />
          {t("完成编辑", "Done")}
        </button>
        <button
          type="button"
          className="button"
          onClick={async () => {
            if (
              s.status === "saved" ||
              (await shell.confirm({
                title: t("放弃未保存的修改？", "Discard unsaved changes?"),
                danger: true,
                confirmText: t("放弃", "Discard"),
              }))
            ) {
              session.discard();
              onClose(saved);
            }
          }}
        >
          {t("取消", "Cancel")}
        </button>
      </div>
    </div>
  );
}
