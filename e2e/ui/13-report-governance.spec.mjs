import { test, expect } from "@playwright/test";
import { preparedReport, login } from "../lib/report-workspace.mjs";
import { choose } from "../lib/harness-select.mjs";
test("project roles, report assignments, scoped attachments and lifecycle controls", async ({
  page,
  browser,
}) => {
  const f = await preparedReport(),
    origin = await login(page, f.owner),
    host = page.locator("#reportsHost");
  await page.goto(origin + f.href);
  await host.getByText("修改报告标题", { exact: true }).click();
  await host.getByLabel("报告标题").fill("监测交接复核（合成）");
  await host.getByRole("button", { name: "保存标题" }).click();
  await expect(
    host.getByRole("heading", { name: "监测交接复核（合成）" }),
  ).toBeVisible();
  await host.getByText("报告成员分工", { exact: true }).click();
  await host.getByRole("button", { name: "保存报告成员" }).click();
  await host.getByLabel("选择资料文件").setInputFiles({
    name: "监测交接.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("签收45份"),
  });
  await host.getByRole("button", { name: "上传共享资料" }).click();
  const file = host.getByRole("link", { name: "监测交接.txt" });
  await expect(file).toBeVisible();
  const viewer = await browser.newPage();
  await login(viewer, f.reviewer);
  await viewer.goto(origin + f.href);
  await expect(
    viewer.getByRole("link", { name: "监测交接.txt" }),
  ).toBeVisible();
  await expect(viewer.getByText("移除资料", { exact: true })).toHaveCount(0);
  await host.getByText("移除资料", { exact: true }).click();
  await expect(
    host.getByRole("button", { name: "永久清除文件内容" }),
  ).toBeVisible();
  const pending = page.waitForEvent("download");
  await host.getByRole("link", { name: "下载提取文本" }).click();
  expect((await pending).suggestedFilename()).toContain("监测交接");
  await host.getByRole("button", { name: "确认移除" }).click();
  await page.locator("#confirmOkBtn").click();
  await expect(file).toHaveCount(0);
  const author = await browser.newPage();
  await login(author, f.writer);
  await author.goto(origin + f.href);
  const w = author.locator("#reportsHost"),
    links = w.locator("nav a");
  const n = await f.req(f.writer, "GET", f.path);
  await w.getByRole("button", { name: "添加章节" }).click();
  await expect(links).toHaveCount(n.sections.length + 1);
  await links.nth(1).click();
  await w.getByText("章节操作", { exact: true }).click();
  const movedHref = await links.nth(1).getAttribute("href");
  await w.getByRole("button", { name: "上移" }).click();
  await expect(links.first()).toHaveAttribute("href", movedHref);
  if (!(await w.getByRole("button", { name: "下移" }).isVisible()))
    await w.getByText("章节操作", { exact: true }).click();
  await w.getByRole("button", { name: "下移" }).click();
  await expect(links.nth(1)).toHaveAttribute("href", movedHref);
  if (!(await w.getByRole("button", { name: "删除本章" }).isVisible()))
    await w.getByText("章节操作", { exact: true }).click();
  await w.getByRole("button", { name: "删除本章" }).click();
  await author.locator("#confirmOkBtn").click();
  await expect(links).toHaveCount(n.sections.length);
  await w.getByLabel("章节正文").fill("已签收45份。");
  await w.getByRole("button", { name: "送审", exact: true }).click();
  await w.getByRole("button", { name: "撤回送审" }).click();
  await w.getByRole("button", { name: "送审", exact: true }).click();
  await viewer.reload();
  await viewer.getByRole("button", { name: "认领校审" }).click();
  await viewer.getByRole("button", { name: "交接校审" }).click();
  await viewer.getByRole("button", { name: "认领校审" }).click();
  await viewer.getByRole("button", { name: "完成校审" }).click();
  await author.reload();
  await w.getByText("正式定稿", { exact: true }).click();
  await w.getByLabel("确认按当前稿定稿", { exact: true }).check();
  await w.getByRole("button", { name: "确认定稿" }).click();
  await choose(author, "正式版来源", "监测交接复核（合成） · v1");
  await w.getByRole("link", { name: "查看正式版 v1" }).click();
  await w.getByText("以此版本衍生新报告", { exact: true }).click();
  await w.getByLabel("报告标题").fill("监测续篇");
  const frozen = await f.req(f.writer, "GET", f.path + "/revisions/v1");
  const creation = author.waitForRequest(
    (r) => r.method() === "POST" && r.url().endsWith("/reports"),
  );
  await w.getByRole("button", { name: "创建草稿" }).click();
  expect((await creation).postDataJSON().seedReleaseId).toBe(
    (await f.req(f.writer, "GET", f.path)).latestRelease.id,
  );
  await expect(w.getByRole("heading", { name: "监测续篇" })).toBeVisible();
  const derivedHref = author.url();
  await w.getByRole("button", { name: "送审", exact: true }).click();
  await viewer.goto(derivedHref);
  await viewer.getByRole("button", { name: "认领校审" }).click();
  await viewer.getByRole("button", { name: "完成校审" }).click();
  await author.reload();
  await w.getByText("正式定稿", { exact: true }).click();
  await w.getByLabel("确认按当前稿定稿", { exact: true }).check();
  await w.getByRole("button", { name: "确认定稿" }).click();
  await choose(author, "正式版来源", "监测交接复核（合成） · v1");
  const start = author.waitForRequest(
    (r) => r.method() === "POST" && r.url().endsWith("/actions/start_draft"),
  );
  await w.getByRole("button", { name: "开启下一版草稿" }).click();
  expect((await start).postDataJSON().seedReleaseId).toBe(
    (await f.req(f.writer, "GET", f.path)).latestRelease.id,
  );
  await expect(
    w.getByRole("button", { name: "送审", exact: true }),
  ).toBeVisible();
  expect(await f.req(f.writer, "GET", f.path + "/revisions/v1")).toEqual(
    frozen,
  );
  await w.getByRole("tab", { name: "评论", exact: true }).click();
  await w.getByLabel("评论正文").fill("请核对本批次");
  await w.getByRole("button", { name: "添加章节评论" }).click();
  const comment = w.getByText("请核对本批次", { exact: true }).locator("..");
  await comment.getByText("回复评论", { exact: true }).click();
  await comment.getByLabel("回复正文").fill("已核对签收记录");
  await comment.getByRole("button", { name: "提交回复" }).click();
  await expect(
    w.getByText("回复 · 请核对本批次", { exact: true }),
  ).toBeVisible();
  await comment.getByRole("button", { name: "标为已解决" }).click();
  await comment.getByRole("button", { name: "重新打开" }).click();
  await expect(
    comment.getByRole("button", { name: "标为已解决" }),
  ).toBeVisible();
  await page.goto(derivedHref);
  await host.getByText("归档管理", { exact: true }).click();
  await host.getByRole("button", { name: "归档报告" }).click();
  await expect(host.getByText("已归档", { exact: true })).toBeVisible();
  if (!(await host.getByRole("button", { name: "恢复报告" }).isVisible()))
    await host.getByText("归档管理", { exact: true }).click();
  await host.getByRole("button", { name: "恢复报告" }).click();
  await expect(host.getByText("已归档", { exact: true })).toHaveCount(0);
  await Promise.all([viewer.close(), author.close()]);
});

test("report-specific knowledge uses the selected connector and report id", async ({
  page,
}) => {
  const f = await preparedReport(),
    origin = await login(page, f.writer);
  await f.req(f.writer, "POST", "/api/knowledge/connectors", {
    name: "编校资料（合成）",
    type: "mcp",
    endpoint: process.env.DOC_REPORT_FIXTURE_KB_ENDPOINT,
  });
  await page.goto(origin + f.href);
  const host = page.locator("#reportsHost");
  await host.getByRole("tab", { name: "知识", exact: true }).click();
  await choose(page, "知识来源范围", "指定来源");
  await host.getByLabel("演练编校资料", { exact: true }).check();
  const posted = page.waitForRequest(
    (r) => r.method() === "POST" && r.url().endsWith("/knowledge"),
  );
  await host.getByRole("button", { name: "保存知识绑定" }).click();
  expect((await posted).postDataJSON()).toMatchObject({
    reportId: f.data.report.id,
    mode: "allowlist",
    sharing: "personal",
  });
  await expect(
    host.getByText("个人绑定 · 已启用", { exact: true }),
  ).toBeVisible();
  const row = (
    await f.req(
      f.writer,
      "GET",
      f.space + "/knowledge?reportId=" + f.data.report.id,
    )
  )[0];
  expect(row.reportId).toBe(f.data.report.id);
  await host.getByRole("button", { name: "撤销绑定" }).click();
  await page.locator("#confirmOkBtn").click();
  await expect(
    host.getByText("个人绑定 · 已撤销", { exact: true }),
  ).toBeVisible();
  const admin = await page.context().browser().newPage();
  await login(admin, f.owner);
  const members = f.project.members.filter((m) => m.userId !== f.reviewer.id);
  await f.req(f.owner, "PUT", "/api/projects", { ...f.project, members });
  await admin.goto(origin + "/#/reports/p/" + f.project.id + "/settings");
  const settings = admin.locator("#reportsHost");
  await settings
    .getByRole("button", {
      name: "清除失效分工 #" + f.reviewer.id,
      exact: true,
    })
    .click();
  await expect(
    settings.getByRole("button", { name: /清除失效分工/ }),
  ).toHaveCount(0);
  await settings
    .getByRole("button", { name: "停用报告空间", exact: true })
    .click();
  await admin.locator("#confirmOkBtn").click();
  await expect(
    settings.getByRole("button", { name: "开启报告空间" }),
  ).toBeVisible();
  await page.goto(origin + "/#/reports/p/" + f.project.id);
  await expect(host.getByText(/报告空间尚未开启/)).toBeVisible();
  await admin.close();
});
