import { test, expect } from "@playwright/test";
import { createHash } from "node:crypto";

const project = "synthetic-transport-smoke";

test("a writer starts a transport brief on plain HTTP and another person signs the frozen text", async ({
  browser,
  request,
}) => {
  test.skip(
    process.env.DOC_REPORT_PIPELINE_BROWSER !== project,
    "requires the isolated Go relay fixture",
  );
  const origin = new URL(process.env.AGENTFLOW_E2E_BASE);
  expect(origin.hostname).toBe("127.0.0.1");
  const api = origin.origin + "/api/test-ai-relay/requests";
  const headers = {
    Authorization: "Relay " + process.env.AGENTFLOW_TEST_AI_RELAY_TOKEN,
  };
  origin.hostname = "loopforge-doc-report.test";
  const writer = await browser.newPage({ locale: "zh-CN" });
  const signer = await browser.newPage({ locale: "zh-CN" });
  async function open(page, name) {
    await page.goto(origin.origin + "/login.html");
    await page.locator("[name=login]").fill("pipe-" + name);
    await page.locator("[name=password]").fill("Synthetic-Only-Report");
    await Promise.all([
      page.waitForURL(origin.origin + "/"),
      page.locator("#loginSubmit").click(),
    ]);
  }
  try {
    await open(writer, "author");
    await writer.goto(origin.origin + "/#/reports");
    expect(await writer.evaluate(() => isSecureContext)).toBe(false);
    await writer.getByRole("link", { name: "合成专项" }).click();
    await writer.getByLabel("报告标题").fill("合成运输简报");
    await writer
      .getByLabel("要 AI 写成什么样？")
      .fill("依入库记录核对箱数和来源。");
    await writer.getByLabel("运输记录.txt", { exact: true }).check();
    await writer.getByLabel("签发人").selectOption({ label: "pipe-signer" });
    await writer.getByRole("button", { name: "交给 AI 开始" }).click();
    await expect(writer).toHaveURL(/#\/reports\/r\/doc_/);
    const url = writer.url();
    const sessions = new Set();
    for (const node of ["organize", "outline", "draft", "review"]) {
      let job;
      await expect
        .poll(
          async () => {
            const response = await request.get(api, {
              headers,
              params: { projectId: project },
            });
            expect(response.status()).toBe(200);
            [job] = await response.json();
            return job?.nodeId;
          },
          { timeout: 20000 },
        )
        .toBe(node);
      const envelope = await (
        await request.get(api + "/" + job.requestId, { headers })
      ).json();
      expect(sessions.has(envelope.sessionId)).toBe(false);
      sessions.add(envelope.sessionId);
      let baseDraft, marker;
      for (const input of envelope.inputs) {
        const result = await request.get(
          api + "/" + job.requestId + "/inputs",
          { headers, params: { path: input.path } },
        );
        expect(result.status()).toBe(200);
        const bytes = await result.body();
        expect(createHash("sha256").update(bytes).digest("hex")).toBe(
          input.sha256,
        );
        if (input.path.endsWith("/base/draft.json"))
          baseDraft = JSON.parse(bytes);
        if (input.path.includes("/materials/")) {
          expect(bytes.toString()).toContain("两箱");
          marker = input.path
            .split("/")
            .pop()
            .replace(/\.txt$/, "_1");
        }
      }
      expect(marker).toBeTruthy();
      const body = "运输记录显示两箱样品入库。[[cite:" + marker + "]]";
      const artifacts = {
        "report/source-index.json": {
          sources: [{ id: marker, title: "运输记录" }],
        },
        "report/gaps.json": { gaps: [] },
        "report/outline.json": {
          sections: [{ key: "s1", heading: "入库核对" }],
        },
        "report/draft.json": {
          schema: "loopforge.report.draft/v1",
          contextSnapshotId: envelope.contextSnapshotId,
          baseRevisionId: baseDraft.baseRevisionId,
          baseStructureVersion: baseDraft.baseStructureVersion,
          title: "合成运输简报",
          sections: baseDraft.sections.map((s, i) => ({
            key: "s" + (i + 1),
            sectionId: s.sectionId,
            heading: "入库核对",
            body,
            gaps: [],
          })),
          removedSectionIds: [],
        },
        "report/draft.md": "# 入库核对\n\n" + body,
        "report/review.json": { decision: "pass", findings: [] },
      };
      const files = envelope.contract.map(({ path }) => {
        expect(artifacts[path]).toBeDefined();
        return {
          path,
          content:
            typeof artifacts[path] === "string"
              ? artifacts[path]
              : JSON.stringify(artifacts[path]),
        };
      });
      const accepted = await request.post(
        api + "/" + job.requestId + "/response",
        {
          headers,
          data: {
            idempotencyKey: envelope.idempotencyKey,
            files,
            gate: { decision: "pass", reason: "运输自测已核对本轮原件" },
          },
        },
      );
      expect(accepted.status()).toBe(200);
    }
    await open(signer, "signer");
    await signer.goto(url);
    await expect(
      signer.getByRole("button", { name: "签发 v1", exact: true }),
    ).toBeVisible({ timeout: 15000 });
    await expect(signer.locator(".dr-reader")).toContainText("两箱样品入库");
    await expect(
      writer.getByRole("button", { name: "签发 v1", exact: true }),
    ).toHaveCount(0);
    await signer.getByRole("button", { name: "签发 v1", exact: true }).click();
    await expect(signer.getByText(/rev-1 冻结为正式版本 v1/)).toBeVisible();
    await signer.getByRole("button", { name: "签发", exact: true }).click();
    await signer.getByRole("link", { name: "打开正式版" }).click();
    await expect(
      signer.getByText("正式版本 v1", { exact: true }),
    ).toBeVisible();
    const [file] = await Promise.all([
      signer.waitForEvent("download"),
      signer.getByRole("link", { name: "下载 Markdown" }).click(),
    ]);
    const stream = await file.createReadStream();
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    expect(Buffer.concat(chunks).toString()).toContain("两箱样品入库");
  } finally {
    await Promise.all([writer.context().close(), signer.context().close()]);
  }
});
