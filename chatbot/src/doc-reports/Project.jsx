import React, { useState } from "react";
import { api, spacePath } from "./http";
import { newUUID } from "./ids";
import { base, projectRoute, reportRoute } from "./route";
import {
  Action,
  Select,
  Tabs,
  useResource,
  Loading,
  useShell,
  useT,
} from "./ui";
import { stateLabel } from "./Review";
import { Materials, Knowledge, Learnings } from "./Panels";
import { TaskComposer } from "./Composer";
import { AiConfig } from "./AiConfig";
import { decisions as loadDecisions, nameOf, describeStatus } from "./pipeline";
import HarnessIcon from "../HarnessIcon";
export async function loadQueue(p, signal) {
  try {
    const space = await api(spacePath(p.id), "GET", undefined, signal);
    if (!space.enabled) return { p, queue: [] };
    const [decisions, queue] = await Promise.all([
      loadDecisions(p.id, signal),
      api(spacePath(p.id) + "/queue", "GET", undefined, signal),
    ]);
    const reports = new Map();
    for (const row of decisions)
      if (row.reportId) reports.set(row.reportId, row);
    for (const row of queue) {
      if (!row.pipeline && row.id && !reports.has(row.id))
        reports.set(row.id, { ...row, reportId: row.id });
    }
    return { p, queue: [...reports.values()] };
  } catch (error) {
    return {
      p,
      error: error.message,
    };
  }
}
export function Home() {
  const shell = useShell(),
    t = useT();
  const projects = useResource(async (signal) => {
    const [auth, all] = await Promise.all(
      ["/api/auth/current", "/api/projects"].map((path) =>
        api(path, "GET", undefined, signal),
      ),
    );
    if (!auth.authRequired)
      throw new Error(
        t("报告空间需要管理员开启登录鉴权。", "Login must be enabled."),
      );
    const mine = all.filter(
      (p) =>
        p.ownerId === auth.user.id ||
        p.members?.some((m) => m.userId === auth.user.id),
    );
    const preferred = shell.preferredProjectId?.();
    if (preferred)
      mine.sort(
        (a, b) => Number(b.id === preferred) - Number(a.id === preferred),
      );
    const result = [];
    for (let i = 0; i < mine.length; i += 4)
      result.push(
        ...(await Promise.all(
          mine.slice(i, i + 4).map((p) => loadQueue(p, signal)),
        )),
      );
    return result;
  }, []);
  const [retried, setRetried] = useState({});
  const projectsWithQueues = projects.value?.map(
    (row) => retried[row.p.id] || row,
  );
  const [create, setCreate] = useState(false);
  return (
    <>
      <div className="dr-heading">
        <h2>{t("报告空间", "Report spaces")}</h2>
        <Action onClick={() => setCreate(!create)}>
          {t("新建项目", "New project")}
        </Action>
      </div>
      {create && <NewProject />}
      {!projects.value ? (
        <Loading resource={projects} />
      ) : (
        <div className="dr-columns">
          <section>
            <h3>{t("我的项目", "My projects")}</h3>
            {projectsWithQueues.map(({ p, error }) => (
              <p key={p.id}>
                <a href={projectRoute(p.id)}>{p.name}</a>{" "}
                <small>
                  {p.ownerId === shell.user().id
                    ? t("项目管理员", "Administrator")
                    : t("项目成员", "Member")}
                </small>
                {error && (
                  <>
                    <small role="alert">{error}</small>
                    <Action
                      onClick={async () => {
                        const row = await loadQueue(p);
                        setRetried((old) => ({
                          ...old,
                          [p.id]: row,
                        }));
                      }}
                    >
                      {t("重试", "Retry")}
                    </Action>
                  </>
                )}
              </p>
            ))}
          </section>
          <section>
            <h3>{t("待我处理", "My queue")}</h3>
            {projectsWithQueues.flatMap(({ queue = [], p }) =>
              queue.map((r) => (
                <p key={r.reportId}>
                  <a href={reportRoute(r.reportId)}>{r.title}</a> · {p.name}
                </p>
              )),
            )}
            {!projectsWithQueues.some((p) => p.queue?.length) &&
              t("当前没有待处理报告。", "No reports waiting.")}
          </section>
        </div>
      )}
    </>
  );
}
function NewProject() {
  const shell = useShell(),
    t = useT(),
    users = useResource(() => api("/api/users"), []);
  const [name, setName] = useState(""),
    [search, setSearch] = useState(""),
    [ids, setIds] = useState([]);
  return (
    <section>
      <h3>{t("创建项目", "Create project")}</h3>
      <label>
        {t("项目名称", "Project name")}
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={100}
        />
      </label>
      <label>
        {t("搜索成员", "Find members")}
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </label>
      {users.value ? (
        users.value
          .filter(
            (u) =>
              u.id !== shell.user().id &&
              [u.loginName, u.chineseName]
                .join(" ")
                .toLowerCase()
                .includes(search.toLowerCase()),
          )
          .map((u) => (
            <Check
              key={u.id}
              name={
                t("项目成员 ", "Project member ") +
                (u.chineseName || u.loginName)
              }
              checked={ids.includes(u.id)}
              change={() => setIds(toggle(ids, u.id))}
            />
          ))
      ) : (
        <Loading resource={users} />
      )}
      <Action
        primary
        disabled={!name.trim()}
        onClick={async () => {
          const id = "doc-" + newUUID();
          await api("/api/projects", "POST", {
            id,
            name: name.trim(),
            ownerId: shell.user().id,
            members: ids.map((userId) => ({
              userId,
              role: "member",
            })),
          });
          shell.navigate(projectRoute(id, "settings"));
        }}
      >
        {t("创建项目", "Create project")}
      </Action>
    </section>
  );
}
export const toggle = (arr, id) =>
  arr.includes(id) ? arr.filter((v) => v !== id) : [...arr, id];
export function Check({ name, checked, change, disabled }) {
  return (
    <label>
      <input
        type="checkbox"
        aria-label={name}
        checked={checked}
        disabled={disabled}
        onChange={change}
      />
      {name}
    </label>
  );
}
export function TeamPicker({ space, role, value, onChange }) {
  const t = useT(),
    label =
      role === "writer" ? t("编写人", "Writers") : t("校审人", "Reviewers");
  return (
    <fieldset>
      <legend>{label}</legend>
      {space.members
        .filter((m) =>
          space.roles.some(
            (g) => !g.stale && g.role === role && g.userId === m.userId,
          ),
        )
        .map((m) => (
          <Check
            key={m.userId}
            name={label + " " + m.name}
            checked={value.includes(m.userId)}
            change={() => onChange(toggle(value, m.userId))}
          />
        ))}
    </fieldset>
  );
}
export function CreateReport({ space, source = "" }) {
  const shell = useShell(),
    t = useT();
  const members = (role) =>
    space.roles.filter((r) => r.role === role && !r.stale).map((r) => r.userId);
  const [title, setTitle] = useState(""),
    [template, setTemplate] = useState("standard"),
    [seed, setSeed] = useState(source),
    [writers, setWriters] = useState(() => members("writer")),
    [reviewers, setReviewers] = useState(() => members("reviewer"));
  return (
    <section>
      <h3>{t("创建报告", "Create report")}</h3>
      <label>
        {t("报告标题", "Report title")}
        <input
          maxLength={300}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <Select
        label={t("报告模板", "Template")}
        value={template}
        options={[
          ["standard", t("标准模板", "Standard")],
          ["blank", t("空白报告", "Blank")],
        ]}
        onChange={setTemplate}
      />
      <Seed space={space} value={seed} change={setSeed} />
      <TeamPicker
        {...{
          space,
          value: writers,
          role: "writer",
          onChange: setWriters,
        }}
      />
      <TeamPicker
        {...{
          space,
          value: reviewers,
          role: "reviewer",
          onChange: setReviewers,
        }}
      />
      {(!members("writer").length || !members("reviewer").length) && (
        <p>
          {t(
            "请在设置中先保存编写和校审分工。",
            "Save writer and reviewer roles in Settings first.",
          )}
        </p>
      )}
      <Action
        primary
        disabled={!title.trim() || !writers.length || !reviewers.length}
        onClick={async () => {
          const d = await api(spacePath(space.projectId) + "/reports", "POST", {
            title: title.trim(),
            template,
            seedReleaseId: seed,
            writers,
            reviewers,
          });
          shell.navigate(reportRoute(d.report.id));
        }}
      >
        {t("创建草稿", "Create draft")}
      </Action>
    </section>
  );
}
export function Seed({ space, value, change }) {
  const t = useT();
  return (
    <Select
      label={t("正式版来源", "Source release")}
      value={value}
      onChange={change}
      options={[
        ["", t("选择来源（可选）", "Select a source (optional)")],
        ...(space.releases || []).map((r) => [r.id, r.title + " · " + r.label]),
      ]}
    />
  );
}
function Settings({ space, refresh }) {
  const shell = useShell(),
    t = useT(),
    path = spacePath(space.projectId);
  const [settings, setSettings] = useState({
    ...space.settings,
    aiEnabled: space.settings.aiEnabled !== false,
  });
  const [pending, setPending] = useState({}),
    [results, setResults] = useState({});
  const roles = (id) =>
    pending[id] ||
    space.roles.filter((r) => r.userId === id && !r.stale).map((r) => r.role);
  async function saveRoles() {
    const failed = {};
    for (const [id, items] of Object.entries(pending)) {
      try {
        await api(path + "/roles/" + id, "PUT", {
          roles: items,
        });
        setResults((old) => ({
          ...old,
          [id]: t("已保存", "Saved"),
        }));
      } catch (e) {
        failed[id] = items;
        setResults((old) => ({
          ...old,
          [id]: e.message,
        }));
      }
    }
    setPending(failed);
    await refresh();
  }
  async function save(enabled) {
    try {
      await api(path, "PUT", {
        enabled,
        rowVersion: space.rowVersion,
        settings,
      });
    } finally {
      await refresh();
    }
  }
  return (
    <section>
      <h3>{t("空间与角色设置", "Space settings and roles")}</h3>
      <ol>
        <li>
          {t("项目成员", "Members")} · {space.members.length}
        </li>
        <li>
          {space.enabled
            ? t("报告空间已开启", "Reports enabled")
            : t("尚未开启报告空间", "Reports disabled")}
        </li>
        <li>
          {t("已授权编写人", "Authorized writers")} ·{" "}
          {space.roles.filter((r) => !r.stale && r.role === "writer").length}
        </li>
        <li>
          {t("已授权校审人", "Authorized reviewers")} ·{" "}
          {space.roles.filter((r) => !r.stale && r.role === "reviewer").length}
        </li>
        <li>
          {t("已授权签发人", "Authorized signers")} ·{" "}
          {space.roles.filter((r) => !r.stale && r.role === "signer").length}
        </li>
      </ol>
      {Object.entries({
        aiEnabled: t("启用 AI 报告流程", "Enable AI report pipeline"),
        allowSharedKnowledge: t(
          "允许按来源共享知识库",
          "Allow selected knowledge sources",
        ),
        allowSelfReview: t("允许提交者自审", "Allow self-review"),
        releaseRequiresReviewed: t(
          "手动流程：退回后必须再次校审",
          "Manual flow: re-review after return",
        ),
      }).map(([k, name]) => (
        <Check
          key={k}
          name={name}
          checked={!!settings[k]}
          change={() =>
            setSettings({
              ...settings,
              [k]: !settings[k],
            })
          }
        />
      ))}
      <Action primary onClick={() => save(true)}>
        {space.enabled
          ? t("保存设置", "Save settings")
          : t("开启报告空间", "Enable reports")}
      </Action>
      {space.enabled && (
        <>
          <h3>{t("成员分工", "Member roles")}</h3>
          {space.members.map((m) => (
            <div key={m.userId} className="dr-row">
              <strong>{m.name}</strong>
              {[
                ["writer", t("编写", "Write")],
                ["reviewer", t("校审", "Review")],
                ["signer", t("签发", "Sign")],
              ].map(([role, name]) => (
                <Check
                  key={role}
                  name={m.name + " " + name}
                  checked={roles(m.userId).includes(role)}
                  change={() =>
                    setPending({
                      ...pending,
                      [m.userId]: toggle(roles(m.userId), role),
                    })
                  }
                />
              ))}
              <small>{results[m.userId]}</small>
            </div>
          ))}
          {[
            ...new Set(space.roles.filter((r) => r.stale).map((r) => r.userId)),
          ].map((id) => (
            <Action
              key={id}
              onClick={async () => {
                await api(path + "/roles/" + id, "PUT", {
                  roles: [],
                });
                await refresh();
              }}
            >
              {t("清除失效分工", "Clear outdated roles")} #{id}
            </Action>
          ))}
          <Action disabled={!Object.keys(pending).length} onClick={saveRoles}>
            {t("保存分工", "Save roles")}
          </Action>
          <Action
            onClick={async () => {
              if (
                await shell.confirm({
                  title: t("停用报告空间？", "Disable this report space?"),
                  danger: true,
                })
              )
                await save(false);
            }}
          >
            {t("停用报告空间", "Disable reports")}
          </Action>
          <p>
            <a href={projectRoute(space.projectId)}>
              {t("前往报告列表", "Open project reports")}
            </a>
          </p>
        </>
      )}
      {space.enabled && <AiConfig space={space} />}
    </section>
  );
}
export function Project({ route }) {
  const shell = useShell(),
    t = useT(),
    path = spacePath(route.id);
  const resource = useResource(() => api(path), [path]),
    [saved, setSaved] = useState(null),
    [manual, setManual] = useState(false);
  const space = saved || resource.value,
    refresh = async () => setSaved(await api(path));
  const list = useResource(
    () => (space?.enabled && !route.tab ? api(path + "/reports") : []),
    [path, route.tab, space?.enabled],
  );
  if (!space) return <Loading resource={resource} />;
  const configure = space.allowedActions.includes("configure");
  const tabs = [
    ["", t("报告任务", "Report tasks")],
    ["decisions", t("待我决定", "My decisions")],
    ["context", t("项目上下文", "Project context")],
    ["learnings", t("经验", "Learning")],
    ...(configure ? [["settings", t("设置", "Settings")]] : []),
  ];
  return (
    <div className="dr-project">
      <nav className="dr-crumbs" aria-label={t("位置", "Location")}>
        <a href={base}>{t("报告空间", "Report spaces")}</a>
      </nav>
      <h2 className="dr-project-title">{space.name}</h2>
      <Tabs
        label={t("项目视图", "Project views")}
        items={tabs}
        value={route.tab}
        change={(v) => shell.navigate(projectRoute(route.id, v))}
      />
      {route.tab === "settings" && configure ? (
        <Settings space={space} refresh={refresh} />
      ) : !space.enabled ? (
        <p>
          {t("报告空间尚未开启。", "Report space is disabled.")}{" "}
          {configure && (
            <a href={projectRoute(route.id, "settings")}>
              {t("前往设置", "Open settings")}
            </a>
          )}
        </p>
      ) : route.tab === "context" ? (
        <ProjectContext space={space} />
      ) : route.tab === "learnings" ? (
        <Learnings space={space} />
      ) : route.tab === "decisions" ? (
        <Decisions space={space} />
      ) : (
        <>
          {space.allowedActions.includes("create") &&
            (manual ? (
              <CreateReport space={space} />
            ) : (
              <TaskComposer space={space} />
            ))}
          <section aria-labelledby="dr-task-list-title">
            <div className="dr-card-head">
              <h3 id="dr-task-list-title">
                {t("项目报告", "Project reports")}
              </h3>
              {space.allowedActions.includes("create") && (
                <button
                  type="button"
                  className="button hui-btn-soft small"
                  aria-pressed={manual}
                  onClick={() => setManual(!manual)}
                >
                  {manual
                    ? t("改用 AI 报告任务", "Use an AI report task")
                    : t("手动创建报告", "Create a report by hand")}
                </button>
              )}
            </div>
            {list.value ? (
              list.value.length ? (
                <ul className="dr-task-list">
                  {list.value.map((r) => (
                    <TaskRow key={r.id} r={r} />
                  ))}
                </ul>
              ) : (
                <p className="dr-muted">
                  {t("还没有报告。", "No reports yet.")}
                </p>
              )
            ) : (
              <Loading resource={list} />
            )}
          </section>
        </>
      )}
    </div>
  );
}

function TaskRow({ r }) {
  const t = useT();
  const s = r.pipeline ? describeStatus(r.pipeline.status, t) : null;
  return (
    <li className="dr-task-row">
      <a href={reportRoute(r.id)}>{r.title}</a>
      {s ? (
        <span className="dr-status" data-tone={s.tone}>
          <HarnessIcon
            name={s.icon}
            size={12}
            interactive={false}
            aria-hidden="true"
          />
          {s.label}
          {r.pipeline.status === "running" &&
          (r.pipeline.currentNodeId || r.pipeline.currentNodeName)
            ? " · " +
              nameOf(
                {
                  id: r.pipeline.currentNodeId,
                  name: r.pipeline.currentNodeName,
                },
                t,
              )
            : ""}
        </span>
      ) : (
        <span className="dr-status" data-tone="idle">
          {t("手工 · ", "Manual · ")}
          {stateLabel(r.state, t)}
        </span>
      )}
      {r.pipeline?.isTestRelay && (
        <span className="dr-chip" data-tone="wait">
          {t("测试中继", "Test relay")}
        </span>
      )}
    </li>
  );
}

function ProjectContext({ space }) {
  const t = useT();
  return (
    <>
      <p className="dr-muted">
        {t(
          "这里的资料和已批准的项目知识，是 AI 写作与校审共用的项目上下文。每次运行会冻结一份快照；新上传的资料要在报告任务里显式更新后才会交给 AI。",
          "Material and approved project knowledge here form the shared context for AI writing and review. Each run freezes a snapshot; new uploads reach the AI only after you update the task context.",
        )}
      </p>
      <div id="dr-ctx-materials">
        <Materials space={space} />
      </div>
      <div id="dr-ctx-knowledge">
        <Knowledge space={space} />
      </div>
    </>
  );
}

function Decisions({ space }) {
  const t = useT();
  const rows = useResource(
    (signal) => loadDecisions(space.projectId, signal),
    [space.projectId],
  );
  if (!rows.value) return <Loading resource={rows} />;
  const items = rows.value;
  return (
    <section aria-labelledby="dr-decisions-title">
      <h3 id="dr-decisions-title">{t("待我决定", "My decisions")}</h3>
      {items.map((d) => {
        const s = describeStatus(d.status, t);
        return (
          <p key={d.reportId} className="dr-task-row">
            <a href={reportRoute(d.reportId)}>{d.title}</a>
            <span className="dr-status" data-tone={s.tone}>
              <HarnessIcon
                name={s.icon}
                size={12}
                interactive={false}
                aria-hidden="true"
              />
              {s.label}
            </span>
          </p>
        );
      })}
      {!items.length && (
        <p className="dr-muted">
          {t("当前没有需要你决定的事项。", "Nothing needs your decision.")}
        </p>
      )}
    </section>
  );
}
