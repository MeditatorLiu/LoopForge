import React, { useRef, useState, useEffect } from "react";
import { api, spacePath } from "./http";
import { useT, useShell, useResource, Action, Loading, Select } from "./ui";
import { Check, toggle } from "./Project";
export function Materials({ space, data }) {
  const t = useT(),
    shell = useShell(),
    rid = data?.report.id,
    path = spacePath(space.projectId) + "/materials";
  const list = useResource(
    () => api(path + (rid ? "?reportId=" + encodeURIComponent(rid) : "")),
    [rid, path],
  );
  const actions = data?.allowedActions || space.allowedActions;
  const input = useRef(),
    [file, setFile] = useState(null);
  async function remove(url, purge) {
    if (
      !(await shell.confirm({
        title: purge
          ? t("永久清除文件内容", "Purge file content")
          : t("确认移除", "Remove material"),
        danger: true,
      }))
    )
      return;
    await api(url + (purge ? "?purge=1" : ""), "DELETE");
    list.retry();
  }
  return (
    <section>
      <h3>{t("过程资料", "Materials")}</h3>
      {!list.value ? (
        <Loading resource={list} />
      ) : (
        list.value.map((m) => {
          const url = "/api/doc-report-materials/" + encodeURIComponent(m.id);
          return (
            <div className="dr-card" key={m.id}>
              <a href={url + "/content"}>{m.name}</a> <small>{m.size} B</small>
              <p>
                {m.reportId
                  ? t("报告资料", "Report material")
                  : t("项目资料", "Project material")}
              </p>
              {m.textStatus === "unsupported" ? (
                t("可下载原件，暂不支持提取正文", "Original file only")
              ) : (
                <a href={url + "/content?format=text"}>
                  {m.textStatus === "truncated"
                    ? t("下载提取文本（截断）", "Download truncated text")
                    : t("下载提取文本", "Download extracted text")}
                </a>
              )}
              {actions.includes("delete_material") &&
                (space.caps.admin || m.uploadedBy === space.actorId) && (
                  <details>
                    <summary>{t("移除资料", "Remove material")}</summary>
                    <Action onClick={() => remove(url, false)}>
                      {t("确认移除", "Confirm removal")}
                    </Action>
                    {space.caps.admin && space.caps.interactive && (
                      <Action onClick={() => remove(url, true)}>
                        {t("永久清除文件内容", "Purge file content")}
                      </Action>
                    )}
                  </details>
                )}
            </div>
          );
        })
      )}
      {actions.includes("upload") && (
        <div
          className="dr-drop"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            setFile(e.dataTransfer.files[0]);
          }}
        >
          <input
            ref={input}
            type="file"
            hidden
            aria-label={t("选择资料文件", "Choose material")}
            onChange={(e) => setFile(e.target.files[0])}
          />
          <Action onClick={() => input.current.click()}>
            {t("选择文件", "Choose file")}
          </Action>{" "}
          {file?.name}
          <Action
            disabled={!file}
            onClick={async () => {
              const form = new FormData();
              form.set("file", file);
              if (rid) form.set("reportId", rid);
              await api(path, "POST", form);
              setFile(null);
              input.current.value = "";
              list.retry();
            }}
          >
            {t("上传共享资料", "Upload material")}
          </Action>
        </div>
      )}
    </section>
  );
}
export function Knowledge({ space, data }) {
  const t = useT(),
    shell = useShell(),
    rid = data?.report.id || "",
    path = spacePath(space.projectId) + "/knowledge",
    actions = space.allowedActions;
  const rows = useResource(
    () => api(path + (rid ? "?reportId=" + encodeURIComponent(rid) : "")),
    [rid, path],
  );
  const bind = (data?.allowedActions || actions).includes("bind");
  const connectors = useResource(
    async () =>
      bind
        ? (await api("/api/knowledge/connectors")).filter((c) => c.enabled)
        : [],
    [bind],
  );
  const [selected, setSelected] = useState(""),
    [mode, setMode] = useState("all"),
    [sharing, setSharing] = useState("personal"),
    [picked, setPicked] = useState([]);
  const id = selected || connectors.value?.[0]?.id;
  const sources = useResource(
    () =>
      id && mode === "allowlist"
        ? api(
            "/api/knowledge/connectors/" + encodeURIComponent(id) + "/sources",
          )
        : [],
    [id, mode],
  );
  return (
    <section>
      <h3>{t("知识库绑定", "Knowledge bindings")}</h3>
      {!rows.value ? (
        <Loading resource={rows} />
      ) : (
        rows.value.map((r) => {
          const url = "/api/doc-report-knowledge/" + encodeURIComponent(r.id);
          return (
            <div className="dr-card" key={r.id}>
              <strong>{r.connectorId}</strong>
              <p>
                {r.sharing === "project"
                  ? t("项目共享", "Project")
                  : t("个人绑定", "Personal")}{" "}
                ·{" "}
                {
                  {
                    active: t("已启用", "Active"),
                    pending_approval: t("待批准", "Pending"),
                    revoked: t("已撤销", "Revoked"),
                    suspended: t("已暂停", "Suspended"),
                  }[r.status]
                }
              </p>
              <small>
                {r.mode === "all"
                  ? t("全部来源", "All sources")
                  : r.sources.join("、")}
              </small>
              {r.status === "pending_approval" &&
                actions.includes("approve_binding") && (
                  <Action
                    onClick={async () => {
                      await api(url + "/approve", "POST", {
                        rowVersion: r.rowVersion,
                      });
                      rows.retry();
                    }}
                  >
                    {t("批准共享", "Approve sharing")}
                  </Action>
                )}
              {r.status !== "revoked" &&
                actions.includes("revoke_binding") &&
                (r.ownerUserId === space.actorId ||
                  (r.sharing === "project" && space.caps.admin)) && (
                  <Action
                    onClick={async () => {
                      if (
                        await shell.confirm({
                          title: t(
                            "撤销知识绑定？",
                            "Revoke knowledge binding?",
                          ),
                          danger: true,
                        })
                      ) {
                        await api(url, "DELETE");
                        rows.retry();
                      }
                    }}
                  >
                    {t("撤销绑定", "Revoke binding")}
                  </Action>
                )}
            </div>
          );
        })
      )}
      {bind &&
        (id ? (
          <>
            <Select
              label={t("知识连接器", "Connector")}
              value={id}
              options={connectors.value.map((c) => [c.id, c.name])}
              onChange={(v) => {
                setSelected(v);
                setPicked([]);
              }}
            />
            <Select
              label={t("知识共享范围", "Sharing")}
              value={sharing}
              onChange={(v) => {
                setSharing(v);
                setPicked([]);
                if (v === "project") setMode("allowlist");
              }}
              options={[
                ["personal", t("个人检索", "Personal")],
                ...(space.settings.allowSharedKnowledge
                  ? [
                      [
                        "project",
                        t(
                          "项目共享，需管理员批准",
                          "Project (approval required)",
                        ),
                      ],
                    ]
                  : []),
              ]}
            />
            <Select
              label={t("知识来源范围", "Source scope")}
              value={mode}
              disabled={sharing === "project"}
              onChange={(v) => {
                setMode(v);
                setPicked([]);
              }}
              options={[
                ["all", t("个人全部来源", "All personal sources")],
                ["allowlist", t("指定来源", "Selected sources")],
              ]}
            />
            {mode === "allowlist" &&
              sources.value?.map((s) => (
                <Check
                  key={s.id}
                  name={s.name || s.id}
                  checked={picked.includes(s.id)}
                  change={() => setPicked(toggle(picked, s.id))}
                />
              ))}
            <Action
              disabled={mode === "allowlist" && !picked.length}
              onClick={async () => {
                await api(path, "POST", {
                  reportId: rid,
                  connectorId: id,
                  mode,
                  sharing,
                  sources: picked,
                });
                rows.retry();
              }}
            >
              {t("保存知识绑定", "Save binding")}
            </Action>
          </>
        ) : connectors.value ? (
          t("请先启用知识连接器。", "Enable a knowledge connector first.")
        ) : (
          <Loading resource={connectors} />
        ))}
    </section>
  );
}
export function Learnings({ space, data, refreshKey = 0 }) {
  const t = useT(),
    path = spacePath(space.projectId),
    rid = data?.report.id,
    can = space.allowedActions.includes("learning_decision");
  const rows = useResource(
    () =>
      api(
        path +
          "/learnings?includePlatform=1" +
          (rid ? "&reportId=" + encodeURIComponent(rid) : ""),
      ),
    [path, rid],
  );
  useEffect(() => {
    if (refreshKey) rows.retry();
  }, [refreshKey]);
  const reports = useResource(
    () => (can ? api(path + "/reports") : []),
    [path, can],
  );
  return (
    <section>
      <h3>
        {rid
          ? t("经验与技能", "Experience and skills")
          : t("项目经验与技能", "Project experience and skills")}
      </h3>
      {!rows.value ? (
        <Loading resource={rows} />
      ) : !rows.value.length ? (
        t("暂无经验或技能。", "No experience or skills yet.")
      ) : (
        rows.value.map((r) => (
          <Learning
            key={r.id + ":" + r.rowVersion}
            row={r}
            space={space}
            reports={reports.value || []}
            refresh={rows.retry}
          />
        ))
      )}
    </section>
  );
}
function Learning({ row: r, space, reports, refresh }) {
  const t = useT(),
    shell = useShell(),
    [form, setForm] = useState({
      title: r.title,
      description: r.description || "",
      body: r.body,
      audience: r.audience,
    }),
    [scope, setScope] = useState(""),
    [target, setTarget] = useState(r.scopeReportId || r.originReportId),
    [note, setNote] = useState(""),
    [ack, setAck] = useState(false);
  const origin = reports.find((v) => v.id === r.originReportId),
    edit = origin && origin.state !== "archived",
    allowed = space.allowedActions,
    platform = allowed.includes("approve_platform_learning");
  async function decide(decision, extra = {}) {
    await api(
      "/api/doc-report-learnings/" + encodeURIComponent(r.id) + "/decide",
      "POST",
      {
        decision,
        rowVersion: r.rowVersion,
        note,
        ...extra,
      },
    );
    refresh();
  }
  const proposed = r.status === "proposed",
    manage =
      space.projectId === r.projectId &&
      allowed.includes("learning_decision") &&
      (r.scope !== "platform" || platform) &&
      ((proposed && edit) || r.status === "approved");
  return (
    <div className="dr-card">
      <h4>{r.title}</h4>
      <small>
        {r.kind === "skill" ? t("技能", "Skill") : t("经验", "Experience")} ·{" "}
        {
          {
            approved: t("已启用", "Approved"),
            proposed: t("待审批", "Proposed"),
            retired: t("已停用", "Retired"),
            rejected: t("已拒绝", "Rejected"),
          }[r.status]
        }{" "}
        ·{" "}
        {
          {
            report: t("指定报告", "Report"),
            project: t("整个项目", "Project"),
            platform: t("全平台", "Platform"),
          }[r.scope]
        }{" "}
        · {t("第 ", "v")}
        {r.version}
        {t(" 版", "")}
      </small>
      <p>{r.body}</p>
      <p>{r.rationale}</p>
      <small>
        {t("依据 ", "Evidence ")}
        {r.evidenceRefs?.join("、")}
      </small>
      {origin && (
        <p>
          {t("来源报告 · ", "Source report · ")}
          {origin.title}
          {origin.state === "archived" && t("（已归档）", " (archived)")}
        </p>
      )}
      {r.retireHint && <p>{r.retireHint}</p>}
      {r.reviewNote && <p>{r.reviewNote}</p>}
      {manage && (
        <details>
          <summary>
            {proposed
              ? t("审批候选", "Review candidate")
              : t("管理已启用版本", "Manage approved version")}
          </summary>
          {edit && (
            <>
              {[
                ["title", t("沉淀标题", "Title")],
                ["description", t("沉淀说明", "Description")],
                ["body", t("可复用正文", "Reusable content")],
              ].map(([key, name]) => (
                <label key={key}>
                  {name}
                  <textarea
                    value={form[key]}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        [key]: e.target.value,
                      })
                    }
                  />
                </label>
              ))}
              <Select
                label={t("用于", "Audience")}
                value={form.audience}
                options={[
                  ["writing", t("编写", "Writing")],
                  ["review", t("校审", "Review")],
                  ["both", t("编写与校审", "Both")],
                ]}
                onChange={(v) =>
                  setForm({
                    ...form,
                    audience: v,
                  })
                }
              />
            </>
          )}
          <label>
            {t("审批备注", "Review note")}
            <input value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          {proposed ? (
            <>
              <Select
                label={t("继承范围", "Scope")}
                value={scope}
                options={[
                  ["", t("请选择继承范围", "Choose scope")],
                  ["project", t("整个项目", "Project")],
                  ["report", t("指定报告", "Report")],
                  ...(platform ? [["platform", t("全平台", "Platform")]] : []),
                ]}
                onChange={(v) => {
                  setScope(v);
                  setAck(false);
                }}
              />
              {scope === "report" && (
                <Select
                  label={t("继承报告", "Target report")}
                  value={target}
                  options={reports.map((r) => [r.id, r.title])}
                  onChange={setTarget}
                />
              )}
              {scope === "platform" && (
                <Check
                  name={t(
                    "确认平台共享内容已排除机密资料",
                    "Confirm content is suitable for platform sharing",
                  )}
                  checked={ack}
                  change={() => setAck(!ack)}
                />
              )}
              <Action
                onClick={() => {
                  if (!scope)
                    throw new Error(
                      t("请选择此版本的继承范围。", "Choose a scope."),
                    );
                  if (scope === "platform" && !ack)
                    throw new Error(
                      t("请确认可全平台共享。", "Confirm platform sharing."),
                    );
                  return decide("approve", {
                    ...form,
                    scope,
                    scopeReportId: target,
                    confirmNoConfidentialData: ack,
                  });
                }}
              >
                {t("确认批准并启用", "Approve and enable")}
              </Action>
              <Action onClick={() => decide("reject")}>
                {t("拒绝此候选", "Reject candidate")}
              </Action>
            </>
          ) : (
            <>
              {edit && (
                <Action onClick={() => decide("revise", form)}>
                  {t("另起修订候选", "Propose revision")}
                </Action>
              )}
              <Action
                onClick={async () => {
                  if (
                    await shell.confirm({
                      title: t("停用此经验版本？", "Retire this version?"),
                      danger: true,
                    })
                  )
                    await decide("retire");
                }}
              >
                {t("确认停用此版本", "Retire version")}
              </Action>
            </>
          )}
        </details>
      )}
    </div>
  );
}
