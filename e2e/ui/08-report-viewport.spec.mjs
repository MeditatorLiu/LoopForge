import { test, expect } from '@playwright/test';
import { api } from '../lib/api.mjs';
import { cfg } from '../lib/env.mjs';
import { reportTeam } from '../lib/doc-reports.mjs';

test('author, reviewer and release reader at phone and desktop widths', async ({ browser }, info) => {
  const { owner, writer, reviewer, project, headers } = await reportTeam();
  const space = '/api/doc-report-spaces/' + project.id;
  const req = (u, method, path, body) => api(method, path, body, { cookie: u.cookie, headers });
  await req(owner, 'PUT', space, { enabled: true, rowVersion: 0 });
  for (const [u, role] of [[writer, 'writer'], [reviewer, 'reviewer']])
    await req(owner, 'PUT', space + '/roles/' + u.id, { roles: [role] });
  const doc = await req(owner, 'POST', space + '/reports', {
    title: '流域监测季度报告', writers: [writer.id], reviewers: [reviewer.id],
  });
  async function open(u) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const [name, value] = u.cookie.split(';')[0].split('=');
    await context.addCookies([{ name, value, url: cfg.base }]);
    const page = await context.newPage();
    await page.goto(cfg.base + '/#/reports/r/' + doc.report.id);
    return page;
  }
  const author = await open(writer), reader = await open(reviewer);
  const button = (page, name) => page.getByRole('button', { name, exact: true });
  // Every stage and both sizes see the same actors, content and release.
  async function measure(page, stage, control) {
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await control.scrollIntoViewIfNeeded();
      const metrics = await control.evaluate((n) => {
        const r = n.getBoundingClientRect(), root = document.documentElement;
        return { width: root.clientWidth, scroll: root.scrollWidth,
          left: Math.round(r.left), right: Math.round(r.right), x: window.scrollX };
      });
      console.log(stage, width, JSON.stringify(metrics));
      expect.soft(metrics.scroll, stage + ' page width').toBe(metrics.width);
      expect.soft(metrics.x, stage + ' page offset').toBe(0);
      expect.soft(metrics.left).toBeGreaterThanOrEqual(0);
      expect.soft(metrics.right).toBeLessThanOrEqual(width);
      await page.screenshot({ path: info.outputPath(stage + '-' + width + '.png') });
    }
  }
  try {
    const section = author.getByRole('link',{name:'分析',exact:true});
    await section.focus();
    await author.keyboard.press('Enter');
    await expect(section).toHaveAttribute('aria-current', 'true');
    console.log('outline focus', await author.evaluate(() => document.activeElement.tagName));
    expect.soft(await section.evaluate((n) => n === document.activeElement), 'selected chapter retains keyboard focus').toBe(true);
    await author.keyboard.press('Tab');
    await expect(author.getByRole('link',{name:'结论与建议',exact:true})).toBeFocused();
    const stations = Array.from({ length: 12 }, (_, i) => 'STATION-' + String(i + 1).padStart(5, '0'));
    const table = [stations, stations.map(() => '---'), stations.map(() => '合格')].map((r) => '| ' + r.join(' | ') + ' |').join('\n');
    const body = author.getByLabel('章节正文');
    await body.fill('十二个断面的复测结果如下。\n\n' + table);
    await button(author, '预览').click();
    await expect(author.locator('#reportsHost article table')).toBeVisible();
    await measure(author, 'author-preview', author.locator('#reportsHost article'));
    await button(author, '送审').click();
    await expect(author.getByText(/送审版本 rev-1/)).toBeVisible();
    await reader.reload();
    await button(reader, '认领校审').click();
    const feedback = reader.getByLabel('校审意见');
    await feedback.fill('请确认监测断面编号。');
    await measure(reader, 'review-return', button(reader, '退回编写'));
    await feedback.focus();
    await reader.keyboard.press('Tab');
    await expect(button(reader, '退回编写')).toBeFocused();
    await reader.keyboard.press('Tab');
    await expect(button(reader, '完成校审')).toBeFocused();
    await reader.keyboard.press('Shift+Tab');
    await reader.keyboard.press('Enter');
    await expect(reader.getByText('已退回', { exact: true })).toBeVisible();
    await author.reload();
    await author.getByText('正式定稿', { exact: true }).click();
    await author.getByLabel('确认按当前稿定稿', { exact: true }).check();
    await button(author, '确认定稿').click();
    await author.getByRole('link', { name: '查看正式版 v1' }).click();
    await expect(author.locator('#reportsHost').getByText('正式版本 v1',{exact:true})).toBeVisible();
    const tableView = author.locator('article table');
    await expect(tableView).toBeVisible();
    await measure(author, 'release-table', tableView.locator('th').first());
    const scroll = author.getByRole('region', { name: '分析表格' });
    await scroll.focus();
    await author.keyboard.press('ArrowRight');
    await expect.poll(() => scroll.evaluate((n) => n.scrollLeft)).toBeGreaterThan(0);
    await tableView.getByRole('columnheader', { name: stations.at(-1) }).scrollIntoViewIfNeeded();
    await expect(tableView.getByRole('columnheader', { name: stations.at(-1) })).toBeInViewport();
    expect(await author.evaluate(() => window.scrollX)).toBe(0);
    const link = author.getByRole('link', { name: '下载打印版 HTML' });
    await link.focus();
    const download = author.waitForEvent('download');
    await author.keyboard.press('Enter');
    expect((await download).suggestedFilename()).toMatch(/-v1\.html$/);
  } finally {
    await Promise.all([author, reader].map((p) => p.context().close()));
  }
});

test('medium-width tools drawer returns keyboard focus without remounting the editor',async({page})=>{
  const {preparedReport,login}=await import('../lib/report-workspace.mjs');
  const f=await preparedReport(),origin=await login(page,f.writer);
  await page.setViewportSize({width:1100,height:800});await page.goto(origin+f.href);
  const body=page.getByLabel('章节正文',{exact:true});await body.fill('首批签收 45 份。');
  const toggle=page.getByRole('button',{name:'辅助面板',exact:true});await toggle.click();
  await expect(page.getByRole('tab',{name:'资料',exact:true})).toBeFocused();
  await page.getByRole('tab',{name:'经验',exact:true}).click();await page.keyboard.press('Escape');
  await expect(toggle).toBeFocused();await expect(body).toHaveValue('首批签收 45 份。');
  await page.setViewportSize({width:390,height:844});await page.getByRole('button',{name:'收起章节'}).click();
  await expect(page.locator('#dr-outline')).toBeHidden();await page.getByRole('button',{name:'展开章节'}).click();await expect(page.locator('#dr-outline')).toBeVisible();
});
