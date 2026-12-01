import React, { useEffect, useRef, useState } from "react";
import { reportPath, spacePath, api } from "./http";
import { sectionRoute, projectRoute } from "./route";
import {
  useResource,
  useT,
  useShell,
  Action,
  Tabs,
  SafeHTML,
  Loading,
} from "./ui";
import { useEditor } from "./useEditor";
import { TeamPicker } from "./Project";
import { Knowledge, Materials, Learnings } from "./Panels";
import { Versions } from "./Versions";
import { Comments, Review } from "./Review";
import { Suggestions } from "./Suggestions";
export function Workspace({ route }) {
  const path = reportPath(route.id);
  const loaded = useResource(async () => {
    const data = await api(path);
    return {
      data,
      space: await api(spacePath(data.report.projectId)),
    };
  }, [path]);
  return loaded.value ? (
    <Workbench initial={loaded.value} route={route} />
  ) : (
    <Loading resource={loaded} />
  );
}
function Workbench({ initial, route }) {
  const [drawer, setDrawer] = useState(false),
    [outline, setOutline] = useState(true);
  const drawerTrigger = useRef(null),
    panel = useRef(null);
  function closeDrawer() {
    setDrawer(false);
    drawerTrigger.current?.focus();
  }
  useEffect(() => {
    if (drawer)
      panel.current?.querySelector("[role=tab][aria-selected=true]")?.focus();
  }, [drawer]);
  const [data, setData] = useState(initial.data),
    [space, setSpace] = useState(initial.space),
    [epoch, setEpoch] = useState(0),
    [tab, setTab] = useState("materials"),
    [seen, setSeen] = useState(["materials"]);
  const t = useT(),
    shell = useShell(),
    editor = useRef(null),
    path = reportPath(route.id);
  const section =
    data.sections.find((s) => s.sectionId === route.section) ||
    data.sections[0];
  const editable = data.allowedActions.includes("edit");
  async function flush() {
    await editor.current?.flush();
  }
  async function apply(next) {
    setData(next);
    setCounts({
      open: next.openComments,
      signature: "",
    });
    setEpoch((i) => i + 1);
    setSpace((old) => ({
      ...old,
      releases: [
        ...(next.releases || []),
        ...(old.releases || []).filter((r) => r.reportId !== route.id),
      ],
    }));
  }
  const refresh = async () => apply(await api(path));
  async function mutate(method, suffix, payload) {
    return withSavedDraft(async () => {
      try {
        await apply(await api(path + suffix, method, payload));
      } catch (e) {
        if (e.code === "structure_conflict") await refresh();
        throw e;
      }
    });
  }
  const busy = useRef(false),
    [saving, setSaving] = useState(false);
  async function withSavedDraft(operation) {
    if (busy.current)
      throw new Error(
        t("请等待当前操作完成。", "Wait for the current operation."),
      );
    busy.current = true;
    setSaving(true);
    try {
      await flush();
      return await operation();
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  const [counts, setCounts] = useState({
    open: data.openComments,
    signature: "",
  });
  function sync(rows) {
    setCounts({
      open: rows.filter((r) => r.status === "open").length,
      signature: JSON.stringify(rows.map((r) => [r.id, r.rowVersion])),
    });
  }
  const props = {
    data,
    space,
    section,
    flush,
    withSavedDraft,
    refresh,
    apply,
  };
  const title =
    data.report.state === "released"
      ? data.latestRelease?.title
      : data.report.state === "in_review" && !editable
        ? data.latestRevision?.title ||
          t("历史送审稿（原始标题未记录）", "Historical submission")
        : data.report.title;
  const labels = [
    ["materials", t("资料", "Materials")],
    ["ai", "AI"],
    ["comments", t("评论", "Comments")],
    ["versions", t("版本", "Versions")],
    ["knowledge", t("知识", "Knowledge")],
    ["learnings", t("经验", "Experience")],
  ];
  return (
    <div inert={saving} aria-busy={saving}>
      <a href={projectRoute(space.projectId)}>{space.name}</a>
      <h2>{title}</h2>
      {["writer", "reviewer"].map((role) => (
        <span key={role}>
          {role === "writer"
            ? t("编写 · ", "Writers · ")
            : t("校审 · ", "Reviewers · ")}
          {data.participants
            .filter((p) => p.role === role)
            .map(
              (p) =>
                space.members.find((m) => m.userId === p.userId)?.name ||
                t("已离开项目", "Former member"),
            )
            .join("、")}{" "}
        </span>
      ))}
      <Review
        key={"review-" + data.report.stateVersion}
        {...props}
        open={counts.open}
        commentVersion={counts.signature}
        reloadCount={async () => sync(await api(path + "/comments"))}
      />
      <Metadata
        key={data.report.stateVersion}
        {...{
          data,
          space,
          mutate,
        }}
      />
      <button
        ref={drawerTrigger}
        type="button"
        className="button dr-panel-toggle"
        aria-expanded={drawer}
        aria-controls="dr-tools"
        onClick={() => setDrawer(!drawer)}
      >
        {t("辅助面板", "Report tools")}
      </button>
      <div className="dr-bench">
        <nav aria-label={t("章节", "Sections")}>
          <h3>{t("章节", "Sections")}</h3>
          <button
            type="button"
            className="button dr-outline-toggle"
            aria-expanded={outline}
            aria-controls="dr-outline"
            onClick={() => setOutline(!outline)}
          >
            {outline
              ? t("收起章节", "Collapse outline")
              : t("展开章节", "Expand outline")}
          </button>
          <div id="dr-outline" data-expanded={outline}>
            {data.sections.map((s) => (
              <a
                key={s.sectionId}
                aria-current={section.sectionId === s.sectionId}
                href={sectionRoute(route.id, s.sectionId)}
              >
                {s.heading}
              </a>
            ))}
            {editable && (
              <Action
                onClick={() =>
                  mutate("POST", "/sections", {
                    afterSectionId: section.sectionId,
                    baseStructureVersion: data.report.structureVersion,
                  })
                }
              >
                {t("添加章节", "Add section")}
              </Action>
            )}
          </div>
        </nav>
        <Editor
          key={section.sectionId + ":" + epoch}
          {...{
            editor,
            path,
            section,
            editable,
            data,
            mutate,
          }}
          saved={(updated) =>
            setData((old) => ({
              ...old,
              sections: old.sections.map((s) =>
                s.sectionId === updated.sectionId ? updated : s,
              ),
            }))
          }
        />
        <aside
          id="dr-tools"
          ref={panel}
          data-open={drawer}
          aria-label={t("报告辅助面板", "Report tools")}
          onKeyDown={(e) => {
            if (e.key === "Escape" && drawer) closeDrawer();
          }}
        >
          <button
            type="button"
            className="button dr-panel-toggle"
            onClick={closeDrawer}
          >
            {t("关闭面板", "Close panel")}
          </button>
          <Tabs
            items={labels}
            value={tab}
            change={(v) => {
              setTab(v);
              setSeen((old) => (old.includes(v) ? old : [...old, v]));
            }}
          />
          {seen.map((key) => (
            <div hidden={tab !== key} key={key}>
              {key === "versions" ? (
                <Versions data={data} />
              ) : key === "comments" ? (
                <Comments {...props} sync={sync} />
              ) : key === "materials" ? (
                <Materials {...props} />
              ) : key === "knowledge" ? (
                <Knowledge {...props} />
              ) : key === "learnings" ? (
                <Learnings {...props} />
              ) : key === "ai" ? (
                <Suggestions {...props} active={tab === key} />
              ) : null}
            </div>
          ))}
        </aside>
      </div>
    </div>
  );
}
function Metadata({ data, space, mutate }) {
  const t = useT(),
    [title, setTitle] = useState(data.report.title);
  const ids = (role) =>
    data.participants.filter((p) => p.role === role).map((p) => p.userId);
  const [writers, setWriters] = useState(ids("writer")),
    [reviewers, setReviewers] = useState(ids("reviewer"));
  const save = (fields) =>
    mutate("PATCH", "", {
      expectedStateVersion: data.report.stateVersion,
      ...fields,
    });
  return (
    <>
      {data.allowedActions.includes("rename") && (
        <details>
          <summary>{t("修改报告标题", "Rename report")}</summary>
          <input
            aria-label={t("报告标题", "Report title")}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <Action
            onClick={() =>
              save({
                title,
              })
            }
          >
            {t("保存标题", "Save title")}
          </Action>
        </details>
      )}
      {data.allowedActions.includes("assign") && (
        <details>
          <summary>{t("报告成员分工", "Report assignments")}</summary>
          <TeamPicker
            space={space}
            role="writer"
            value={writers}
            onChange={setWriters}
          />
          <TeamPicker
            space={space}
            role="reviewer"
            value={reviewers}
            onChange={setReviewers}
          />
          <Action
            onClick={() =>
              save({
                writers,
                reviewers,
              })
            }
          >
            {t("保存报告成员", "Save assignments")}
          </Action>
        </details>
      )}
    </>
  );
}
function Editor({ editor, path, data, section, editable, mutate, saved }) {
  const t = useT(),
    shell = useShell(),
    session = useEditor(path, section, saved),
    { s, edit, flush } = session;
  const [citation, showCitation] = useState(false);
  const cited = useResource(async () => {
    if (!citation) return [];
    const [snapshot, materials] = await Promise.all([
      api(path + "/revisions/draft"),
      api(
        spacePath(data.report.projectId) +
          "/materials?reportId=" +
          encodeURIComponent(data.report.id),
      ),
    ]);
    const verified = snapshot.sources?.[section.sectionId] || [];
    const alreadyCited = new Set(verified.map((source) => source.ref));
    const markers = new Set(verified.map((source) => source.marker));
    return [
      ...verified,
      ...materials
        .filter(
          (m) =>
            m.textStatus !== "unsupported" &&
            !alreadyCited.has(m.id) &&
            !markers.has(m.id + "_1"),
        )
        .map((m) => ({
          marker: m.id + "_1",
          title: m.name,
          unverified: true,
        })),
    ];
  }, [path, section.sectionId, citation]);
  const [preview, setPreview] = useState(!editable),
    [result, setResult] = useState(null),
    [copy, setCopy] = useState(false),
    body = useRef(),
    recovery = useRef();
  useEffect(() => {
    editor.current = session;
    return () => {
      editor.current = null;
    };
  }, []);
  useEffect(() => {
    if (!preview) return;
    let active = true;
    const promise = editable
      ? api("/api/doc-reports/preview", "POST", {
          projectId: data.report.projectId,
          reportId: data.report.id,
          markdown: s.body,
        })
      : api(
          path +
            "/sections/" +
            encodeURIComponent(section.sectionId) +
            "/preview",
        );
    promise.then(
      (v) => active && setResult(v),
      (e) =>
        active &&
        setResult({
          error: e.message,
        }),
    );
    return () => {
      active = false;
    };
  }, [preview]);
  const readonly = !editable || s.frozen;
  const idx = data.sections.findIndex((v) => v.sectionId === section.sectionId);
  function move(delta) {
    const order = data.sections.map((v) => v.sectionId);
    [order[idx], order[idx + delta]] = [order[idx + delta], order[idx]];
    return mutate("PUT", "/structure", {
      order,
      baseStructureVersion: data.report.structureVersion,
    });
  }
  function insert(mark) {
    const node = body.current;
    const at = node.selectionStart;
    edit({
      body: s.body.slice(0, at) + mark + s.body.slice(node.selectionEnd),
    });
    node.focus();
  }
  return (
    <section
      className="dr-sheet"
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === "s") {
          e.preventDefault();
          flush().catch(() => {});
        }
      }}
    >
      <div className="dr-heading">
        <h3>{t("章节正文", "Section text")}</h3>
        <small role="status">
          {!editable
            ? t("只读", "Read only")
            : {
                saved: t("已保存", "Saved"),
                dirty: t("待保存", "Unsaved"),
                saving: t("保存中…", "Saving…"),
                failed: t("未保存", "Not saved"),
              }[s.status]}
          {editable && s.status === "saved" && s.base.updatedAt && (
            <time dateTime={s.base.updatedAt}>
              {" "}
              ·{" "}
              {new Intl.DateTimeFormat(t("zh-CN", "en"), {
                hour: "2-digit",
                minute: "2-digit",
              }).format(new Date(s.base.updatedAt))}
            </time>
          )}
        </small>
      </div>
      <Action onClick={() => setPreview(!preview)}>
        {preview
          ? t("查看原文", "Show source")
          : editable
            ? t("预览", "Preview")
            : t("查看排版", "Show preview")}
      </Action>
      <div
        hidden={preview}
        onCompositionStart={() => session.composition(true)}
        onCompositionEnd={() => session.composition(false)}
      >
        <input
          aria-label={t("章节标题", "Section title")}
          readOnly={readonly}
          value={s.heading}
          onChange={(e) =>
            edit({
              heading: e.target.value,
            })
          }
        />
        {!readonly && (
          <div className="dr-row">
            {[
              ["## ", t("标题", "Heading")],
              ["- ", t("列表", "List")],
              ["**文字**", t("加粗", "Bold")],
            ].map(([mark, label]) => (
              <Action key={mark} onClick={() => insert(mark)}>
                {label}
              </Action>
            ))}
            <Action onClick={() => showCitation(!citation)}>
              {t("插入引用", "Insert citation")}
            </Action>
            {citation && (
              <div>
                {cited.value?.map((v) => (
                  <Action
                    key={v.marker}
                    onClick={() => {
                      insert("[[cite:" + v.marker + "]]");
                      showCitation(false);
                    }}
                  >
                    {v.title} ·{" "}
                    {v.unverified
                      ? t("待核实来源", "Unverified source")
                      : v.marker}
                  </Action>
                ))}
                {cited.error && <Loading resource={cited} />}
                {cited.value?.some((v) => v.unverified) && (
                  <p>
                    {t(
                      "待核实标记只插入正文。核对并采纳带有该来源的建议后，定稿可显示编号出处。",
                      "An unverified marker inserts text only. Review and accept a suggestion with that source to include it in the release references.",
                    )}
                  </p>
                )}
                {cited.value?.length === 0 &&
                  t(
                    "本章尚无已核实引用。可在 AI 面板选择资料并核对建议来源。",
                    "No verified citations in this section. Select materials in AI and review the suggested sources.",
                  )}
              </div>
            )}
          </div>
        )}
        <textarea
          className="dr-body"
          ref={body}
          aria-label={t("章节正文", "Section text")}
          readOnly={readonly}
          value={s.body}
          onChange={(e) =>
            edit({
              body: e.target.value,
            })
          }
        />
      </div>
      {preview && result && (
        <>
          <SafeHTML html={result.html || ""} heading={s.heading} />
          {result.error}
          {result.lint?.map((l) => (
            <small key={l}>{l}</small>
          ))}
        </>
      )}
      {editable && (
        <details>
          <summary>{t("章节操作", "Section actions")}</summary>
          <Action
            onClick={async () => {
              try {
                await flush();
              } catch (error) {
                if (!s.error) throw error;
              }
            }}
          >
            {t("立即保存", "Save now")}
          </Action>
          {idx > 0 && (
            <Action onClick={() => move(-1)}>{t("上移", "Move up")}</Action>
          )}
          {idx < data.sections.length - 1 && (
            <Action onClick={() => move(1)}>{t("下移", "Move down")}</Action>
          )}
          {data.sections.length > 1 && (
            <Action
              onClick={async () => {
                await flush();
                if (
                  await shell.confirm({
                    title: t("删除本章及其正文？", "Delete section and text?"),
                    danger: true,
                  })
                )
                  await mutate(
                    "DELETE",
                    "/sections/" +
                      encodeURIComponent(section.sectionId) +
                      "?baseVersion=" +
                      s.base.version +
                      "&baseStructureVersion=" +
                      data.report.structureVersion,
                  );
              }}
            >
              {t("删除本章", "Delete section")}
            </Action>
          )}
        </details>
      )}
      {s.error && <p role="alert">{s.error}</p>}
      {s.remote && (
        <>
          <h4>{t("章节已有其他修改", "Section changed elsewhere")}</h4>
          <pre>
            {s.base.heading}
            {"\n"}
            {s.base.body}
          </pre>
          <pre>
            {s.remote.heading}
            {"\n"}
            {s.remote.body}
          </pre>
          <Action onClick={() => session.adopt(false)}>
            {t("采用服务端版本", "Use server version")}
          </Action>
          <Action
            onClick={async () => {
              if (
                await shell.confirm({
                  title: t("保存合并后的修改？", "Save merged changes?"),
                })
              )
                await session.adopt(true);
            }}
          >
            {t("保存合并后的修改", "Save merged changes")}
          </Action>
        </>
      )}
      {s.frozen && (
        <>
          <Action
            onClick={async () => {
              setCopy(true);
              requestAnimationFrame(() => {
                recovery.current?.focus();
                recovery.current?.select();
              });
              try {
                await navigator.clipboard.writeText(s.heading + "\n" + s.body);
              } catch {
                /* selection is available on HTTP */
              }
            }}
          >
            {t("复制未保存文字", "Copy unsaved text")}
          </Action>
          <Action
            onClick={() => {
              session.discard();
              shell.navigate(projectRoute(data.report.projectId));
            }}
          >
            {t("放弃本地修改并继续", "Discard local changes and continue")}
          </Action>
          {copy && (
            <textarea
              ref={recovery}
              aria-label={t("未保存文字", "Unsaved text")}
              readOnly
              value={s.heading + "\n" + s.body}
            />
          )}
        </>
      )}
      {session.backup && !s.error && (
        <div>
          <p>
            {t("有一段未保存的文字", "Unsaved text available")}{" "}
            {session.backup.baseVersion !== s.base.version &&
              t("基于较早版本", "Based on an older version")}
          </p>
          <pre>{session.backup.body}</pre>
          <Action
            onClick={() =>
              edit({
                heading: session.backup.heading,
                body: session.backup.body,
              })
            }
          >
            {t("恢复到编辑框", "Restore text")}
          </Action>
          <Action onClick={session.forget}>{t("丢弃", "Discard")}</Action>
        </div>
      )}
    </section>
  );
}
