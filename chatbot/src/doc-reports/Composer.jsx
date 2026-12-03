import React, { useRef, useState } from "react";
import HarnessIcon from "../HarnessIcon";
import { api, spacePath } from "./http";
import { newUUID } from "./ids";
import { createTask, executorLabel, readiness } from "./pipeline";
import { reportRoute } from "./route";
import { Blockers } from "./TaskDecision";
import { useResource, useShell, useT } from "./ui";

// Hand the AI one brief and its material; the pipeline does the rest.
// Without a usable executor the task can be saved but never started, and no
// simulated output is offered in its place.
export function TaskComposer({ space }) {
  const t = useT(),
    shell = useShell();
  const pid = space.projectId;
  const ready = useResource(
    (signal) => readiness(pid, signal),
    [pid],
  );
  const materials = useResource(
    (signal) => api(spacePath(pid) + "/materials", "GET", undefined, signal),
    [pid],
  );
  const signerPool = eligible(space, "signer");
  const fallbackPool = signerPool.length ? [] : eligible(space, "reviewer");
  const me = shell.user()?.id;
  const [title, setTitle] = useState(""),
    [goal, setGoal] = useState(""),
    [scope, setScope] = useState(""),
    [audience, setAudience] = useState(""),
    [deadline, setDeadline] = useState(""),
    [template, setTemplate] = useState("standard"),
    [picked, setPicked] = useState([]),
    [signers, setSigners] = useState(() => {
      const first = (signerPool.length ? signerPool : fallbackPool).find(
        (m) => m.userId !== me,
      );
      return first ? [first.userId] : [];
    }),
    [more, setMore] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const draftKey = useRef(newUUID());
  const r = ready.value;
  const canStart = !!r && r.ready;
  const valid =
    title.trim() &&
    goal.trim() &&
    signers.length &&
    (picked.length || r?.requireMaterials === false);
  async function submit() {
    setBusy(true);
    setError("");
    try {
      const out = await createTask(
        pid,
        {
          title: title.trim(),
          goal: goal.trim(),
          scope: scope.trim(),
          audience: audience.trim(),
          deadline,
          template,
          materialIds: picked,
          knowledgeBindingIds: [],
          writerIds: me ? [me] : [],
          reviewerIds: [],
          signerIds: signers,
          start: true,
          origin: { kind: "report_page" },
        },
        draftKey.current,
      );
      shell.navigate(reportRoute(out.report.id));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  const pool = signerPool.length ? signerPool : fallbackPool;
  return (
    <section className="dr-composer" aria-labelledby="dr-composer-title">
      <h3 id="dr-composer-title">{t("新报告任务", "New report task")}</h3>
      <label className="dr-composer-title">
        <span className="dr-composer-label">
          {t("报告标题", "Report title")}
        </span>
        <input
          value={title}
          maxLength={300}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={t(
            "例如：澄湾河段 11 月监测月报",
            "e.g. November river monitoring report",
          )}
        />
      </label>
      <label className="dr-composer-goal">
        <span className="dr-composer-label">
          {t("要 AI 写成什么样？", "What should the AI write?")}
        </span>
        <textarea
          rows={3}
          value={goal}
          maxLength={4000}
          onChange={(e) => setGoal(e.target.value)}
          placeholder={t(
            "目标、读者、必须写清的结论，以及不在范围内的内容。",
            "Goal, readers, conclusions it must state, and what is out of scope.",
          )}
        />
      </label>
      {more && (
        <div className="dr-composer-more">
          <label>
            <span>{t("范围", "Scope")}</span>
            <input
              value={scope}
              maxLength={1000}
              onChange={(e) => setScope(e.target.value)}
            />
          </label>
          <label>
            <span>{t("读者", "Audience")}</span>
            <input
              value={audience}
              maxLength={200}
              onChange={(e) => setAudience(e.target.value)}
            />
          </label>
          <label>
            <span>{t("截止日期", "Due date")}</span>
            <input
              type="date"
              value={deadline}
              onChange={(e) => setDeadline(e.target.value)}
            />
          </label>
          <label>
            <span>{t("模板", "Template")}</span>
            <select
              value={template}
              onChange={(e) => setTemplate(e.target.value)}
            >
              <option value="standard">{t("标准模板", "Standard")}</option>
              <option value="blank">
                {t("由 AI 拟定结构", "Let the AI structure it")}
              </option>
            </select>
          </label>
        </div>
      )}
      <fieldset className="dr-composer-materials">
        <legend>
          <HarnessIcon
            name="paperclip"
            size={14}
            interactive={false}
            aria-hidden="true"
          />
          {t("交给 AI 的资料", "Material for the AI")}
          <small>
            {picked.length
              ? t("已选 " + picked.length, picked.length + " selected")
              : ""}
          </small>
        </legend>
        {!materials.value ? (
          <small role="status">
            {materials.error
              ? materials.error.message
              : t("读取中…", "Loading…")}
          </small>
        ) : materials.value.length ? (
          <div className="dr-pills">
            {materials.value.map((m) => (
              <label
                key={m.id}
                className="dr-pill"
                data-checked={picked.includes(m.id) ? "true" : undefined}
              >
                <input
                  type="checkbox"
                  checked={picked.includes(m.id)}
                  disabled={m.textStatus === "unsupported"}
                  onChange={() =>
                    setPicked(
                      picked.includes(m.id)
                        ? picked.filter((x) => x !== m.id)
                        : [...picked, m.id],
                    )
                  }
                />
                {m.name}
              </label>
            ))}
          </div>
        ) : (
          <small>
            {t(
              "项目还没有资料。请先在「项目上下文」上传。",
              "No material yet. Upload it under Project context.",
            )}
          </small>
        )}
      </fieldset>
      <div className="dr-composer-row">
        <label className="dr-composer-signer">
          <span>{t("签发人", "Signer")}</span>
          <select
            value={signers[0] || ""}
            onChange={(e) =>
              setSigners(e.target.value ? [Number(e.target.value)] : [])
            }
          >
            <option value="">{t("选择签发人", "Choose a signer")}</option>
            {pool.map((m) => (
              <option
                key={m.userId}
                value={m.userId}
                disabled={m.userId === me && !space.settings?.allowSelfReview}
              >
                {m.name}
                {m.userId === me ? t("（本人）", " (you)") : ""}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="button hui-btn-soft small"
          aria-expanded={more}
          onClick={() => setMore(!more)}
        >
          {more
            ? t("收起", "Fewer options")
            : t("范围、读者、期限…", "Scope, audience, due date…")}
        </button>
      </div>
      {!signerPool.length && (
        <small className="dr-muted">
          {t(
            "尚无「签发」资格成员，暂从校审资格成员中选择；请管理员在设置中授予签发资格。",
            "No member has the signer role yet; reviewers are listed. Ask an administrator to grant it in Settings.",
          )}
        </small>
      )}
      <div className="dr-composer-foot">
        <Readiness resource={ready} />
        <button
          type="button"
          className="button primary"
          disabled={!valid || busy || !r}
          onClick={submit}
        >
          <HarnessIcon name={canStart ? "play" : "save"} size={14} />
          {busy
            ? t("提交中…", "Submitting…")
            : canStart
              ? t("交给 AI 开始", "Start with AI")
              : t("保存任务（等待 AI 接入）", "Save task (waiting for AI)")}
        </button>
      </div>
      {r && !r.ready && <Blockers blockers={r.blockers} />}
      {error && <p role="alert">{error}</p>}
      <p className="dr-muted dr-composer-alt">
        <HarnessIcon
          name="chat"
          size={12}
          interactive={false}
          aria-hidden="true"
        />
        {t(
          "也可以在项目的 Main Bot 会话里交代报告任务，两处创建的是同一种任务。",
          "You can also brief the task in the project's Main Bot conversation; both create the same task.",
        )}{" "}
        <a href="#/collaboration">{t("打开项目会话", "Open conversation")}</a>
      </p>
    </section>
  );
}

function Readiness({ resource }) {
  const t = useT();
  const r = resource.value;
  if (resource.error)
    return (
      <span className="dr-ready" data-tone="bad" role="alert">
        {resource.error.message}{" "}
        <button type="button" className="button" onClick={resource.retry}>
          {t("重试", "Retry")}
        </button>
      </span>
    );
  if (!r)
    return (
      <span className="dr-ready" data-tone="idle" role="status">
        {t("正在检查 AI 可用性…", "Checking AI availability…")}
      </span>
    );
  const w = r.executors?.writer,
    v = r.executors?.reviewer;
  return (
    <span className="dr-ready" data-tone={r.ready ? "ok" : "bad"} role="status">
      <HarnessIcon
        name={r.ready ? "check" : "server-unavailable"}
        size={14}
        interactive={false}
        aria-hidden="true"
      />
      <span>
        {t("写作 ", "Writer ")}
        {executorLabel(w, t) || "—"}
        {w?.credentialSubject?.name &&
          t(
            "（" + w.credentialSubject.name + " 的凭据）",
            " (" + w.credentialSubject.name + "'s credentials)",
          )}
        {" · "}
        {t("校审 ", "Reviewer ")}
        {executorLabel(v, t) || "—"}
        {" · "}
        {r.ready ? t("可用", "available") : t("不可用", "unavailable")}
      </span>
    </span>
  );
}

function eligible(space, role) {
  const ids = new Set(
    (space.roles || [])
      .filter((g) => g.role === role && !g.stale)
      .map((g) => g.userId),
  );
  return (space.members || []).filter((m) => ids.has(m.userId));
}
