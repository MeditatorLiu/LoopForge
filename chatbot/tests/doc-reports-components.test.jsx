import React from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Shell } from "../src/doc-reports/ui";
import { Workspace } from "../src/doc-reports/Workspace";
import { Home, Project } from "../src/doc-reports/Project";
import { VersionPage } from "../src/doc-reports/Versions";
import { Knowledge, Materials, Learnings } from "../src/doc-reports/Panels";
import { Suggestions } from "../src/doc-reports/Suggestions";
import { Review, Comments } from "../src/doc-reports/Review";
import { mountReports } from "../src/doc-reports/DocReportsApp";

const project = {
  id: "p",
  name: "合成项目",
  ownerId: 1,
  members: [{ userId: 2 }],
};
const roles = [
  { userId: 1, role: "writer" },
  { userId: 2, role: "reviewer" },
  { userId: 3, role: "reviewer", stale: true },
];
const space = {
  name: project.name,
  projectId: "p",
  actorId: 1,
  rowVersion: 4,
  enabled: true,
  roles,
  members: [
    { userId: 1, name: "林" },
    { userId: 2, name: "宋" },
  ],
  settings: { allowSharedKnowledge: true },
  releases: [{ reportId: "r", id: "rel", label: "v1", title: "已发布" }],
  caps: { admin: true, interactive: true },
  allowedActions: [
    "create",
    "configure",
    "upload",
    "delete_material",
    "bind",
    "approve_binding",
    "revoke_binding",
    "learning_decision",
    "approve_platform_learning",
  ],
};
const report = {
  id: "r",
  projectId: "p",
  state: "drafting",
  title: "监测报告",
  stateVersion: 3,
  structureVersion: 2,
  releaseMajor: 1,
  releaseMinor: 0,
  latestRevisionId: "rev",
};
const sections = [
  { sectionId: "s", version: 2, heading: "签收", body: "45" },
  { sectionId: "s2", version: 1, heading: "复核", body: "补测" },
];
const data = {
  report,
  sections,
  participants: roles,
  caps: { admin: true },
  openComments: 1,
  actorId: 1,
  allowedActions: [
    "edit",
    "rename",
    "assign",
    "comment",
    "comment_status",
    "write",
    "review",
    "decide",
    "upload",
    "delete_material",
    "bind",
    "rsi",
    "start_draft",
    "release",
    "archive",
    "submit",
    "return",
  ],
  latestRevision: { id: "rev", label: "rev-1", kind: "submission" },
  openRound: { round: 1, summary: "已核对" },
  releases: space.releases,
};
const frozen = {
  title: "已发布",
  projectId: "p",
  released: true,
  wordExportAvailable: true,
  label: "v1",
  writers: "林",
  reviewers: "宋",
  createdAt: "2025-01-01T08:00:00Z",
  sections: [{ id: "s", heading: "第一章" }],
  rendered: [
    '<p>45 <button data-source-number="1">[1]</button></p><table><tbody><tr><td>45</td></tr></tbody></table>',
  ],
  references: ["签收单"],
};
const material = {
  id: "mat",
  name: "采样单.txt",
  size: 23,
  uploadedBy: 1,
  textStatus: "truncated",
};
const learning = {
  id: "L",
  originReportId: "r",
  projectId: "p",
  kind: "skill",
  status: "proposed",
  version: 1,
  rowVersion: 3,
  title: "分批核算",
  description: "说明",
  body: "核对签收",
  rationale: "可复用",
  evidenceRefs: ["rev-1"],
  audience: "writing",
  scope: "project",
  reviewNote: "已阅",
  retireHint: "过期后停用",
};
const shell = {
  user: () => ({ id: 1 }),
  route: () => "#/reports",
  t: (zh) => zh,
  navigate: vi.fn(),
  confirm: vi.fn(async () => true),
  guard: { current: null },
};
const hist = { revisions: [data.latestRevision], releases: space.releases };
let stubs, writes;
const url = "/api/doc-reports/r",
  sp = "/api/doc-report-spaces/p";
beforeEach(() => {
  writes = [];
  stubs = {
    "/api/auth/current": { authRequired: true, user: { id: 1 } },
    "/api/projects": [project],
    "/api/users": [
      { id: 1, loginName: "林" },
      { id: 2, loginName: "宋" },
    ],
    [sp]: space,
    [sp + "/decisions"]: [],
    [sp + "/queue"]: [report],
    [sp + "/reports"]: [report],
    [url]: data,
    [url + "/revisions"]: hist,
    [url + "/revisions/v1"]: frozen,
    [url + "/revisions/draft"]: {
      sources: {
        s: [{ title: "签收单", ref: "receipt", marker: "receipt_1" }],
      },
    },
    [url + "/comments"]: [
      {
        id: "c",
        body: "单位？",
        status: "open",
        rowVersion: 1,
        authorId: 2,
        sectionId: "s",
        quote: "45",
      },
    ],
    [url + "/ai/suggestions"]: [],
    [url + "/diff"]: {
      from: "v1",
      to: "draft",
      files: [
        {
          assetName: "签收",
          lines: [
            ["ctx", "45"],
            ["add", "47"],
            ["del", "46"],
          ],
        },
      ],
      moved: [{ heading: "签收", from: 2, to: 1 }],
    },
    [sp + "/materials"]: [
      material,
      { ...material, id: "b", name: "扫描件", textStatus: "unsupported" },
    ],
    [sp + "/learnings"]: [learning],
    [sp + "/knowledge"]: [
      {
        id: "k",
        connectorId: "kb",
        sources: ["src"],
        mode: "allowlist",
        sharing: "project",
        status: "pending_approval",
        rowVersion: 2,
      },
    ],
    "/api/knowledge/connectors": [{ id: "kb", name: "资料库", enabled: true }],
    "/api/knowledge/connectors/kb/sources": [{ id: "src", name: "编校手册" }],
    "/api/assistant/models": { models: [{ id: "m", name: "试用模型" }] },
    [url + "/rsi-runs"]: [
      {
        id: "job",
        releaseLabel: "v1",
        attempt: 1,
        status: "proposed",
        evidence: [{ ref: "rev-1", text: "签收" }],
      },
    ],
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path, opts) => {
      const key = path.split("?")[0];
      if (opts.method === "GET") return Response.json(stubs[key] ?? []);
      const body =
        opts.body instanceof FormData
          ? opts.body
          : opts.body
            ? JSON.parse(opts.body)
            : null;
      writes.push({ key, method: opts.method, body });
      if (key.endsWith("/preview"))
        return Response.json({ html: "<p>排版内容</p>", lint: ["复核单位"] });
      if (key === sp + "/reports") return Response.json(data);
      if (key.endsWith("/rsi")) return Response.json({ run: { id: "job" } });
      if (opts.method === "PUT" && key.endsWith("/sections/s"))
        return Response.json({ ...sections[0], ...body, version: 3 });
      return Response.json(data);
    }),
  );
  shell.confirm.mockClear();
  shell.navigate.mockClear();
});
afterEach(() => vi.unstubAllGlobals());
const view = (node) =>
  render(<Shell.Provider value={shell}>{node}</Shell.Provider>);
const button = (name) => screen.getByRole("button", { name, exact: true });
async function click(name) {
  await act(async () => fireEvent.click(button(name)));
}
async function disclosure(name) {
  await act(async () =>
    fireEvent.click(
      screen.getByText(name, { exact: true, selector: "summary" }),
    ),
  );
}
async function fill(name, value) {
  await act(async () =>
    fireEvent.change(screen.getByLabelText(name, { exact: true }), {
      target: { value },
    }),
  );
}
async function choose(name, value) {
  await act(async () =>
    fireEvent.click(
      screen.getByRole("button", { name: new RegExp("^" + name + "：") }),
    ),
  );
  await act(async () =>
    fireEvent.click(
      await screen.findByRole("option", { name: value, exact: true }),
    ),
  );
}
test("home merges report decisions with manual work and links each report once", async () => {
  stubs[sp + "/decisions"] = [
    { reportId: "ai", title: "等待签发" },
    { reportId: "r", title: "待人工校审" },
  ];
  stubs[sp + "/queue"] = [
    report,
    { id: "manual", title: "手动续写" },
    { id: "hidden", pipeline: { status: "running" }, title: "写作中" },
  ];
  view(<Home />);
  for (const [id, name] of [
    ["ai", "等待签发"],
    ["r", "待人工校审"],
    ["manual", "手动续写"],
  ]) {
    expect(await screen.findByRole("link", { name })).toHaveAttribute(
      "href",
      "#/reports/r/" + id,
    );
  }
  expect(screen.queryByText("写作中")).toBeNull();
  expect(screen.queryByText(report.title)).toBeNull();
  expect(document.querySelector('a[href*="undefined"]')).toBeNull();
});
test("a single failed project can retry its queue independently", async () => {
  const broken = "/api/doc-report-spaces/b";
  stubs["/api/projects"] = [
    project,
    { ...project, id: "b", name: "第二个项目" },
  ];
  stubs[broken] = space;
  stubs[broken + "/decisions"] = [{ reportId: "b-r", title: "待签发" }];
  const respond = fetch.getMockImplementation();
  let fail = true;
  fetch.mockImplementation((path, opts) =>
    path === broken + "/decisions" && fail
      ? Promise.reject(new Error("读取失败"))
      : respond(path, opts),
  );
  view(<Home />);
  await screen.findByRole("alert");
  expect(screen.getByRole("link", { name: report.title })).toHaveAttribute(
    "href",
    "#/reports/r/r",
  );
  fail = false;
  await click("重试");
  expect(await screen.findByRole("link", { name: "待签发" })).toHaveAttribute(
    "href",
    "#/reports/r/b-r",
  );
  expect(screen.queryByRole("alert")).toBeNull();
});
test("English settings label the pipeline and manual review rule independently", async () => {
  render(
    <Shell.Provider value={{ ...shell, t: (_, en) => en }}>
      <Project route={{ id: "p", tab: "settings" }} />
    </Shell.Provider>,
  );
  expect(
    await screen.findByLabelText("Enable AI report pipeline"),
  ).toBeInTheDocument();
  expect(
    screen.getByLabelText("Manual flow: re-review after return"),
  ).toBeInTheDocument();
});
test("project directory, queue, scoped creation and partial role save", async () => {
  let v = view(<Home />);
  await screen.findByText(project.name, { selector: "a" });
  expect(screen.getByText(report.title)).toHaveAttribute(
    "href",
    "#/reports/r/r",
  );
  await click("新建项目");
  await fill("项目名称", "演练");
  await fill("搜索成员", "宋");
  fireEvent.click(screen.getByLabelText("项目成员 宋"));
  await click("创建项目");
  expect(writes.at(-1).body.members).toEqual([{ userId: 2, role: "member" }]);
  expect(shell.navigate).toHaveBeenCalled();
  v.unmount();
  v = view(<Project route={{ id: "p", tab: "settings" }} />);
  await screen.findByText("成员分工");
  expect(screen.getByLabelText("启用 AI 报告流程")).toBeInTheDocument();
  expect(
    screen.getByLabelText("手动流程：退回后必须再次校审"),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText("宋 编写"));
  await click("保存分工");
  expect(writes.at(-1)).toMatchObject({
    key: sp + "/roles/2",
    body: { roles: ["reviewer", "writer"] },
  });
  await click("清除失效分工 #3");
  await click("保存设置");
  await click("停用报告空间");
  expect(writes.at(-1).body.enabled).toBe(false);
  v.unmount();
  v = view(<Project route={{ id: "p", tab: "" }} />);
  await screen.findByRole("button", { name: "手动创建报告" });
  await click("手动创建报告");
  await screen.findByText("创建报告");
  await fill("报告标题", "续篇");
  await choose("正式版来源", "已发布 · v1");
  await click("创建草稿");
  expect(writes.at(-1).body).toMatchObject({
    seedReleaseId: "rel",
    writers: [1],
    reviewers: [2],
  });
  v.unmount();
  stubs["/api/auth/current"] = { authRequired: false };
  view(<Home />);
  expect(await screen.findByRole("alert")).toHaveTextContent("开启登录");
});
test("workspace keeps panel text while switching, edits structure and previews", async () => {
  view(<Workspace route={{ id: "r", section: "s" }} />);
  await screen.findByRole("heading", { name: "监测报告" });
  await disclosure("修改报告标题");
  await fill("报告标题", "新标题");
  await click("保存标题");
  expect(writes.at(-1).body).toMatchObject({
    expectedStateVersion: 3,
    title: "新标题",
  });
  await disclosure("报告成员分工");
  await click("保存报告成员");
  await click("标题");
  await click("插入引用");
  await screen.findByText("签收单 · receipt_1");
  await click("签收单 · receipt_1");
  await click("插入引用");
  await click("采样单.txt · 待核实来源");
  const body = screen.getByLabelText("章节正文").value;
  expect(body).toContain("[[cite:receipt_1]]");
  expect(body).toContain("[[cite:mat_1]]");
  await click("预览");
  await screen.findByText("排版内容");
  await click("查看原文");
  await disclosure("章节操作");
  await click("立即保存");
  await click("下移");
  await click("添加章节");
  await disclosure("章节操作");
  await click("删除本章");
  expect(writes.at(-1).method).toBe("DELETE");
  fireEvent.click(screen.getByRole("tab", { name: "评论" }));
  await screen.findByText("单位？");
  await fill("评论正文", "待补");
  fireEvent.click(screen.getByRole("tab", { name: "经验" }));
  await screen.findByRole("heading", { name: "分批核算" });
  fireEvent.click(screen.getByRole("tab", { name: "评论" }));
  expect(screen.getByLabelText("评论正文")).toHaveValue("待补");
  await click("添加章节评论");
  await disclosure("回复评论");
  await fill("回复正文", "按份");
  await click("提交回复");
  expect(writes.at(-1).body).toMatchObject({
    parentId: "c",
    revisionRef: "draft",
  });
  await click("标为已解决");
  for (const name of ["版本", "知识", "AI"]) {
    await act(async () => fireEvent.click(screen.getByRole("tab", { name })));
  }
});
test("material scope, purge confirmation, sharing approval and source allowlist", async () => {
  let v = view(<Materials data={data} space={space} />);
  await screen.findByText(material.name);
  const card = screen.getByText(material.name).closest(".dr-card");
  card.querySelector("details").open = true;
  await act(async () =>
    fireEvent.click(
      within(card).getByRole("button", { name: "永久清除文件内容" }),
    ),
  );
  expect(writes.at(-1).method).toBe("DELETE");
  const file = new File(["45"], "测量.txt");
  fireEvent.change(screen.getByLabelText("选择资料文件"), {
    target: { files: [file] },
  });
  await click("上传共享资料");
  expect(writes.at(-1).body.get("reportId")).toBe("r");
  v.unmount();
  v = view(
    <Materials
      data={data}
      space={{ ...space, caps: { ...space.caps, interactive: false } }}
    />,
  );
  const item = (await screen.findByText(material.name)).closest(".dr-card");
  item.querySelector("details").open = true;
  expect(
    within(item).queryByRole("button", { name: "永久清除文件内容" }),
  ).toBeNull();
  v.unmount();
  view(<Knowledge data={data} space={space} />);
  await screen.findByText("kb");
  await click("批准共享");
  await click("撤销绑定");
  await choose("知识共享范围", "项目共享，需管理员批准");
  fireEvent.click(await screen.findByLabelText("编校手册"));
  await click("保存知识绑定");
  expect(writes.at(-1).body).toMatchObject({
    reportId: "r",
    sources: ["src"],
    sharing: "project",
    mode: "allowlist",
  });
});
test("learning approval explicitly binds scope, handles archived origins and requires platform confirmation", async () => {
  let v = view(<Learnings space={space} data={data} />);
  await screen.findByRole("heading", { name: "分批核算" });
  await disclosure("审批候选");
  await click("确认批准并启用");
  expect(screen.getByRole("alert")).toHaveTextContent("继承范围");
  await choose("继承范围", "全平台");
  await click("确认批准并启用");
  expect(screen.getByRole("alert")).toHaveTextContent("全平台");
  fireEvent.click(screen.getByLabelText("确认平台共享内容已排除机密资料"));
  await fill("可复用正文", "合成");
  await fill("审批备注", "已核对");
  await click("确认批准并启用");
  expect(writes.at(-1).body).toMatchObject({
    decision: "approve",
    scope: "platform",
    confirmNoConfidentialData: true,
    body: "合成",
  });
  await choose("继承范围", "指定报告");
  await click("拒绝此候选");
  v.unmount();
  stubs[sp + "/learnings"] = [{ ...learning, status: "approved" }];
  v = view(<Learnings space={space} />);
  await screen.findByRole("heading", { name: "分批核算" });
  await disclosure("管理已启用版本");
  await click("另起修订候选");
  await click("确认停用此版本");
  v.unmount();
  stubs[sp + "/reports"] = [{ ...report, state: "archived" }];
  view(<Learnings space={space} />);
  await screen.findByText(/来源报告.*已归档/);
  await disclosure("管理已启用版本");
  expect(screen.queryByText("另起修订候选")).toBeNull();
  expect(button("确认停用此版本")).toBeEnabled();
});
test("AI operations retain the selected immutable version id, use explicit choices and edits", async () => {
  const rows = [
    {
      id: "sw",
      kind: "write",
      sectionId: "s",
      requestedBy: 1,
      status: "pending",
      baseSectionVersion: 2,
      output: { text: "草案" },
      sources: [{ marker: "m", title: "采样单" }],
    },
    {
      id: "sr",
      kind: "review",
      revisionRef: "rev",
      requestedBy: 1,
      status: "pending",
      output: { comments: [{ body: "单位？", quote: "45" }] },
    },
  ];
  stubs[url + "/ai/suggestions"] = [{ ...rows[0], status: "running" }, rows[1]];
  stubs["/api/doc-report-suggestions/sw"] = rows[0];
  view(
    <Suggestions
      {...{
        data,
        space,
        section: sections[0],
        active: true,
        flush: async () => {},
        withSavedDraft: (op) => op(),
        refresh: async () => {},
      }}
    />,
  );
  await screen.findByText("写作建议 · 待确认");
  stubs[url + "/ai/suggestions"] = rows;
  await choose("报告模型", "试用模型");
  await choose("写作方式", "扩写");
  await fill("给 AI 的要求", "复核");
  fireEvent.click(screen.getByLabelText("引用已绑定知识库"));
  fireEvent.click(screen.getByLabelText("引用资料 采样单.txt"));
  await click("生成写作建议");
  expect(writes.at(-1).body).toMatchObject({
    model: "m",
    sectionId: "s",
    useKnowledge: true,
    materialIds: ["mat"],
    mode: "expand",
  });
  await click("生成校审建议");
  expect(writes.at(-1).body.revisionRef).toBe("rev");
  await fill("待采纳正文", "用词修订");
  await choose("写入方式", "追加到本章末尾");
  await click("确认写入正文");
  expect(writes.at(-1).body.finalText).toBe("用词修订");
  expect(button("确认创建所选评论")).toBeDisabled();
  fireEvent.click(screen.getByLabelText("选择校审意见 1"));
  await fill("校审建议正文", "按份");
  await click("确认创建所选评论");
  expect(writes.at(-1).body.commentEdits).toEqual({ 0: "按份" });
  await act(async () =>
    fireEvent.click(screen.getAllByRole("button", { name: "放弃建议" })[0]),
  );
  expect(writes.at(-1).body.decision).toBe("dismiss");
});
test("release viewer uses rendered content, local source focus, diff and historical release identity", async () => {
  view(<VersionPage route={{ id: "r", ref: "v1" }} />);
  await screen.findByRole("heading", { name: "第一章" });
  expect(screen.getByRole("link", { name: "下载可编辑 Word" })).toHaveAttribute(
    "href",
    url + "/revisions/v1/export?format=docx",
  );
  fireEvent.click(button("[1]"));
  expect(screen.getByText("签收单", { selector: "li" })).toHaveFocus();
  expect(screen.getByRole("region", { name: "第一章表格" })).toHaveAttribute(
    "tabindex",
    "0",
  );
  await disclosure("版本与对比");
  await screen.findByRole("button", { name: "对比版本" });
  await click("对比版本");
  expect(screen.getByRole("list", { name: "v1 对比行" })).toHaveTextContent(
    "删除行：46",
  );
  await disclosure("正式版复盘");
  await screen.findByText(/候选生成完成/);
  await click("为 v1 生成复盘候选");
  expect(writes.at(-1).key).toBe(url + "/releases/v1/rsi");
  await disclosure("经验与技能");
  await screen.findByRole("heading", { name: "分批核算" });
  await click("以此版本开启下一版草稿");
  expect(writes.at(-1).body.seedReleaseId).toBe("rel");
});
test("release acknowledgement binds count, revision and selected bump", async () => {
  const props = {
    data,
    space,
    open: 1,
    commentVersion: "A",
    apply: vi.fn(),
    withSavedDraft: (fn) => fn(),
    reloadCount: vi.fn(),
  };
  view(<Review {...props} />);
  await disclosure("正式定稿");
  expect(button("确认定稿")).toBeDisabled();
  await choose("发版方式", "小版本 v1.1");
  fireEvent.click(screen.getByLabelText("确认按当前稿定稿"));
  await click("确认定稿");
  expect(writes.at(-1).body).toMatchObject({
    bump: "minor",
    expectedOpenComments: 1,
    expectedRevisionId: "rev",
  });
  await fill("校审意见", "核对断面");
  await click("退回编写");
  await click("完成校审");
  await click("开启下一版草稿");
  await disclosure("归档管理");
  await click("归档报告");
});
test("mount and unmount canonical deep links", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  let instance;
  await act(async () => {
    instance = mountReports(host, {
      ...shell,
      route: () => "#/reports/r/r/v/v1",
    });
  });
  await screen.findByText("正式版本 v1");
  await act(async () => instance.applyRoute("#/reports/r/r/s/s"));
  await screen.findByRole("heading", { name: report.title });
  expect(await instance.confirmLeave()).toBe(true);
  await act(async () => instance.applyRoute("#/reports/p/p"));
  await screen.findByRole("heading", { name: space.name });
  await act(async () => instance.applyRoute("#/reports"));
  await screen.findByRole("heading", { name: "我的项目" });
  await act(async () => instance.applyRoute("#/reports/unknown"));
  expect(screen.getByRole("alert")).toHaveTextContent("找不到此页面");
  await screen.findByRole("heading", { name: "我的项目" });
  await act(() => instance.dispose());
  host.remove();
});
