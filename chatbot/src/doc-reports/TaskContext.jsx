import React, { useEffect, useRef, useState } from "react";
import HarnessIcon from "../HarnessIcon";
import { api, spacePath } from "./http";
import { executorLabel, refreshContext, relativeTime } from "./pipeline";
import { useResource, useT } from "./ui";

const kinds = [
  ["brief", "目标与范围", "Goal and scope", "flag"],
  ["material", "资料", "Material", "paperclip"],
  ["knowledge", "知识（已批准）", "Knowledge (approved)", "layers"],
  ["glossary", "术语与模板", "Terms and templates", "tag"],
  ["template", "术语与模板", "Terms and templates", "tag"],
  ["decision", "已有决定", "Decisions", "check"],
  ["base", "上轮产物", "Earlier output", "history"],
  ["handoff", "人工修改交接", "Human edits", "user"],
];

// The context every AI step reads: one frozen snapshot, shared by everyone in
// the project. New material never changes it silently.
export function ContextRail({
  view,
  onView,
  onRefresh,
  openUpdate,
  setOpenUpdate,
}) {
  const t = useT();
  const p = view.pipeline,
    snap = p.contextSnapshot;
  const goal = p.goal || {};
  const groups = kinds
    .map(([kind, zh, en, icon]) => [
      kind,
      t(zh, en),
      icon,
      (snap?.items || []).filter((i) => i.kind === kind),
    ])
    .filter(([kind, , , rows]) => rows.length && kind !== "brief");
  const pending = p.pendingContextChanges || [];
  return (
    <section
      className="dr-task-card dr-context"
      aria-labelledby="dr-context-title"
    >
      <div className="dr-card-head">
        <h3 id="dr-context-title">{t("项目上下文", "Project context")}</h3>
        {snap && (
          <span className="dr-chip" title={snap.sha256}>
            C{snap.seq}
          </span>
        )}
      </div>
      <dl className="dr-goal">
        {goal.goal && (
          <>
            <dt>{t("目标", "Goal")}</dt>
            <dd>{goal.goal}</dd>
          </>
        )}
        {goal.scope && (
          <>
            <dt>{t("范围", "Scope")}</dt>
            <dd>{goal.scope}</dd>
          </>
        )}
        {goal.audience && (
          <>
            <dt>{t("读者", "Audience")}</dt>
            <dd>{goal.audience}</dd>
          </>
        )}
        {goal.deadline && (
          <>
            <dt>{t("截止", "Due")}</dt>
            <dd>{goal.deadline}</dd>
          </>
        )}
      </dl>
      {groups.map(([kind, label, icon, rows]) => (
        <details
          key={kind}
          className="dr-context-group"
          open={kind === "material"}
        >
          <summary>
            <HarnessIcon
              name={icon}
              size={14}
              interactive={false}
              aria-hidden="true"
            />
            <span>{label}</span>
            <small>{rows.length}</small>
          </summary>
          <ul>
            {rows.map((item) => (
              <li key={item.id}>
                <span>{item.title}</span>
                {item.authorization?.approvedBy && (
                  <small>
                    {t("批准：", "Approved by ")}
                    {item.authorization.approvedBy.name}
                  </small>
                )}
              </li>
            ))}
          </ul>
        </details>
      ))}
      {p.executors?.writer && (
        <p className="dr-context-foot">
          {t("写作 ", "Writer ")}
          {executorLabel(p.executors.writer, t)} · {t("校审 ", "Reviewer ")}
          {executorLabel(p.executors.reviewer, t)}
          {p.responsible?.name && (
            <>
              {" "}
              · {t("凭据：", "Credentials: ")}
              {p.responsible.name}
            </>
          )}
        </p>
      )}
      {snap && (
        <p className="dr-context-foot">
          {t("快照 ", "Snapshot ")}C{snap.seq} · {snap.itemCount}{" "}
          {t("项", "items")} · {relativeTime(snap.createdAt, t)}
          {snap.createdBy?.name && <> · {snap.createdBy.name}</>}
        </p>
      )}
      {!!pending.length && (
        <div className="dr-pending" role="status">
          <HarnessIcon
            name="warn-pulse"
            size={14}
            interactive={false}
            aria-hidden="true"
          />
          <div>
            <strong>
              {t(
                pending.length + " 项新变化尚未交给 AI",
                pending.length + " new changes are not yet used by AI",
              )}
            </strong>
            <ul>
              {pending.map((c) => (
                <li key={c.kind + c.id}>
                  {c.kind === "material_removed"
                    ? t("移除：", "Removed: ")
                    : t("新增：", "Added: ")}
                  {c.title}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      {view.caps?.refreshContext && !openUpdate && (
        <button
          type="button"
          className="button"
          onClick={() => setOpenUpdate(true)}
        >
          <HarnessIcon name="refresh" size={14} />
          {t("更新上下文…", "Update context…")}
        </button>
      )}
      {openUpdate && view.caps?.refreshContext && (
        <ContextUpdate
          view={view}
          onView={onView}
          onRefresh={onRefresh}
          onClose={() => setOpenUpdate(false)}
        />
      )}
      {!view.caps?.refreshContext && pending.length > 0 && (
        <p className="dr-muted">
          {view.nodes?.some((n) => n.status === "running")
            ? t(
                "AI 运行中不能更新上下文；暂停后再更新。",
                "Pause the pipeline before updating the context.",
              )
            : t(
                "由编写人或管理员更新上下文。",
                "A writer or administrator updates the context.",
              )}
        </p>
      )}
    </section>
  );
}

function ContextUpdate({ view, onView, onRefresh, onClose }) {
  const t = useT();
  const p = view.pipeline;
  const snap = p.contextSnapshot;
  const materials = useResource(
    (signal) =>
      api(
        spacePath(p.projectId) +
          "/materials?reportId=" +
          encodeURIComponent(p.reportId),
        "GET",
        undefined,
        signal,
      ),
    [p.projectId, p.reportId],
  );
  const inSnap = new Set(
    (snap?.items || [])
      .filter((i) => i.kind === "material" || i.kind === "glossary")
      .map((i) => i.id),
  );
  const suggested = new Set(
    (p.pendingContextChanges || [])
      .filter((c) => c.kind === "material_added")
      .map((c) => c.id),
  );
  const [add, setAdd] = useState(() => [...suggested]);
  const [remove, setRemove] = useState([]);
  const [from, setFrom] = useState(
    view.decision?.gate === "gaps" ? "organize" : "draft",
  );
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const box = useRef(null);
  useEffect(
    () => box.current?.querySelector("input,select,textarea")?.focus(),
    [],
  );
  const toggle = (list, set, id) =>
    set(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const candidates = (materials.value || []).filter(
    (m) => !inSnap.has(m.id) && m.textStatus !== "unsupported",
  );
  return (
    <div
      className="dr-context-update"
      ref={box}
      role="group"
      aria-label={t("更新上下文", "Update context")}
    >
      <h4>
        {t(
          "生成新快照 C" + ((snap?.seq || 0) + 1),
          "New snapshot C" + ((snap?.seq || 0) + 1),
        )}
      </h4>
      <fieldset>
        <legend>{t("加入资料", "Add material")}</legend>
        {!materials.value ? (
          <small role="status">
            {materials.error
              ? materials.error.message
              : t("读取中…", "Loading…")}
          </small>
        ) : candidates.length ? (
          candidates.map((m) => (
            <label key={m.id}>
              <input
                type="checkbox"
                checked={add.includes(m.id)}
                onChange={() => toggle(add, setAdd, m.id)}
              />
              {m.name}
            </label>
          ))
        ) : (
          <small>
            {t(
              "没有可加入的新资料。可先在项目「项目上下文」中上传。",
              "No new material. Upload it under Project context first.",
            )}
          </small>
        )}
      </fieldset>
      {!!inSnap.size && (
        <fieldset>
          <legend>{t("移出资料", "Remove material")}</legend>
          {(snap.items || [])
            .filter((i) => inSnap.has(i.id))
            .map((i) => (
              <label key={i.id}>
                <input
                  type="checkbox"
                  checked={remove.includes(i.id)}
                  onChange={() => toggle(remove, setRemove, i.id)}
                />
                {i.title}
              </label>
            ))}
        </fieldset>
      )}
      <label>
        {t("从哪一步重跑", "Rerun from")}
        <select value={from} onChange={(e) => setFrom(e.target.value)}>
          <option value="organize">
            {t(
              "资料整理（重新理解全部资料）",
              "Organize (re-read all material)",
            )}
          </option>
          <option value="outline">{t("提纲", "Outline")}</option>
          <option value="draft">
            {t("成稿（保留提纲，只改正文）", "Draft (keep the outline)")}
          </option>
        </select>
      </label>
      <label>
        {t("说明（交给 AI）", "Note for the AI")}
        <textarea
          rows={2}
          value={note}
          maxLength={2000}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      <div className="dr-row">
        <button
          type="button"
          className="button primary"
          disabled={busy || (!add.length && !remove.length && !note.trim())}
          onClick={async () => {
            setBusy(true);
            setError("");
            try {
              const next = await refreshContext(view, {
                add: add.map((id) => ({ kind: "material", id })),
                remove: remove.map((id) => ({ kind: "material", id })),
                rerunFrom: from,
                note: note.trim(),
              });
              if (!onView(next)) {
                let refreshed = false;
                try {
                  refreshed = !!(await onRefresh?.());
                } catch {
                  refreshed = false;
                }
                if (!refreshed) {
                  setError(
                    t(
                      "已提交，但暂时无法读取最新状态。请刷新页面查看结果，不要重复提交。",
                      "Submitted, but the latest state could not be read. Refresh the page to see the result; do not submit again.",
                    ),
                  );
                  return;
                }
              }
              onClose();
            } catch (e) {
              if (e.current) onView(e.current);
              setError(e.message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {t("生成新快照并重跑", "Create snapshot and rerun")}
        </button>
        <button
          type="button"
          className="button"
          onClick={onClose}
          disabled={busy}
        >
          {t("取消", "Cancel")}
        </button>
      </div>
    </div>
  );
}
