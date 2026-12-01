import React, { useEffect, useRef, useState } from "react";
import { api, reportPath, spacePath, transition } from "./http";
import { reportRoute, versionRoute } from "./route";
import {
  Action,
  Loading,
  SafeHTML,
  Select,
  useResource,
  useShell,
  useT,
} from "./ui";
import { Learnings } from "./Panels";
import { CreateReport } from "./Project";
import { ModelChoice } from "./Suggestions";
function Downloads({ id, version, word }) {
  const t = useT(),
    url =
      reportPath(id) +
      "/revisions/" +
      encodeURIComponent(version) +
      "/export?format=";
  return (
    <div className="dr-downloads">
      <a href={url + "md"}>{t("下载 Markdown", "Download Markdown")}</a>
      <a href={url + "html"}>
        {t("下载打印版 HTML", "Download printable HTML")}
      </a>
      {word === true ? (
        <a href={url + "docx"}>
          {t("下载可编辑 Word", "Download editable Word")}
        </a>
      ) : word === false ? (
        <small>
          {t(
            "此服务器的 Word 转换器不可用。",
            "Word conversion is unavailable on this server.",
          )}
        </small>
      ) : null}
    </div>
  );
}
export function Versions({ data }) {
  const t = useT(),
    id = data.report.id,
    path = reportPath(id);
  const history = useResource(
    () => api(path + "/revisions"),
    [path, data.report.stateVersion],
  );
  const [from, setFrom] = useState(""),
    [to, setTo] = useState("draft"),
    [diff, setDiff] = useState(null);
  if (!history.value) return <Loading resource={history} />;
  const options = [
    ["draft", t("当前草稿", "Current draft")],
    ...(history.value.releases || []).map((r) => [
      r.label,
      t("正式版 ", "Release ") + r.label,
    ]),
    ...(history.value.revisions || []).map((r) => [
      r.label,
      (r.kind === "submission"
        ? t("送审稿 ", "Submission ")
        : t("校审修订 ", "Review revision ")) + r.label,
    ]),
  ];
  const start = from || options[1]?.[0];
  return (
    <section>
      {options.map(([v, name]) => (
        <div key={v} className="dr-card">
          <a href={versionRoute(id, v)}>{name}</a>
          <Downloads id={id} version={v} />
        </div>
      ))}
      {options.length > 1 && (
        <>
          <Select
            label={t("对比起点", "Compare from")}
            options={options}
            value={start}
            onChange={setFrom}
          />
          <Select
            label={t("对比终点", "Compare to")}
            options={options}
            value={to}
            onChange={setTo}
          />
          <Action
            onClick={async () =>
              setDiff(
                await api(
                  path +
                    "/diff?from=" +
                    encodeURIComponent(start) +
                    "&to=" +
                    encodeURIComponent(to),
                ),
              )
            }
          >
            {t("对比版本", "Compare versions")}
          </Action>
        </>
      )}
      {diff && (
        <>
          {!!diff.files?.length && (
            <p>
              {t(
                "仅显示有变化的行及附近内容，完整正文请打开版本。",
                "Only changed lines and nearby context are shown. Open the version for the full text.",
              )}
            </p>
          )}
          {diff.files?.map((f, i) => (
            <section key={i}>
              <h3>{f.assetName}</h3>
              <div className="dr-diff">
                {[
                  ["del", diff.from],
                  ["add", diff.to],
                ].map(([kind, name]) => (
                  <div key={kind}>
                    <strong>{name}</strong>
                    <ul aria-label={name + t(" 对比行", " comparison lines")}>
                      {f.lines
                        .filter(([k]) => k === "ctx" || k === kind)
                        .map(([k, line], n) => (
                          <li key={n} className={"dr-" + k}>
                            {k === kind && (
                              <b>
                                {k === "add"
                                  ? t("新增行：", "Added line:")
                                  : t("删除行：", "Deleted line:")}
                              </b>
                            )}
                            {line}
                          </li>
                        ))}
                    </ul>
                  </div>
                ))}
              </div>
            </section>
          ))}
          {diff.moved?.map((m, i) => (
            <p key={i}>
              {m.heading} · {t("第 ", "Section ")}
              {m.from}
              {t(" 节 → 第 ", " → section ")}
              {m.to}
              {t(" 节", "")}
            </p>
          ))}
          {!diff.moved?.length && !diff.files?.length && (
            <p>
              {t(
                "两个版本的章节内容一致。",
                "Both versions have identical sections.",
              )}
            </p>
          )}
        </>
      )}
    </section>
  );
}
function Retrospective({ data, space, version }) {
  const t = useT(),
    path = reportPath(data.report.id),
    pending = useRef(new Set()),
    [model, setModel] = useState(""),
    [history, setHistory] = useState(false),
    [list, setList] = useState(false),
    [generation, setGeneration] = useState(0);
  const [runs, setRuns] = useState({}),
    session = useRef({
      alive: true,
      open: false,
    });
  const state = session.current;
  async function read() {
    if (state.loading) return;
    clearTimeout(state.timer);
    state.loading = true;
    try {
      const rows = (await api(path + "/rsi-runs")).filter(
        (r) => r.releaseLabel === version.label,
      );
      if (!state.alive) return;
      let completed = false;
      for (const row of rows) {
        if (["queued", "running"].includes(row.status))
          pending.current.add(row.id);
        else if (pending.current.delete(row.id) && row.status === "proposed")
          completed = true;
      }
      if (completed) setGeneration((n) => n + 1);
      setRuns({
        value: rows,
      });
      if (state.open && pending.current.size)
        state.timer = setTimeout(read, 700);
    } catch (error) {
      if (state.alive)
        setRuns({
          error,
        });
    } finally {
      state.loading = false;
    }
  }
  useEffect(() => {
    state.open = history;
    if (history) read();
    else clearTimeout(state.timer);
  }, [history]);
  useEffect(
    () => () => {
      state.alive = false;
      clearTimeout(state.timer);
    },
    [],
  );
  const active = runs.value?.some((r) =>
    ["queued", "running"].includes(r.status),
  );
  return (
    <>
      <details onToggle={(e) => setHistory(e.currentTarget.open)}>
        <summary>{t("正式版复盘", "Release retrospective")}</summary>
        {history && (
          <>
            {!runs.value ? (
              <Loading
                resource={{
                  ...runs,
                  retry: read,
                }}
              />
            ) : (
              <>
                {data.allowedActions.includes("rsi") && !active && (
                  <>
                    <ModelChoice
                      label={t("复盘模型", "Retrospective model")}
                      value={model}
                      onChange={setModel}
                    />
                    <Action
                      onClick={async () => {
                        const { run } = await api(
                          path +
                            "/releases/" +
                            encodeURIComponent(version.label) +
                            "/rsi",
                          "POST",
                          {
                            model,
                          },
                        );
                        pending.current.add(run.id);
                        await read();
                      }}
                    >
                      {t("为 ", "Generate candidates for ") +
                        version.label +
                        t(" 生成复盘候选", "")}
                    </Action>
                  </>
                )}
                {runs.value.map((r) => (
                  <div key={r.id}>
                    <p>
                      {r.releaseLabel}
                      {t(" · 第 ", " · Attempt ")}
                      {r.attempt}
                      {t(" 次 · ", " · ")}
                      {
                        {
                          queued: t("排队中", "Queued"),
                          running: t("生成中", "Running"),
                          proposed: t("候选生成完成", "Candidates ready"),
                          failed: t("生成失败", "Failed"),
                        }[r.status]
                      }
                    </p>
                    {r.error && (
                      <p role="alert">
                        {t(
                          "复盘未完成，请核对配置后重试。",
                          "Check configuration and retry.",
                        )}
                      </p>
                    )}
                    <details>
                      <summary>{t("查看本轮依据", "View evidence")}</summary>
                      {r.evidence?.map((v) => (
                        <div key={v.ref}>
                          <small>{v.ref}</small>
                          <pre>{v.text}</pre>
                        </div>
                      ))}
                    </details>
                  </div>
                ))}
              </>
            )}
          </>
        )}
      </details>
      <details onToggle={(e) => setList(e.currentTarget.open)}>
        <summary>{t("经验与技能", "Experience and skills")}</summary>
        {list && (
          <Learnings data={data} space={space} refreshKey={generation} />
        )}
      </details>
    </>
  );
}
export function VersionPage({ route }) {
  const shell = useShell(),
    t = useT(),
    path = reportPath(route.id),
    refs = useRef(null),
    [history, setHistory] = useState(false);
  const res = useResource(async () => {
    const [v, data] = await Promise.all([
      api(path + "/revisions/" + encodeURIComponent(route.ref) + "?render=1"),
      api(path),
    ]);
    const space = await api(spacePath(v.projectId));
    return {
      v,
      data,
      space,
    };
  }, [path, route.ref]);
  if (!res.value) return <Loading resource={res} />;
  const { v, data, space } = res.value,
    source = data.releases?.find((r) => r.label === v.label);
  return (
    <>
      <a href={reportRoute(route.id)}>{t("返回报告", "Return to report")}</a>
      <div className="dr-reading">
        <h2>{v.title}</h2>
        <p>
          {(v.released
            ? t("正式版本 ", "Release ")
            : t("过程版本 ", "Working version ")) + v.label}
        </p>
        {v.released && (
          <dl>
            <dt>{t("编写人", "Writers")}</dt>
            <dd>{v.writers || t("未记录", "Unrecorded")}</dd>
            <dt>{t("校审人", "Reviewers")}</dt>
            <dd>{v.reviewers || t("未记录", "Unrecorded")}</dd>
            <dt>{t("发布时间", "Published")}</dt>
            <dd>
              <time dateTime={v.createdAt}>
                {new Intl.DateTimeFormat(t("zh-CN", "en"), {
                  dateStyle: "long",
                  timeStyle: "long",
                }).format(new Date(v.createdAt))}
              </time>
            </dd>
          </dl>
        )}
        <Downloads
          id={route.id}
          version={v.label === "draft" ? "draft" : route.ref}
          word={v.released ? !!v.wordExportAvailable : undefined}
        />
        <details onToggle={(e) => setHistory(e.currentTarget.open)}>
          <summary>{t("版本与对比", "Versions and comparison")}</summary>
          {history && <Versions data={data} />}
        </details>
        {v.released && (
          <Retrospective
            {...{
              data,
              space,
              version: v,
            }}
          />
        )}
        {source && data.allowedActions.includes("start_draft") && (
          <Action
            onClick={async () => {
              await transition(data.report, "start_draft", {
                seedReleaseId: source.id,
              });
              shell.navigate(reportRoute(route.id));
            }}
          >
            {t("以此版本开启下一版草稿", "Start a draft from this version")}
          </Action>
        )}
        {source && space.allowedActions.includes("create") && (
          <details>
            <summary>
              {t("以此版本衍生新报告", "Create a report from this version")}
            </summary>
            <CreateReport space={space} source={source.id} />
          </details>
        )}
        {v.sections.map((sec, i) => (
          <section key={sec.id}>
            <h2>{sec.heading}</h2>
            <SafeHTML
              html={v.rendered[i]}
              heading={sec.heading + t("表格", " table")}
              onReference={(n) => refs.current?.children[n - 1]?.focus()}
            />
            {!v.released &&
              v.sources?.[sec.id]?.map((s) => (
                <p key={s.marker}>
                  {s.title} · {s.marker}
                </p>
              ))}
          </section>
        ))}
        {v.references?.length > 0 && (
          <section>
            <h2>{t("参考来源", "References")}</h2>
            <ol ref={refs}>
              {v.references.map((label, i) => (
                <li key={i} tabIndex={-1}>
                  {label}
                </li>
              ))}
            </ol>
          </section>
        )}
      </div>
    </>
  );
}
