import React, { useState } from "react";
import { api, spacePath } from "./http";
import { aiConfig } from "./pipeline";
import { Loading, useResource, useT } from "./ui";

// Project-level AI pipeline settings: which executors write and review, and
// which optional human gates are on.
export function AiConfig({ space }) {
  const loaded = useResource(
    (signal) => aiConfig(space.projectId, signal),
    [space.projectId],
  );
  if (!loaded.value) return <Loading resource={loaded} />;
  return (
    <Form
      key={loaded.value.rowVersion}
      initial={loaded.value}
      space={space}
      reload={loaded.retry}
    />
  );
}

function Form({ initial, space, reload }) {
  const t = useT();
  const [cfg, setCfg] = useState(initial);
  const [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const options = initial.availableExecutors || [];
  const set = (patch) => setCfg({ ...cfg, ...patch });
  const executor = (role, field) => (
    <label>
      {role === "writer"
        ? t("写作执行器", "Writing executor")
        : t("校审执行器", "Review executor")}
      <select
        value={cfg[field]?.executorId || ""}
        onChange={(e) =>
          set({ [field]: { ...cfg[field], executorId: e.target.value } })
        }
      >
        {options.map((o) => (
          <option key={o.executorId} value={o.executorId}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
  const same =
    cfg.writerExecutor?.executorId &&
    cfg.writerExecutor.executorId === cfg.reviewerExecutor?.executorId;
  return (
    <section aria-labelledby="dr-ai-config-title">
      <h3 id="dr-ai-config-title">{t("AI 报告流程", "AI report pipeline")}</h3>
      <div className="dr-columns">
        {executor("writer", "writerExecutor")}
        {executor("reviewer", "reviewerExecutor")}
      </div>
      {same && (
        <p className="dr-muted">
          {t(
            "写作与校审使用同一执行器，校审独立性较弱（仍会开新会话）。",
            "Writing and review use the same executor; review independence is weaker (it still runs in a new session).",
          )}
        </p>
      )}
      <fieldset>
        <legend>{t("需要人确认的步骤", "Steps that need a person")}</legend>
        <label>
          <input type="checkbox" checked disabled />
          {t("签发（总是需要）", "Sign-off (always)")}
        </label>
        <label>
          <input type="checkbox" checked disabled />
          {t("缺关键资料时的决定（总是需要）", "Missing key material (always)")}
        </label>
        <label>
          <input
            type="checkbox"
            checked={!!cfg.gates?.outline}
            onChange={() =>
              set({ gates: { ...cfg.gates, outline: !cfg.gates?.outline } })
            }
          />
          {t("确认提纲", "Confirm the outline")}
        </label>
        <label>
          <input
            type="checkbox"
            checked={!!cfg.gates?.humanReview}
            onChange={() =>
              set({
                gates: { ...cfg.gates, humanReview: !cfg.gates?.humanReview },
              })
            }
          />
          {t("签发前人工校审", "Human review before sign-off")}
        </label>
        <label>
          <input
            type="checkbox"
            checked={cfg.requireMaterials !== false}
            onChange={() =>
              set({ requireMaterials: cfg.requireMaterials === false })
            }
          />
          {t("新建任务必须附资料", "New tasks require material")}
        </label>
      </fieldset>
      <button
        type="button"
        className="button primary"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setMessage("");
          try {
            const { availableExecutors, ...body } = cfg;
            await api(spacePath(space.projectId) + "/ai-config", "PUT", body);
            setMessage(t("已保存", "Saved"));
            reload();
          } catch (e) {
            setMessage(e.message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {t("保存 AI 流程设置", "Save AI pipeline settings")}
      </button>
      {message && <small role="status">{message}</small>}
    </section>
  );
}
