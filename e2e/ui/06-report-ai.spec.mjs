import { test, expect } from '@playwright/test';
import { reportTeam } from '../lib/doc-reports.mjs';
import { api } from '../lib/api.mjs';
import { cfg } from '../lib/env.mjs';

test('writer edits a controlled suggestion and reviewer chooses which comments to post', async ({
  browser,
}, info) => {
  test.skip(
    process.env.DOC_REPORT_SYNTHETIC_AI !== '1' ||
      !['localhost', '127.0.0.1', '[::1]'].includes(new URL(cfg.base).hostname),
    'requires the local report test server with its synthetic provider',
  );
  const { owner, writer, reviewer, project, headers } = await reportTeam();
  const space = '/api/doc-report-spaces/' + project.id;
  const req = (u, method, path, body) => api(method, path, body, { cookie: u.cookie, headers });
  await req(owner, 'PUT', space, { enabled: true, rowVersion: 0, settings: { allowSharedKnowledge: true } });
  for (const [u, role] of [
    [writer, 'writer'],
    [reviewer, 'reviewer'],
  ])
    await req(owner, 'PUT', space + '/roles/' + u.id, { roles: [role] });
  const d = await req(owner, 'POST', space + '/reports', {
    title: '受控模型写作',
    template: 'blank',
    writers: [writer.id],
    reviewers: [reviewer.id],
  });
  async function open(u) {
    const c = await browser.newContext();
    const [name, value] = u.cookie.split(';')[0].split('=');
    await c.addCookies([{ name, value, url: cfg.base }]);
    const p = await c.newPage();
    await p.goto(cfg.base + '/app/doc-reports.html#/r/' + d.report.id);
    return p;
  }
  await req(reviewer, 'POST', '/api/knowledge/connectors', {
    name: '合成资料库',
    type: 'mcp',
    endpoint: process.env.DOC_REPORT_FIXTURE_KB_ENDPOINT,
  });
  const page = await open(writer),
    reader = await open(reviewer),
    admin = await open(owner);
  try {
    await reader.getByText('知识库绑定', { exact: true }).click();
    await reader.getByLabel('知识共享范围').selectOption('project');
    await reader.getByLabel('研发规范', { exact: true }).check();
    await reader.getByRole('button', { name: '保存知识绑定' }).click();
    await expect(reader.getByText('项目共享 · 待批准')).toBeVisible();
    await admin.getByText('知识库绑定', { exact: true }).click();
    await admin.getByRole('button', { name: '批准共享' }).click();
    await expect(admin.getByText('项目共享 · 已启用')).toBeVisible();
    await page.getByLabel('章节正文').fill('基础段落。');
    await page.getByText('AI 写作与校审', { exact: true }).click();
    await page.getByLabel('引用已绑定知识库').check();
    await page.getByLabel('给 AI 的要求').fill('根据现有段落扩写');
    await page.getByRole('button', { name: '生成写作建议' }).click();
    await expect(page.getByLabel('待采纳正文')).toHaveValue(/合成写作建议 \[\[cite:/);
    await expect(page.getByLabel('章节正文')).toHaveValue('基础段落。');
    const verified = (await page.getByLabel('待采纳正文').inputValue()).replace(
      '合成写作建议',
      '编写人核对后采用的段落。',
    );
    await page.getByLabel('待采纳正文').fill(verified);
    await page.screenshot({ path: info.outputPath('writer-confirmation.png') });
    await page.getByRole('button', { name: '确认写入正文' }).click();
    await expect(page.getByLabel('章节正文')).toHaveValue(verified);
    await page.getByText('AI 写作与校审', { exact: true }).click();
    await page.getByRole('button', { name: '生成写作建议' }).click();
    await page.getByLabel('放弃原因').fill('保留人工稿');
    await page.getByRole('button', { name: '放弃建议' }).click();
    await expect(page.getByRole('button', { name: '放弃建议' })).toHaveCount(0);
    await page.getByRole('button', { name: '送审', exact: true }).click();
    await expect(page.getByText(/送审版本 rev-1/)).toBeVisible();
    await reader.reload();
    await reader.getByText('AI 写作与校审', { exact: true }).click();
    await reader.getByRole('button', { name: '生成校审建议' }).click();
    await expect(reader.getByLabel('校审建议正文')).toHaveValue('合成校审意见');
    await reader.getByLabel('校审建议正文').fill('请补充来源说明。');
    await reader.getByRole('button', { name: '确认创建所选评论' }).click();
    await expect(reader.getByRole('button', { name: '确认创建所选评论' })).toHaveCount(0);
    await reader.getByText('评论', { exact: true }).click();
    await expect(reader.getByText('请补充来源说明。', { exact: true })).toBeVisible();
  } finally {
    await Promise.all([page, reader, admin].map((p) => p.context().close()));
  }
});
