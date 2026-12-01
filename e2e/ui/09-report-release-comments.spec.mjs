import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { reportTeam } from '../lib/doc-reports.mjs';
import { api } from '../lib/api.mjs';
import { cfg } from '../lib/env.mjs';

test('release confirms the displayed comment count in the writer session', async ({ browser }) => {
  test.skip(!['localhost', '127.0.0.1', '[::1]'].includes(new URL(cfg.base).hostname), 'local fixture only');
  const { owner, writer, reviewer, project, headers } = await reportTeam();
  const space = '/api/doc-report-spaces/' + project.id;
  const req = (u, method, path, body) => api(method, path, body, { cookie: u.cookie, headers });
  await req(owner, 'PUT', space, { enabled: true, rowVersion: 0 });
  for (const [u, role] of [[writer, 'writer'], [reviewer, 'reviewer']])
    await req(owner, 'PUT', space + '/roles/' + u.id, { roles: [role] });
  async function stage(outcome, comments) {
    let d = await req(owner, 'POST', space + '/reports', {
      title: '交接复核（合成）', template: 'blank', writers: [writer.id], reviewers: [reviewer.id],
    });
    const path = '/api/doc-reports/' + d.report.id;
    await req(writer, 'PUT', path + '/sections/' + d.sections[0].sectionId, { body: '首批共四十五份。', baseVersion: 1 });
    async function act(u, op) {
      d = await req(u, 'POST', path + '/actions/' + op, {
        expectedStateVersion: d.report.stateVersion, idempotencyKey: randomUUID(), summary: '已核对首批数量。',
      });
    }
    await act(writer, 'submit');
    await act(reviewer, 'claim');
    for (const body of comments) await req(reviewer, 'POST', path + '/comments', { body });
    await act(reviewer, outcome);
    return { path, url: cfg.base + '/#/reports/r/' + d.report.id, revision: d.latestRevision.id };
  }
  async function session(u) {
    const context = await browser.newContext();
    const [name, value] = u.cookie.split(';')[0].split('=');
    await context.addCookies([{ name, value, url: cfg.base }]);
    return context.newPage();
  }
  const page = await session(writer), peer = await session(reviewer);
  const summary = page.locator('p').filter({ hasText: /^定稿来源 / });
  const confirm = page.getByRole('button', { name: '确认定稿' });
  const ack = page.getByLabel('确认按当前稿定稿', { exact: true });
  async function release() {
    const pending = page.waitForResponse((r) => r.url().endsWith('/actions/release'));
    await confirm.click();
    const response = await pending;
    console.log('定稿响应', response.request().postDataJSON().expectedOpenComments, response.status());
    return response;
  }
  try {
    const local = await stage('return', ['请核对单位。']);
    await page.goto(local.url);
    await page.getByText('正式定稿', { exact: true }).click();
    await expect(summary).toContainText('未解决评论 1 条');
    await page.getByRole('tab', {name:'评论',exact:true}).click();
    await ack.check();
    await page.getByRole('button', { name: '标为已解决' }).click();
    await expect(page.getByRole('button', { name: '重新打开' })).toBeVisible();
    console.log('本页解决后', await summary.textContent(), '确认框', await ack.isChecked());
    await expect(summary).toContainText('未解决评论 0 条');
    await expect(ack).not.toBeChecked();
    await page.getByRole('button', { name: '重新打开' }).click();
    await expect(summary).toContainText('未解决评论 1 条');
    await page.getByText('回复评论', { exact: true }).click();
    await page.getByLabel('回复正文').fill('已按样品份数核对。');
    await page.getByRole('button', { name: '提交回复' }).click();
    await expect(summary).toContainText('未解决评论 2 条');
    await page.getByRole('button', { name: '标为已解决' }).first().click();
    await expect(summary).toContainText('未解决评论 1 条');
    await page.getByRole('button', { name: '标为已解决' }).click();
    await expect(summary).toContainText('未解决评论 0 条');
    await ack.check();
    const done = await release();
    expect(done.status()).toBe(200);
    expect(done.request().postDataJSON()).toMatchObject({ expectedOpenComments: 0, expectedRevisionId: local.revision });
    await expect(page.getByRole('link', { name: '查看正式版 v1' })).toBeVisible();

    const concurrent = await stage('complete_review', []);
    const attempts = [];
    page.on('request', (r) => {
      if (r.url().endsWith(concurrent.path + '/actions/release')) attempts.push(r.postDataJSON());
    });
    await Promise.all([page.goto(concurrent.url), peer.goto(concurrent.url)]);
    await page.getByText('正式定稿', { exact: true }).click();
    await expect(summary).toContainText('未解决评论 0 条');
    await ack.check();
    await peer.getByRole('tab', {name:'评论',exact:true}).click();
    await peer.getByLabel('评论正文').fill('请核对交接时间。');
    await peer.getByRole('button', { name: '添加章节评论' }).click();
    await expect(peer.getByText('请核对交接时间。', { exact: true })).toBeVisible();
    const refused = await release();
    expect(refused.status()).toBe(409);
    expect((await refused.json()).code).toBe('comment_count_changed');
    await expect(ack).not.toBeChecked();
    await expect(ack).toBeDisabled();
    await expect(page.getByText(/未解决评论数量已变化/)).toBeVisible();
    expect((await req(writer, 'GET', concurrent.path)).releases).toHaveLength(0);
    await page.getByRole('tab', {name:'评论',exact:true}).click();
    await expect(page.getByText('请核对交接时间。', { exact: true })).toBeVisible();
    await expect(summary).toContainText('未解决评论 1 条');
    await page.getByRole('button',{name:'刷新评论数并重新核对'}).click();
    await expect(ack).toBeEnabled();
    await expect(ack).not.toBeChecked();
    await page.reload();
    await page.getByText('正式定稿', { exact: true }).click();
    await page.getByRole('tab', {name:'评论',exact:true}).click();
    await expect(page.getByText('请核对交接时间。', { exact: true })).toBeVisible();
    await expect(summary).toContainText('未解决评论 1 条');
    await expect(ack).not.toBeChecked();
    await expect(confirm).toBeDisabled();
    expect(attempts).toHaveLength(1);
    await ack.check();
    const retried = await release();
    expect(retried.status()).toBe(200);
    expect(retried.request().postDataJSON()).toMatchObject({ expectedOpenComments: 1, expectedRevisionId: concurrent.revision });
    expect((await req(writer, 'GET', concurrent.path)).releases).toHaveLength(1);
    expect(attempts.map((p) => p.expectedOpenComments)).toEqual([0, 1]);
  } finally {
    await Promise.all([page, peer].map((p) => p.context().close()));
  }
});
