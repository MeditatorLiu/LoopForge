import { test, expect } from "@playwright/test";
import { reportTeam } from "../lib/doc-reports.mjs";
import { api, browserSession } from "../lib/api.mjs";
import { cfg } from "../lib/env.mjs";
let sharedTeam;
test.beforeAll(async () => {
  sharedTeam = await preparedReport();
});
test("report space uses the workbench shell at both widths", async ({
  page,
}, info) => {
  const { owner, project } = await reportTeam();
  const [name, value] = owner.cookie.split(";")[0].split("=");
  await page.context().addCookies([{ name, value, url: cfg.base }]);
  await page.goto(cfg.base + "/#/reports");
  await expect(
    page.getByRole("heading", { name: "业务报告", exact: true }),
  ).toBeVisible();
  const host = page.locator("#reportsHost");
  await expect(host.getByRole("link", { name: project.name })).toBeVisible();
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(page.locator("body")).toHaveClass(/no-sidebar/);
    await expect(page.locator("body")).toHaveClass(/view-has-heading/);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    const metrics = await page.locator(".app-shell").evaluate((el) => ({
      columns: getComputedStyle(el).gridTemplateColumns,
      main: el.querySelector("main").getBoundingClientRect().toJSON(),
      rail: el.querySelector(".platform-rail").getBoundingClientRect().width,
    }));
    expect(metrics.rail).toBe(56);
    expect(metrics.columns.split(" ")).toHaveLength(2);
    if (width === 390) {
      expect(metrics.main.x).toBe(56);
      expect(metrics.main.width).toBe(334);
    }
    await expect(page.locator(".topbar .page-context")).toBeHidden();
    await expect(
      page.locator('link[href^="/chatbot/assets/"][href$=".css"]').first(),
    ).toBeAttached();
    await page.screenshot({
      path: info.outputPath("report-space-" + width + ".png"),
    });
  }
  await host.getByRole("link", { name: project.name }).click();
  await expect(host.getByRole("heading", { name: project.name })).toBeVisible();
});

import { randomUUID } from "node:crypto";
import { preparedReport, login, checkHTTP } from "../lib/report-workspace.mjs";
test("canonical routes open stored data; retired URLs and fragments cannot enter reports", async ({
  page,
  browser,
}, info) => {
  const f = sharedTeam,
    { owner, writer, reviewer, data, req, path, project } = f;
  const section = data.sections[0];
  await req(writer, "PUT", path + "/sections/" + section.sectionId, {
    baseVersion: 1,
    heading: "观测记录",
    body: "已签收 45 份。",
  });
  let latest = data;
  for (const [actor, op] of [
    [writer, "submit"],
    [reviewer, "claim"],
    [reviewer, "complete_review"],
    [writer, "release"],
  ]) {
    latest = await req(actor, "POST", path + "/actions/" + op, {
      expectedStateVersion: latest.report.stateVersion,
      idempotencyKey: randomUUID(),
      summary: "已核对签收单",
      bump: "major",
      expectedRevisionId: latest.report.latestRevisionId,
      expectedOpenComments: 0,
      acknowledgeOpenComments: true,
    });
  }
  const before = await req(owner, "GET", path + "/revisions/v1");
  const origin = await login(page, owner, true),
    requests = [],
    errors = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname.match(/^\/api\/doc-report/))
      requests.push(r.url());
  });
  const host = page.locator("#reportsHost");
  const asset = "/app/doc-reports/doc-reports.js"; // retired-url-assertion
  const retired = "/app/doc-reports.html"; // retired-url-assertion
  for (const file of [retired, asset]) {
    const response = await page.goto(origin + file + "#/r/" + data.report.id);
    expect(response.status()).toBe(404);
    await expect(host).toHaveCount(0);
  }
  for (const hash of ["#/r/" + data.report.id, "#/p/" + project.id]) {
    await page.goto(origin + "/" + hash);
    await expect(page.locator("#collaborationView")).toHaveClass(/active/);
    await expect(page.locator("#reportsView")).not.toHaveClass(/active/);
  }
  expect(requests).toEqual([]);
  await checkHTTP(page);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      /content security policy/i.test(message.text())
    )
      errors.push(message.text());
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("#railDocReportsEntry").click();
  await expect(host.getByRole("link", { name: project.name })).toBeVisible();
  const geometry = await page
    .locator("#reportsView")
    .evaluate((el) => [
      el.getBoundingClientRect().left,
      document.documentElement.scrollWidth,
    ]);
  expect(geometry[1]).toBe(390);
  await host.getByRole("link", { name: project.name }).click();
  await host.getByRole("button", { name: "手动创建报告", exact: true }).click();
  const selector = host.getByRole("button", { name: /^报告模板：/ });
  await expect(selector).toHaveCSS("transition-duration", "0s");
  await selector.click();
  const popup = page.getByRole("listbox", { name: "报告模板" });
  await expect(selector).toHaveCSS("border-radius", "8px");
  await expect(popup).toHaveCSS("border-radius", "8px");
  await expect(popup).toHaveAttribute("data-i18n-skip", "");
  await popup.press("Escape");
  const accent = await page
    .locator("#reportsView")
    .evaluate((el) =>
      getComputedStyle(el).getPropertyValue("--hui-accent").trim(),
    );
  const primary = host.getByRole("button", { name: "创建草稿" });
  expect(
    await primary.evaluate((el, color) => {
      const sample = document.createElement("span");
      sample.style.color = color;
      el.append(sample);
      const same =
        getComputedStyle(el).backgroundColor === getComputedStyle(sample).color;
      sample.remove();
      return same;
    }, accent),
  ).toBe(true);
  await host.getByRole("link", { name: data.report.title }).click();
  await host.getByRole("link", { name: "查看正式版 v1" }).click();
  await expect(host.getByText("正式版本 v1", { exact: true })).toBeVisible();
  await expect(host.getByText("已签收 45 份。")).toBeVisible();
  await page.screenshot({ path: info.outputPath("stored-release-phone.png") });
  expect(await req(owner, "GET", path + "/revisions/v1")).toEqual(before);
  await page.evaluate(() => {
    localStorage.setItem("loopforge.lang", "en");
    localStorage.setItem("agentflow.theme.v3", "system");
  });
  await page.reload();
  await expect(host.getByText("Release v1", { exact: true })).toBeVisible();
  await expect(
    host.getByText(data.report.title, { exact: true }),
  ).toBeVisible();
  await expect(page.locator("#reportsView h1")).toHaveText("Reports");
  await expect(page.locator("#pageTitle")).toHaveText("Reports");
  await expect(page.locator("#railDocReportsEntry")).toHaveAccessibleName(
    "Reports",
  );
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(
    await page.evaluate(() => localStorage.getItem("agentflow.theme.v3")),
  ).toBe("system");
  await page.screenshot({ path: info.outputPath("stored-release-dark.png") });
  expect(errors).toEqual([]);
  const guest = await browser.newPage();
  await guest.goto(origin + f.href);
  await expect(guest).toHaveURL(/\/login.html$/);
  const actorName = "pilot-" + randomUUID().slice(0, 8),
    password = randomUUID();
  const account = await api(
    "POST",
    "/api/platform/accounts",
    { loginName: actorName, password },
    { cookie: await browserSession(), headers: f.headers },
  );
  await req(owner, "PUT", "/api/projects", {
    ...project,
    members: [...project.members, { role: "member", userId: account.userId }],
  });
  await guest.locator("#loginForm [name=login]").fill(actorName);
  await guest.locator("#loginForm [name=password]").fill(password);
  await guest.locator("#loginSubmit").click();
  await expect(guest.locator("#collaborationView")).toHaveClass(/active/);
  await guest.goto(origin + f.href);
  await expect(guest.locator("#reportsHost h2").first()).toHaveText(
    data.report.title,
  );
  await guest.locator("#userBadge").click();
  await guest.locator("#uppLogoutBtn").click();
  await expect(guest).toHaveURL(/\/login.html$/);
  await guest.close();
});

test("keyboard navigation keeps the editor selection and the shell preserves user material names", async ({
  page,
}) => {
  const draft = await sharedTeam.req(
    sharedTeam.owner,
    "POST",
    sharedTeam.space + "/reports",
    {
      title: "键盘编校记录",
      template: "standard",
      writers: [sharedTeam.writer.id],
      reviewers: [sharedTeam.reviewer.id],
    },
  );
  const f = {
    ...sharedTeam,
    data: draft,
    path: "/api/doc-reports/" + draft.report.id,
  };
  const origin = await login(page, f.writer, true);
  await page.goto(origin + "/#/reports/unknown");
  const host = page.locator("#reportsHost");
  await expect(host.getByRole("alert")).toHaveText("找不到此页面");
  // Start from the current keyboard focus and traverse the same controls a reader can reach.
  async function tabTo(target, backwards = false) {
    await target.waitFor({ state: "visible" });
    for (let i = 0; i < 100; i++) {
      if (await target.evaluate((node) => node === document.activeElement))
        return;
      await page.keyboard.press(backwards ? "Shift+Tab" : "Tab");
    }
    await expect(target).toBeFocused();
  }
  async function follow(target) {
    await tabTo(target);
    await page.keyboard.press("Enter");
  }
  await follow(host.getByRole("link", { name: f.project.name, exact: true }));
  await follow(
    host.getByRole("link", { name: f.data.report.title, exact: true }),
  );
  await follow(host.getByRole("link", { name: "分析", exact: true }));
  const text = host.getByLabel("章节正文", { exact: true });
  await tabTo(text);
  await page.keyboard.insertText("首批签收45份。");
  await page.keyboard.press("ArrowLeft");
  const cursor = await text.evaluate((node) => node.selectionStart);
  const experience = host.getByRole("tab", { name: "经验", exact: true });
  const materials = host.getByRole("tab", { name: "资料", exact: true });
  await tabTo(materials);
  await page.keyboard.press("End");
  await expect(experience).toBeFocused();
  await tabTo(text, true);
  expect(await text.evaluate((node) => node.selectionStart)).toBe(cursor);
  await page.keyboard.insertText("（合成）");
  await page.keyboard.press("Control+s");
  await expect
    .poll(async () => (await f.req(f.writer, "GET", f.path)).sections[1].body)
    .toBe("首批签收45份（合成）。");
  await tabTo(experience);
  await page.keyboard.press("Home");
  await expect(materials).toBeFocused();
  await host.getByLabel("选择资料文件").setInputFiles({
    name: "需求",
    mimeType: "text/plain",
    buffer: Buffer.from("合成资料"),
  });
  await host.getByRole("button", { name: "上传共享资料" }).click();
  await expect(
    host.getByRole("link", { name: "需求", exact: true }),
  ).toBeVisible();
  await page.evaluate(() => localStorage.setItem("loopforge.lang", "en"));
  await page.reload();
  await expect(
    host.getByRole("heading", { name: "Materials", exact: true }),
  ).toBeVisible();
  await expect(
    host.getByRole("link", { name: "需求", exact: true }),
  ).toBeVisible();
});
