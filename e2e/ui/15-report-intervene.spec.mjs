import { expect, test } from "@playwright/test";

for (const width of [1280, 390]) {
  test(
    "a writer edits at the outline gate on plain HTTP at " + width,
    async ({ browser }) => {
      const id = process.env["DOC_REPORT_INTERVENE_" + width];
      test.skip(!id, "requires the isolated report fixture");
      const origin = new URL(process.env.AGENTFLOW_E2E_BASE);
      expect(origin.protocol).toBe("http:");
      expect(origin.hostname).toBe("127.0.0.1");
      origin.hostname = "loopforge-doc-report.test";
      const page = await browser.newPage({
        viewport: { width, height: 850 },
        locale: "zh-CN",
      });
      const reportURL = origin.origin + "/#/reports/r/" + id;
      try {
        await page.goto(origin.origin + "/login.html");
        await page.locator("[name=login]").fill("pipe-author");
        await page.locator("[name=password]").fill("Synthetic-Only-Report");
        await Promise.all([
          page.waitForURL(origin.origin + "/"),
          page.locator("#loginSubmit").click(),
        ]);
        await page.goto(origin.origin + "/#/reports");
        expect(await page.evaluate(() => isSecureContext)).toBe(false);
        const link = page.getByRole("link", { name: "介入验收 " + width });
        await expect(link).toHaveAttribute("href", "#/reports/r/" + id);
        await link.click();
        await expect(page).toHaveURL(reportURL);
        await page.getByRole("button", { name: "介入编辑" }).first().click();
        const updated = "现场合成核对 " + width;
        await page.getByLabel("章节正文").fill(updated);
        const saved = page.waitForResponse(
          (r) =>
            r.request().method() === "PUT" && r.url().includes("/sections/"),
        );
        await page.getByRole("button", { name: "完成编辑" }).click();
        expect((await saved).status()).toBe(200);
        await expect(page.locator(".dr-reader")).toContainText(updated);
        await page.getByRole("button", { name: "通过提纲" }).click();
        await expect(
          page.getByRole("button", { name: "通过提纲" }),
        ).toHaveCount(0);
        await expect(
          page.getByRole("button", { name: "介入编辑" }),
        ).toHaveCount(0);
        await expect(page.locator(".dr-reader")).toContainText("正文暂时只读");
        // Reload from the server to check durable progress and the saved text.
        await page.reload();
        if (width === 390)
          await page.getByRole("tab", { name: "整稿" }).click();
        await expect(page.locator(".dr-reader")).toContainText(updated);
        await expect(
          page.getByRole("button", { name: "介入编辑" }),
        ).toHaveCount(0);
        await page.goto(origin.origin + "/#/reports");
        await expect(
          page.getByRole("heading", { name: "待我处理" }),
        ).toBeVisible();
        await expect(link).toHaveCount(0);
      } finally {
        await page.context().close();
      }
    },
  );
}
