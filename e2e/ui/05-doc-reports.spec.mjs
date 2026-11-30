import { test, expect } from '@playwright/test';
import { reportTeam } from '../lib/doc-reports.mjs';
import { cfg } from '../lib/env.mjs';

test('creator assigns the team, two writers reconcile an edit, reviewer receives rev-1', async ({
  browser,
}, info) => {
  test.skip(!['localhost', '127.0.0.1', '[::1]'].includes(new URL(cfg.base).hostname), 'local fixture only');
  const { owner, writer, reviewer, projectName } = await reportTeam({ createProject: false });
  async function open(actor) {
    const ctx = await browser.newContext({
      baseURL: cfg.base,
      reducedMotion: 'reduce',
      viewport: { width: 1280, height: 900 },
    });
    const [name, value] = actor.cookie.split(';')[0].split('=');
    await ctx.addCookies([{ name, value, url: cfg.base }]);
    return ctx.newPage();
  }
  const page = await open(owner),
    peer = await open(writer),
    reader = await open(reviewer);
  try {
    await page.goto('/');
    await page.locator('#platformRail #railDocReportsEntry').click();
    await page.getByText('新建项目', { exact: true }).click();
    await page.getByLabel('项目名称').fill(projectName);
    for (const actor of [writer, reviewer])
      await page.getByLabel('项目成员 ' + actor.name, { exact: true }).check();
    await page.getByRole('button', { name: '创建项目', exact: true }).click();
    await expect(page.getByRole('heading', { name: projectName })).toBeVisible();
    const projectURL = page.url();
    await page.getByRole('button', { name: '开启报告空间' }).click();
    async function grant(actor, roles) {
      const row = page
        .locator('.row')
        .filter({ has: page.getByText(actor.name, { exact: true }).and(page.locator('strong')) });
      for (const role of roles)
        await row.getByRole('checkbox', { name: actor.name + ' ' + role, exact: true }).check();
      await Promise.all([
        page.waitForResponse((r) => r.url().endsWith('/roles/' + actor.id) && r.ok()),
        row.getByRole('button', { name: '保存分工' }).click(),
      ]);
      await expect(
        page
          .getByRole('group', { name: roles[0] === '编写' ? '编写人' : '校审人', exact: true })
          .getByRole('checkbox', { name: new RegExp(actor.name) }),
      ).toBeVisible();
    }
    await grant(owner, ['编写']);
    await grant(writer, ['编写', '校审']);
    await grant(reviewer, ['校审']);
    await page.getByLabel('报告标题').fill('协作报告');
    for (const [role, actors] of [
      ['编写人', [owner, writer]],
      ['校审人', [writer, reviewer]],
    ]) {
      const box = page.getByRole('group', { name: role, exact: true });
      for (const actor of actors)
        await box.getByRole('checkbox', { name: role + ' ' + actor.name, exact: true }).check();
    }
    await page.getByRole('button', { name: '创建草稿' }).click();
    await expect(page.getByRole('heading', { name: '协作报告' })).toBeVisible();
    await page.getByRole('button', { name: '下移' }).click();
    await expect(page.locator('.outline button').first()).toHaveText('分析');
    await peer.goto(page.url());
    await peer.getByRole('button', { name: '摘要', exact: true }).click();
    await page.getByLabel('章节正文').fill('摘要第一稿');
    await page.getByRole('button', { name: '保存草稿' }).click();
    await peer.getByLabel('章节正文').fill('**共同结论**');
    await peer.getByRole('button', { name: '保存草稿' }).click();
    await expect(peer.getByText('章节已有其他修改')).toBeVisible();
    await expect(peer.locator('pre').filter({ hasText: '摘要第一稿' })).toBeVisible();
    await peer.getByRole('button', { name: '保存合并后的修改' }).click();
    await peer.getByRole('button', { name: '预览', exact: true }).click();
    await expect(peer.locator('article strong')).toHaveText('共同结论');
    await expect(peer.locator('body')).toHaveCSS('background-color', 'rgb(250, 250, 251)');
    await peer.screenshot({ path: info.outputPath('report-light.png') });
    await peer.getByRole('button', { name: '切换明暗主题' }).click();
    await expect(peer.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(peer.locator('body')).toHaveCSS('background-color', 'rgb(17, 17, 20)');
    await expect(peer.getByLabel('章节正文')).toHaveCSS('background-color', 'rgb(20, 20, 23)');
    await peer.screenshot({ path: info.outputPath('report-dark.png') });
    await peer.getByRole('button', { name: '送审', exact: true }).click();
    await expect(peer.getByText(/送审版本 rev-1/)).toBeVisible();
    await reader.goto(projectURL);
    await reader.getByRole('button', { name: '待我处理' }).click();
    await reader.getByRole('link', { name: '协作报告' }).click();
    await expect(reader.getByText(/送审版本 rev-1/)).toBeVisible();
    await reader.getByRole('button', { name: '摘要', exact: true }).click();
    await expect(reader.getByLabel('章节正文')).toHaveValue('**共同结论**');
    await expect(reader.getByLabel('章节正文')).not.toBeEditable();
  } finally {
    await Promise.all([page, peer, reader].map((p) => p.context().close()));
  }
});
