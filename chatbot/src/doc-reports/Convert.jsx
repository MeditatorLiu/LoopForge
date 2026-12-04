import React, { useRef, useState } from "react";
import HarnessIcon from "../HarnessIcon";
import { api, reportPath, spacePath } from "./http";
import { conversionError, convertReport, viewFrom } from "./pipeline";
import { useResource, useShell, useT } from "./ui";

// Hand a hand-written report to the AI pipeline. Everything the AI may use is
// chosen explicitly: nothing is pre-ticked and no signer is picked for you.
// The base (latest revision, or the latest release for a published report),
// the report id, its sections and its frozen versions stay as they are.
export function ConvertBanner({ id, onStarted }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <section className="dr-convert" aria-labelledby="dr-convert-title">
      <div className="dr-card-head">
        <div>
          <h3 id="dr-convert-title">
            {t("这份报告由人工流程创建", "This report was written by hand")}
          </h3>
          <small>
            {t(
              "可以交给 AI 继续修订：以当前最新稿为底稿，报告编号、章节和已发布版本全部保留。",
              "Hand it to AI for revision. The latest text is the base; the report id, sections and released versions are kept.",
            )}
          </small>
        </div>
        {!open && (
          <button
            type="button"
            className="button"
            onClick={() => setOpen(true)}
          >
            <HarnessIcon name="sparkles" size={14} />
            {t("交给 AI 继续修订", "Revise with AI")}
          </button>
        )}
      </div>
      {open && (
        <ConvertForm
          id={id}
          onStarted={onStarted}
          onCancel={() => setOpen(false)}
        />
      )}
    </section>
  );
}

function ConvertForm({ id, onStarted, onCancel }) {
  const t = useT(),
    shell = useShell();
  const [epoch, setEpoch] = useState(0);
  const loaded = useResource(
    async (signal) => {
      const data = await api(reportPath(id), "GET", undefined, signal);
      const pid = data.report.projectId;
      const [space, materials] = await Promise.all([
        api(spacePath(pid), "GET", undefined, signal),
        api(
          spacePath(pid) + "/materials?reportId=" + encodeURIComponent(id),
          "GET",
          undefined,
          signal,
        ),
      ]);
      return { data, space, materials };
    },
    [id, epoch],
  );
  const [goal, setGoal] = useState(""),
    [picked, setPicked] = useState([]),
    [signer, setSigner] = useState(""),
    [problem, setProblem] = useState(null),
    [busy, setBusy] = useState(false);
  const goalRef = useRef(null),
    signerRef = useRef(null),
    materialsRef = useRef(null);
  if (!loaded.value)
    return loaded.error ? (
      <p role="alert">
        {loaded.error.message}{" "}
        <button type="button" className="button" onClick={loaded.retry}>
          {t("重试", "Retry")}
        </button>
      </p>
    ) : (
      <p role="status">
        {t("读取资料和签发人…", "Loading material and signers…")}
      </p>
    );
  const { data, space, materials } = loaded.value;
  const me = shell.user()?.id;
  const selfAllowed = !!space.settings?.allowSelfReview;
  const signerIds = new Set(
    (space.roles || [])
      .filter((r) => r.role === "signer" && !r.stale)
      .map((r) => r.userId),
  );
  const signers = (space.members || []).filter((m) => signerIds.has(m.userId));
  const eligible = signers.filter((m) => selfAllowed || m.userId !== me);
  const released = data.report.state === "released";
  const base = released
    ? t(
        "已发布报告：将从正式版 " +
          (data.latestRelease?.label || "") +
          " 开新稿。",
        "Released report: a new draft starts from release " +
          (data.latestRelease?.label || "") +
          ".",
      )
    : t(
        "将以当前最新稿 " + (data.latestRevision?.label || "") + " 为底稿。",
        "The base is the latest revision " +
          (data.latestRevision?.label || "") +
          ".",
      );
  const field = problem?.kind;
  async function submit() {
    setBusy(true);
    setProblem(null);
    try {
      const result = await convertReport(data.report, {
        goal: goal.trim(),
        materialIds: picked,
        signerIds: [Number(signer)],
        baseRevisionId: data.report.latestRevisionId,
        seedReleaseId: released ? data.report.latestReleaseId : "",
        start: true,
      });
      // 201 with the new PipelineView: switch to the task. Any other success
      // body is still re-read from the server rather than rendered.
      viewFrom(result, id);
      onStarted();
    } catch (e) {
      const p = conversionError(e, t);
      setProblem(p);
      if (p.kind === "exists") onStarted();
      if (p.kind === "reload") setEpoch((n) => n + 1);
      const target = {
        goal: goalRef,
        signer: signerRef,
        materials: materialsRef,
      }[p.kind];
      target?.current?.focus?.();
    } finally {
      setBusy(false);
    }
  }
  const ready = goal.trim() && picked.length && signer;
  return (
    <div className="dr-convert-form">
      <p className="dr-muted">
        <HarnessIcon
          name="history"
          size={12}
          interactive={false}
          aria-hidden="true"
        />{" "}
        {base}
      </p>
      <label>
        {t("这次修订要达到什么目标？", "What should this revision achieve?")}
        <textarea
          ref={goalRef}
          rows={3}
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          maxLength={4000}
          aria-invalid={field === "goal" || undefined}
        />
      </label>
      {field === "goal" && <p role="alert">{problem.text}</p>}
      <fieldset
        className="dr-composer-materials"
        ref={materialsRef}
        tabIndex={-1}
        aria-invalid={field === "materials" || undefined}
      >
        <legend>
          {t(
            "交给 AI 的资料（请逐项选择）",
            "Material for the AI (choose each)",
          )}
          <small>
            {picked.length
              ? t("已选 " + picked.length, picked.length + " selected")
              : ""}
          </small>
        </legend>
        {materials.length ? (
          <div className="dr-pills">
            {materials.map((m) => (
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
                {m.reportId === id && (
                  <small>{t(" · 本报告", " · this report")}</small>
                )}
                {m.textStatus === "unsupported" && (
                  <small>{t(" · 无法提取正文", " · no text")}</small>
                )}
              </label>
            ))}
          </div>
        ) : (
          <small>
            {t(
              "此报告和项目还没有资料。请先在项目「项目上下文」或报告的资料面板上传。",
              "No material yet. Upload it under Project context or in the report's material panel.",
            )}
          </small>
        )}
      </fieldset>
      {field === "materials" && <p role="alert">{problem.text}</p>}
      <label>
        {t("签发人", "Signer")}
        <select
          ref={signerRef}
          value={signer}
          onChange={(e) => setSigner(e.target.value)}
          aria-invalid={field === "signer" || undefined}
        >
          <option value="">{t("请选择签发人", "Choose a signer")}</option>
          {signers.map((m) => (
            <option
              key={m.userId}
              value={m.userId}
              disabled={!selfAllowed && m.userId === me}
            >
              {m.name}
              {m.userId === me
                ? selfAllowed
                  ? t("（本人）", " (you)")
                  : t("（本人，不可自签）", " (you, cannot self-sign)")
                : ""}
            </option>
          ))}
        </select>
      </label>
      {!eligible.length && (
        <p className="dr-muted" role="status">
          {t(
            "还没有可选的签发人：需要另一名具备「签发」资格的成员。请项目管理员在设置的成员分工中授予。",
            "No signer is available: another member needs the signer role. Ask the project administrator to grant it under Settings.",
          )}
        </p>
      )}
      {field === "signer" && <p role="alert">{problem.text}</p>}
      {problem && !["goal", "materials", "signer"].includes(field) && (
        <p role="alert" data-kind={field}>
          {problem.text}
        </p>
      )}
      <div className="dr-row">
        <button
          type="button"
          className="button primary"
          disabled={busy || !ready || !eligible.length}
          onClick={submit}
        >
          {busy
            ? t("提交中…", "Submitting…")
            : t("交给 AI 开始", "Start with AI")}
        </button>
        <button
          type="button"
          className="button"
          onClick={onCancel}
          disabled={busy}
        >
          {t("取消", "Cancel")}
        </button>
      </div>
    </div>
  );
}
