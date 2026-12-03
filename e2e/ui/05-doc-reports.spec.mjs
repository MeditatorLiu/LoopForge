import { choose } from '../lib/harness-select.mjs';
import { test, expect } from '@playwright/test';
import { reportTeam } from '../lib/doc-reports.mjs';
import { cfg } from '../lib/env.mjs';

async function reportJourney(browser, info, network) {
  test.skip(!['localhost', '127.0.0.1', '[::1]'].includes(new URL(cfg.base).hostname), 'local fixture only');
  test.skip(network && process.env.DOC_REPORT_NETWORK_HTTP !== '1', 'requires the local browser hostname mapping');
  const { owner, writer, reviewer, projectName } = await reportTeam({
    createProject: false,
  });
  const browserURL = new URL(process.env.DOC_REPORT_BROWSER_HTTPS_ORIGIN || cfg.base);
  if (network) browserURL.hostname = 'loopforge-doc-report.test';
  async function open(actor) {
    const ctx = await browser.newContext({
      baseURL: browserURL.origin,
      reducedMotion: 'reduce',
      viewport: { width: 1280, height: 900 },
    });
    const [name, value] = actor.cookie.split(';')[0].split('=');
    await ctx.addInitScript(()=>localStorage.setItem('agentflow.theme.v3','system'));
    await ctx.addCookies([{ name, value, url: browserURL.origin }]);
    return ctx.newPage();
  }
  const page = await open(owner),
    peer = await open(writer),
    reader = await open(reviewer);
  try {
    await page.goto('/');
    expect(await page.evaluate(() => window.isSecureContext)).toBe(!network);
    if (network) expect(await page.evaluate(() => typeof crypto.randomUUID)).toBe('undefined');
    await page.locator('#platformRail #railDocReportsEntry').click();
    await page.getByText('新建项目', { exact: true }).click();
    await page.getByLabel('项目名称').fill(projectName);
    const search = page.getByRole('searchbox', { name: '搜索成员' });
    await search.fill(writer.name);
    await page.getByRole('checkbox', { name: '项目成员 ' + writer.name, exact: true }).check();
    await expect(page.getByRole('checkbox', { name: '项目成员 ' + reviewer.name, exact: true })).toHaveCount(0);
    await search.fill(reviewer.name);
    await page.getByRole('checkbox', { name: '项目成员 ' + reviewer.name, exact: true }).check();
    await search.clear();
    await expect(page.getByRole('checkbox', { name: '项目成员 ' + writer.name, exact: true })).toBeChecked();
    if (network) {
      await page.screenshot({ path: info.outputPath('project-create-desktop.png') });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByRole('heading', { name: '报告空间', exact: true }).scrollIntoViewIfNeeded();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
      await page.screenshot({ path: info.outputPath('project-create-phone.png') });
      await page.setViewportSize({ width: 1280, height: 900 });
    }
    await page.getByRole('button', { name: '创建项目', exact: true }).click();
    await expect(page.getByRole('heading', { name: projectName })).toBeVisible();
    const projectURL = page.url();
    expect(new URL(projectURL).hash).toMatch(/^#\/reports\/p\/doc-[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}\/settings$/i);
    await page.getByRole('button', { name: '开启报告空间' }).click();
    if (network) {
      await expect(page.getByRole('heading', { name: '成员分工' })).toBeVisible();
      await page.screenshot({ path: info.outputPath('project-hub-desktop.png') });
    }
    async function grant(actor, roles) {
      const row = page.locator('.dr-row').filter({
        has: page.getByText(actor.name, { exact: true }).and(page.locator('strong')),
      });
      for (const role of roles)
        await row.getByRole('checkbox', { name: actor.name + ' ' + role, exact: true }).check();
      await Promise.all([
        page.waitForResponse((r) => r.url().endsWith('/roles/' + actor.id) && r.ok()),
        page.getByRole('button', { name: '保存分工' }).click(),
      ]);
      await expect(row.getByText('已保存')).toBeVisible();
    }
    await grant(owner, ['编写']);
    await grant(writer, ['编写', '校审']);
    await grant(reviewer, ['校审']);
    await page.getByRole('tab',{name:'报告任务',exact:true}).click();
    await page.getByRole('button',{name:'手动创建报告',exact:true}).click();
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
    await page.getByText('章节操作',{exact:true}).click();
    await page.getByRole('button', { name: '下移' }).click();
    await expect(page.locator('#reportsHost nav a').first()).toHaveText('分析');
    await peer.goto(page.url());
    await peer.getByRole('link', { name: '摘要', exact: true }).click();
    await page.getByRole('link',{name:'摘要',exact:true}).click();
    await page.getByText('章节操作',{exact:true}).click();
    await page.getByLabel('章节正文').fill('摘要第一稿');
    await page.getByRole('button', { name: '立即保存' }).click();
    await peer.getByLabel('章节正文').fill('**共同结论**');
    await peer.getByText('章节操作',{exact:true}).click();
    await peer.getByRole('button', { name: '立即保存' }).click();
    await expect(peer.getByRole('heading',{name:'章节已有其他修改'})).toBeVisible();
    await expect(peer.locator('pre').filter({ hasText: '摘要第一稿' })).toBeVisible();
    await peer.getByRole('button', { name: '保存合并后的修改' }).click();
    await peer.locator('#confirmOkBtn').click();
    await peer.getByRole('button', { name: '预览', exact: true }).click();
    await expect(peer.locator('article strong')).toHaveText('共同结论');
    await peer.screenshot({ path: info.outputPath('report-light.png') });
    await peer.emulateMedia({colorScheme:'dark'});
    await expect(peer.locator('html')).toHaveAttribute('data-theme','dark');
    await peer.screenshot({ path: info.outputPath('report-dark.png') });
    await peer.getByRole('button', { name: '送审', exact: true }).click();
    await expect(peer.getByText(/送审版本 rev-1/)).toBeVisible();
    await page.getByLabel('章节正文').fill('未保存的本地改稿');
    await page.getByRole('link', { name: projectName }).click();
    await page.getByRole('button',{name:'留在此页'}).click();
    await expect(page.getByLabel('章节正文')).not.toBeEditable();
    await expect(page.getByLabel('章节标题', { exact: true })).not.toBeEditable();
    await page.getByRole('button', { name: '复制未保存文字' }).click();
    const recovery = page.getByLabel('未保存文字', { exact: true });
    await expect(recovery).not.toBeEditable();
    await expect(recovery).toHaveValue(/未保存的本地改稿$/);
    expect(await recovery.evaluate((n) => n.value.slice(n.selectionStart, n.selectionEnd))).toBe(await recovery.inputValue());
    await page.getByRole('link',{name:projectName}).click();
    await page.getByRole('button',{name:'放弃并离开'}).click();
    await expect(page.getByRole('heading', { name: projectName })).toBeVisible();
    await reader.goto(projectURL);
    await reader.getByRole('tab', { name: '待我决定' }).click();
    await reader.getByRole('link', { name: '协作报告' }).click();
    await expect(reader.getByText(/送审版本 rev-1/)).toBeVisible();
    await reader.getByRole('link', { name: '摘要', exact: true }).click();
    await expect(reader.locator('article strong')).toHaveText('共同结论');
    await reader.getByRole('button', { name: '查看原文' }).click();
    await expect(reader.getByLabel('章节正文')).toHaveValue('**共同结论**');
    await expect(reader.getByLabel('章节正文')).not.toBeEditable();
    await reader.getByRole('button', { name: '认领校审' }).click();
    await expect(reader.getByLabel('章节正文')).toBeEditable();
    await reader.getByLabel('章节正文').fill('校审后的共同结论 [[cite:m1]]');
    await reader.getByLabel('校审意见').fill('请确认最终用词');
    await reader.getByRole('button', { name: '退回编写' }).click();
    await expect(reader.getByText('已退回', { exact: true })).toBeVisible();
    await peer.reload();
    await expect(peer.getByText('校审意见 · 请确认最终用词')).toBeVisible();
    await peer.getByText('正式定稿', { exact: true }).click();
    await expect(peer.getByRole('button',{name:'确认定稿'})).toBeDisabled();
    await peer.getByLabel('确认按当前稿定稿', { exact: true }).check();
    await peer.getByRole('button', { name: '确认定稿' }).click();
    await peer.getByRole('link', { name: '查看正式版 v1' }).click();
    await expect(peer.getByText('校审后的共同结论 〔未核实来源 · m1〕', { exact: true })).toBeVisible();
    const credits = peer.locator('#reportsHost dl');
    await expect(credits.locator('dd').nth(0)).toContainText(writer.name);
    await expect(credits.locator('dd').nth(1)).toContainText(reviewer.name);
    const id = new URL(peer.url()).hash.split('/')[3];
    // Use Chromium's request path; Playwright's Node API client does not
    // inherit Chromium's synthetic hostname mapping.
    const { writers, reviewers, createdAt: publishedAt } = await peer.evaluate(async (id) => {
      const response = await fetch('/api/doc-reports/' + id + '/revisions/v1');
      if (!response.ok) throw new Error('Revision API returned ' + response.status);
      return response.json();
    }, id);
    await expect(credits.locator('dd').nth(0)).toHaveText(writers);
    await expect(credits.locator('dd').nth(1)).toHaveText(reviewers);
    await expect(credits.locator('time')).toHaveAttribute('datetime', publishedAt);
    await expect(credits.locator('time')).toContainText(String(new Date(publishedAt).getFullYear()));
    const [file] = await Promise.all([
      peer.waitForEvent('download'),
      peer.getByRole('link', { name: '下载打印版 HTML' }).click(),
    ]);
    expect(file.suggestedFilename()).toMatch(/-v1\.html$/);
    await peer.screenshot({ path: info.outputPath('released-v1.png') });
    await peer.getByText('版本与对比', { exact: true }).click();
    await choose(peer, '对比起点', '送审稿 rev-1');
    await choose(peer, '对比终点', '正式版 v1');
    await peer.getByRole('button', { name: '对比版本' }).click();
    await expect(peer.locator('.dr-diff').first()).toContainText('校审后的共同结论');
    await peer.getByText('以此版本衍生新报告', { exact: true }).click();
    await peer.getByLabel('报告标题').fill('衍生报告');
    await peer.getByRole('checkbox', { name: '编写人 ' + writer.name, exact: true }).check();
    await peer.getByRole('checkbox', { name: '校审人 ' + reviewer.name, exact: true }).check();
    const versionURL = peer.url();
    await peer.getByRole('button', { name: '创建草稿' }).click();
    await expect(peer.getByRole('heading', { name: '衍生报告' })).toBeVisible();
    await peer.getByRole('link', { name: '摘要', exact: true }).click();
    await expect(peer.getByLabel('章节正文')).toHaveValue('校审后的共同结论 [[cite:m1]]');
    await peer.goto(versionURL);
    await peer.getByRole('button', { name: '以此版本开启下一版草稿' }).click();
    await expect(peer.getByLabel('章节正文')).toBeEditable();
    await peer.getByRole('tab', {name:'资料',exact:true}).click();
    await peer.getByLabel('选择资料文件').setInputFiles({
      name: 'notes.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('共享试验资料'),
    });
    await peer.getByRole('button', { name: '上传共享资料' }).click();
    await expect(peer.getByRole('link', { name: 'notes.txt' })).toBeVisible();
    await reader.reload();
    await reader.getByRole('tab', {name:'资料',exact:true}).click();
    await expect(reader.getByRole('link', { name: 'notes.txt' })).toBeVisible();
    await reader.goto(versionURL);
    await expect(reader.locator('#reportsHost dl time')).toHaveAttribute('datetime', publishedAt);
    await expect(reader.locator('#reportsHost dl dd').first()).toContainText(writer.name);
  } finally {
    await Promise.all([page, peer, reader].map((p) => p.context().close()));
  }
}

for (const [network, title] of [[false, 'loopback'], [true, 'non-loopback HTTP']]) {
  test(`report team edits, returns and confirms an immutable release from the workspace (${title})`,
    async ({ browser }, info) => reportJourney(browser, info, network));
}
