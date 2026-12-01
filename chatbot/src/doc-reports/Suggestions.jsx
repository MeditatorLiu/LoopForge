import React, { useState, useEffect } from "react";
import { api, reportPath, spacePath } from "./http";
import { useT, useResource, Action, Select, Loading } from "./ui";
import { versionRoute } from "./route";
import { Check, toggle } from "./Project";
export function ModelChoice({ value, onChange, label }) {
  const t = useT(),
    models = useResource(() => api("/api/assistant/models"), []);
  return (
    <Select
      label={label}
      value={value}
      onChange={onChange}
      options={[
        ["", t("使用账户默认模型", "Account default")],
        ...(models.value?.models || []).map((m) => [m.id, m.name || m.id]),
      ]}
    />
  );
}
export function Suggestions({
  data,
  space,
  section,
  flush,
  withSavedDraft,
  refresh,
  active,
}) {
  const t = useT(),
    path = reportPath(data.report.id),
    actions = data.allowedActions;
  const rows = useResource(
    () => api(path + "/ai/suggestions"),
    [path, data.report.stateVersion],
  );
  const history = useResource(
    () => api(path + "/revisions"),
    [path, data.report.stateVersion],
  );
  const materials = useResource(
    () =>
      api(
        spacePath(space.projectId) +
          "/materials?reportId=" +
          encodeURIComponent(data.report.id),
      ),
    [path, active],
  );
  const [mode, setMode] = useState("draft"),
    [instruction, setInstruction] = useState(""),
    [ids, setIds] = useState([]),
    [kb, setKb] = useState(false),
    [model, setModel] = useState(""),
    [rev, setRev] = useState("");
  const versions = [
    ...(history.value?.revisions || []),
    ...(history.value?.releases || []),
  ];
  const ref = versions.some((v) => v.id === rev) ? rev : versions[0]?.id;
  const [observed, setObserved] = useState(null),
    [pollError, setPollError] = useState("");
  const suggestions =
    observed?.base === rows.value ? observed?.updates : rows.value;
  useEffect(() => {
    const pending = suggestions?.filter((row) =>
      ["queued", "running"].includes(row.status),
    );
    if (!active || !pending?.length) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const changed = await Promise.all(
          pending.map((row) =>
            api(
              "/api/doc-report-suggestions/" + encodeURIComponent(row.id),
              "GET",
              undefined,
              controller.signal,
            ),
          ),
        );
        if (controller.signal.aborted) return;
        const byId = new Map(changed.map((row) => [row.id, row]));
        setObserved({
          base: rows.value,
          updates: suggestions.map((row) => byId.get(row.id) || row),
        });
        setPollError("");
      } catch (error) {
        if (!controller.signal.aborted) setPollError(error.message);
      }
    }, 550);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [suggestions, active, rows.value]);
  async function generate(kind) {
    await flush();
    await api(path + "/ai/" + kind, "POST", {
      model,
      materialIds: ids,
      useKnowledge: kb,
      ...(kind === "write"
        ? {
            sectionId: section.sectionId,
            mode,
            instruction,
          }
        : {
            revisionRef: ref,
            focus: instruction,
          }),
    });
    rows.retry();
  }
  return (
    <section>
      <h3>{t("AI 写作与校审", "AI writing and review")}</h3>
      {(actions.includes("write") || actions.includes("review")) && (
        <>
          <ModelChoice
            label={t("报告模型", "Model")}
            value={model}
            onChange={setModel}
          />
          <label>
            {t("给 AI 的要求", "Instructions")}
            <textarea
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
            />
          </label>
          <Check
            name={t("引用已绑定知识库", "Use bound knowledge")}
            checked={kb}
            change={() => setKb(!kb)}
          />
          {materials.value
            ?.filter((m) => m.textStatus !== "unsupported")
            .map((m) => (
              <Check
                key={m.id}
                name={t("引用资料 ", "Use material ") + m.name}
                checked={ids.includes(m.id)}
                change={() => setIds(toggle(ids, m.id))}
              />
            ))}
          {actions.includes("write") && (
            <>
              <Select
                label={t("写作方式", "Writing mode")}
                value={mode}
                onChange={setMode}
                options={[
                  ["draft", t("起草", "Draft")],
                  ["expand", t("扩写", "Expand")],
                  ["rewrite", t("改写", "Rewrite")],
                  ["summarize", t("摘要", "Summarize")],
                ]}
              />
              <Action onClick={() => generate("write")}>
                {t("生成写作建议", "Suggest text")}
              </Action>
            </>
          )}
          {actions.includes("review") && (
            <>
              <Select
                label={t("校审版本", "Review version")}
                value={ref}
                onChange={setRev}
                options={versions.map((v) => [v.id, v.label])}
              />
              <Action disabled={!ref} onClick={() => generate("review")}>
                {t("生成校审建议", "Suggest review")}
              </Action>
            </>
          )}
        </>
      )}
      {pollError && (
        <p role="alert">
          {pollError}{" "}
          <Action
            onClick={() => {
              setPollError("");
              rows.retry();
            }}
          >
            {t("重试", "Retry")}
          </Action>
        </p>
      )}
      {suggestions ? (
        suggestions.map((r) => (
          <Suggestion
            key={r.id + ":" + r.status}
            row={r}
            data={data}
            versions={versions}
            decide={(args) =>
              withSavedDraft(async () => {
                try {
                  await api(
                    "/api/doc-report-suggestions/" +
                      encodeURIComponent(r.id) +
                      "/decide",
                    "POST",
                    args,
                  );
                } catch (error) {
                  if (error.code === "section_conflict")
                    throw new Error(
                      t(
                        "正文已有新版。请保留需要的建议文字，再重新生成。",
                        "The section changed. Keep the proposed text you need and generate a new suggestion.",
                      ),
                    );
                  throw error;
                }
                await refresh();
                rows.retry();
              })
            }
          />
        ))
      ) : (
        <Loading resource={rows} />
      )}
    </section>
  );
}
function Suggestion({ row: r, data, versions, decide }) {
  const t = useT(),
    out = r.output || {},
    own =
      r.status === "pending" &&
      r.requestedBy === data.actorId &&
      data.allowedActions.includes("decide") &&
      data.allowedActions.includes(r.kind);
  const [body, setBody] = useState(out.text || ""),
    [placement, setPlacement] = useState("replace_section"),
    [reason, setReason] = useState(""),
    [checked, setChecked] = useState([]),
    [edits, setEdits] = useState({});
  const version = versions.find((v) => v.id === r.revisionRef);
  return (
    <div className="dr-card">
      <strong>
        {r.kind === "write"
          ? t("写作建议", "Writing suggestion")
          : t("校审建议", "Review suggestion")}{" "}
        ·{" "}
        {
          {
            queued: t("已排队", "Queued"),
            running: t("生成中", "Running"),
            pending: t("待确认", "Pending"),
            accepted: t("已采纳", "Accepted"),
            dismissed: t("已放弃", "Dismissed"),
            failed: t("生成失败", "Failed"),
          }[r.status]
        }
      </strong>
      {r.kind === "review" && !version && (
        <p>
          {t("校审依据 · ", "Review basis · ")}
          {r.revisionRef}
        </p>
      )}
      {version && (
        <p>
          <a href={versionRoute(data.report.id, version.label)}>
            {t("校审依据 · ", "Review basis · ")}
            {version.label}
          </a>
        </p>
      )}
      {r.error && (
        <p role="alert">
          {t(
            "任务未完成，请核对模型配置和材料权限。",
            "Check the model configuration and material access.",
          )}
        </p>
      )}
      <p>{out.summary || out.notes}</p>
      {out.text && (
        <>
          <pre>
            {data.sections.find((s) => s.sectionId === r.sectionId)?.body}
          </pre>
          <pre>{out.text}</pre>
          {own && (
            <>
              <label>
                {t("待采纳正文", "Proposed text")}
                <textarea
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                />
              </label>
              <Select
                label={t("写入方式", "Placement")}
                value={placement}
                onChange={setPlacement}
                options={[
                  ["replace_section", t("替换本章正文", "Replace section")],
                  ["append", t("追加到本章末尾", "Append to section")],
                ]}
              />
              <Action
                onClick={() =>
                  decide({
                    decision: "accept",
                    baseVersion: r.baseSectionVersion,
                    finalText: body,
                    placement,
                  })
                }
              >
                {t("确认写入正文", "Apply to section")}
              </Action>
            </>
          )}
        </>
      )}
      {out.comments?.map((c, i) => (
        <div key={i}>
          <Check
            name={t("选择校审意见 ", "Choose finding ") + (i + 1)}
            checked={checked.includes(i)}
            disabled={!own}
            change={() => setChecked(toggle(checked, i))}
          />
          <blockquote>{c.quote}</blockquote>
          <textarea
            aria-label={t("校审建议正文", "Review suggestion text")}
            readOnly={!own}
            value={edits[i] ?? c.body}
            onChange={(e) =>
              setEdits({
                ...edits,
                [i]: e.target.value,
              })
            }
          />
        </div>
      ))}
      {own && out.comments?.length > 0 && (
        <Action
          disabled={!checked.length}
          onClick={() =>
            decide({
              decision: "accept",
              commentIndexes: checked,
              commentEdits: Object.fromEntries(
                checked.map((i) => [i, edits[i] ?? out.comments[i].body]),
              ),
            })
          }
        >
          {t("确认创建所选评论", "Post selected comments")}
        </Action>
      )}
      {r.sources?.map((s, i) => (
        <small key={i}>
          {s.title} · {s.marker}
        </small>
      ))}
      {own && (
        <>
          <input
            aria-label={t("放弃原因", "Dismissal reason")}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <Action
            onClick={() =>
              decide({
                decision: "dismiss",
                reason,
              })
            }
          >
            {t("放弃建议", "Dismiss suggestion")}
          </Action>
        </>
      )}
    </div>
  );
}
