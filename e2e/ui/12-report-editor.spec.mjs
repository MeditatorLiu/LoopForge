import { test, expect } from "@playwright/test";
import { preparedReport, login, checkHTTP } from "../lib/report-workspace.mjs";

let team;
test.beforeAll(async () => {
  team = await preparedReport();
});
for (const scenario of [
  "saved",
  "flush",
  "timeout",
  "recovery",
  "back",
  "ime",
  "retry",
]) {
  test("section editing on ordinary HTTP · " + scenario, async ({ page }) => {
    const data = await team.req(team.owner, "POST", team.space + "/reports", {
      title: "保存校核 " + scenario,
      template: "blank",
      writers: [team.writer.id],
      reviewers: [team.reviewer.id],
    });
    const f = {
      ...team,
      data,
      path: "/api/doc-reports/" + data.report.id,
      href: "/#/reports/r/" + data.report.id,
    };
    const origin = await login(page, f.writer, true);
    await page.goto(origin + "/#/reports");
    await expect(page.getByRole("heading", { name: "报告空间" })).toBeVisible();
    await page.goto(origin + f.href);
    const body = page.getByRole("textbox", { name: "章节正文", exact: true });
    await expect(body).toBeEditable();
    await checkHTTP(page);
    const rail = page.locator("#platformRail button[data-view=issues]"),
      reads = () => f.req(f.writer, "GET", f.path);
    const text = "首批 45 份 · " + scenario,
      requests = [];
    page.on("request", (r) => {
      if (r.method() === "PUT" && r.url().includes("/sections/"))
        requests.push(r.postDataJSON());
    });
    if (scenario === "ime") {
      await body.focus();
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Input.imeSetComposition", {
        text: "签收",
        selectionStart: 2,
        selectionEnd: 2,
      });
      await page.waitForTimeout(1900);
      expect(requests).toEqual([]);
      await cdp.send("Input.insertText", { text });
      await expect
        .poll(async () => (await reads()).sections[0].body)
        .toBe(text);
      await cdp.detach();
      return;
    }
    if (
      scenario === "timeout" ||
      scenario === "recovery" ||
      scenario === "back"
    ) {
      const gate = Promise.withResolvers();
      await page.route("**/sections/*", async (route) => {
        if (route.request().method() !== "PUT") return route.continue();
        if (scenario === "timeout") {
          await gate.promise;
          await route.continue();
        } else await route.abort("internetdisconnected");
      });
      await body.fill(text);
      if (scenario === "back") await page.evaluate(() => history.back());
      else await rail.click();
      await expect(page.locator("#confirmTitle")).toHaveText("未保存的修改", {
        timeout: 8000,
      });
      await page.getByRole("button", { name: "留在此页" }).click();
      await expect(body).toHaveValue(text);
      await expect(page).toHaveURL(origin + f.href);
      if (scenario === "timeout") {
        gate.resolve();
        await expect
          .poll(async () => (await reads()).sections[0].body)
          .toBe(text);
        return;
      }
      await rail.click();
      await page.getByRole("button", { name: "放弃并离开" }).click();
      await expect(page.locator("#issuesView")).toHaveClass(/active/);
      await page.goto(origin + f.href);
      await expect(page.getByText(/有一段未保存的文字/)).toBeVisible();
      await page.unroute("**/sections/*");
      await page.getByRole("button", { name: "恢复到编辑框" }).click();
      await expect(body).toHaveValue(text);
      await page.context().clearCookies();
      await login(page, f.owner, true);
      await page.reload();
      await expect(
        page.getByRole("heading", { name: f.data.report.title }),
      ).toBeVisible();
      await expect(page.getByText(/有一段未保存的文字/)).toHaveCount(0);
      return;
    }
    await body.fill(text);
    if (scenario === "saved")
      await expect
        .poll(async () => (await reads()).sections[0].body)
        .toBe(text);
    if (scenario === "retry") {
      const keys = [];
      page.on("request", (r) => {
        if (r.url().endsWith("/actions/submit"))
          keys.push(r.postDataJSON().idempotencyKey);
      });
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Fetch.enable", {
        patterns: [
          { urlPattern: "*/actions/submit", requestStage: "Response" },
        ],
      });
      cdp.once("Fetch.requestPaused", async (event) => {
        await cdp.send("Fetch.failRequest", {
          requestId: event.requestId,
          errorReason: "Failed",
        });
        await cdp.send("Fetch.disable");
      });
      const submit = page.getByRole("button", { name: "送审", exact: true });
      await submit.click();
      await expect(
        page.locator("#reportsHost [role=alert]").first(),
      ).toBeVisible();
      await submit.click();
      await expect(page.getByText(/送审版本 rev-1/)).toBeVisible();
      expect(keys).toHaveLength(2);
      expect(keys[0]).toBe(keys[1]);
      expect(
        (await f.req(f.writer, "GET", f.path + "/events")).filter(
          (e) => e.action === "submit",
        ),
      ).toHaveLength(1);
      return;
    }
    await rail.click();
    await expect(page.locator("#issuesView")).toHaveClass(/active/);
    expect((await reads()).sections[0].body).toBe(text);
    await expect(page.locator("#confirmOkBtn")).toBeHidden();
  });
}

test("a partial role save preserves the failed row for retry and uses only saved roles for authoring", async ({
  page,
}) => {
  const f = team,
    origin = await login(page, f.owner, true),
    host = page.locator("#reportsHost");
  await page.goto(origin + "/#/reports/p/" + f.project.id + "/settings");
  await host.getByLabel(f.writer.name + " 校审", { exact: true }).check();
  await host.getByLabel(f.reviewer.name + " 编写", { exact: true }).check();
  await page.route(
    "**/roles/" + f.reviewer.id,
    (r) => r.fulfill({ status: 500, json: { code: "space_conflict" } }),
    { times: 1 },
  );
  await host.getByRole("button", { name: "保存分工" }).click();
  await expect(
    host.locator(".dr-row").filter({ hasText: f.writer.name }),
  ).toContainText("已保存");
  await expect(
    host.locator(".dr-row").filter({ hasText: f.reviewer.name }),
  ).toContainText("空间设置已变化");
  await host.getByRole("tab", { name: "报告任务", exact: true }).click();
  await host.getByRole("button", { name: "手动创建报告", exact: true }).click();
  await expect(
    host.getByLabel("校审人 " + f.writer.name, { exact: true }),
  ).toBeVisible();
  await expect(
    host.getByLabel("编写人 " + f.reviewer.name, { exact: true }),
  ).toHaveCount(0);
});
