import { choose } from '../lib/harness-select.mjs';
import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { reportTeam } from '../lib/doc-reports.mjs';
import { cfg } from '../lib/env.mjs';

test('three people deliver two water report releases and approve a v1.1 retrospective', async ({ browser }, info) => {
  test.skip(process.env.DOC_REPORT_WATER_PILOT !== '1', 'requires the isolated water pilot server');
  const { owner, writer, reviewer, projectName } = await reportTeam({ createProject: false });
  async function open(actor) {
    const page = await browser.newPage({ baseURL: cfg.base, locale: 'zh-CN' });
    const [name, value] = actor.cookie.split(';')[0].split('=');
    await page.context().addCookies([{ name, value, url: cfg.base }]);
    return page;
  }
  const admin = await open(owner), author = await open(writer), checker = await open(reviewer);
  const title = '澄湾河段月度监测报告（合成）';
  const first = '首批签收 45 份。';
  const cumulative = '补测后累计签收 47 份。';
  const button = (page, name) => page.getByRole('button', { name, exact: true });
  const link = (page, name) => page.getByRole('link', { name, exact: true });
  const text = (page, name) => page.getByText(name, { exact: true });
  const body = author.getByLabel('章节正文');
  async function upload(name) {
    const file = new URL('../../docs/ai-doc-platform/water-pilot/' + name, import.meta.url);
    await admin.getByLabel('选择资料文件').setInputFiles(fileURLToPath(file));
    await button(admin, '上传共享资料').click();
    await expect(link(admin, name)).toBeVisible();
  }
  async function citeMaterials(names, compose) {
    await author.getByRole('tab',{name:'AI',exact:true}).click();
    for (const name of names) await author.getByLabel('引用资料 ' + name, { exact: true }).check();
    await button(author, '生成写作建议').click();
    const draft = author.getByLabel('待采纳正文');
    await expect(draft).toHaveValue(/合成写作建议.*\[\[cite:/);
    // Take material references from the displayed proposal. The author supplies the verified prose.
    const markers = (await draft.inputValue()).match(/\[\[cite:mat_[^\]]+\]\]/g) || [];
    expect(markers).toHaveLength(names.length);
    const verified = compose(markers.join(' '));
    await draft.fill(verified);
    await button(author, '确认写入正文').click();
    await expect(body).toHaveValue(verified);
  }
  async function submitAndClaim(hubURL) {
    await button(author, '送审').click();
    await expect(author.getByText(/送审版本 rev-/)).toBeVisible();
    await checker.goto(hubURL);
    await checker.getByRole('tab',{name:'待我决定'}).click();
    await link(checker, title).click();
    await button(checker, '认领校审').click();
    await expect(checker.getByLabel('章节正文')).toBeEditable();
  }
  async function finishReview(summary) {
    await checker.getByLabel('校审意见').fill(summary);
    await button(checker, '完成校审').click();
    await expect(text(checker, '校审完成')).toBeVisible();
  }
  async function publish(version, bump) {
    await author.reload();
    await text(author, '正式定稿').click();
    await choose(author,'发版方式',(bump==='major'?'大版本 ':'小版本 ')+version);
    await author.getByLabel('确认按当前稿定稿', { exact: true }).check();
    await button(author, '确认定稿').click();
    await link(author, '查看正式版 ' + version).click();
    await expect(text(author, '正式版本 ' + version)).toBeVisible();
    return author.url();
  }
  async function download(label, suffix) {
    const pending = checker.waitForEvent('download');
    await link(checker, label).click();
    const file = await pending;
    expect(file.suggestedFilename().endsWith('-' + suffix)).toBe(true);
    const path = info.outputPath(suffix);
    await file.saveAs(path);
    return path;
  }
  try {
    await admin.goto('/');
    await admin.locator('#platformRail #railDocReportsEntry').click();
    await text(admin, '新建项目').click();
    await admin.getByLabel('项目名称').fill(projectName);
    for (const actor of [writer, reviewer]) await admin.getByLabel('项目成员 ' + actor.name, { exact: true }).check();
    await button(admin, '创建项目').click();
    await expect(admin.getByRole('heading', { name: projectName })).toBeVisible();
    const hubURL = admin.url();
    await admin.getByLabel('退回后必须再次校审').check();
    await button(admin, '开启报告空间').click();
    for (const [actor, role] of [[writer, '编写'], [reviewer, '校审']]) {
      const grant = admin.getByLabel(actor.name + ' ' + role, { exact: true });
      await grant.check();
      await button(admin, '保存分工').click();
      await expect(admin.locator('.dr-row').filter({has:grant}).getByText('已保存')).toBeVisible();
    }
    await admin.getByRole('tab',{name:'项目上下文',exact:true}).click();
    await upload('采样记录.txt');
    await upload('交接记录.txt');
    await admin.getByRole('tab',{name:'报告任务',exact:true}).click();
    await admin.getByRole('button',{name:'手动创建报告',exact:true}).click();
    await admin.getByLabel('报告标题').fill(title);
    await choose(admin, '报告模板', '空白报告');
    await admin.getByLabel('编写人 ' + writer.name, { exact: true }).check();
    await admin.getByLabel('校审人 ' + reviewer.name, { exact: true }).check();
    await button(admin, '创建草稿').click();
    await expect(admin.getByRole('heading', { name: title })).toBeVisible();
    const reportURL = admin.url();
    const reportId = new URL(reportURL).hash.split('/')[3];
    const path = '/api/doc-reports/' + reportId;
    async function read(ref) {
      const res = await admin.request.get(path + ref);
      expect(res.ok()).toBe(true);
      return res.json();
    }
    await author.goto(reportURL);
    await body.fill('首批三个断面按份核对。');
    await citeMaterials(['采样记录.txt', '交接记录.txt'], refs =>
      '上游 12 份、中游 18 份、下游 15 份。' + refs + '\n' + first);
    await submitAndClaim(hubURL);
    const reviewed = '已核对，同批采集与签收分别统计。\n' + (await checker.getByLabel('章节正文').inputValue());
    await checker.getByLabel('章节正文').fill(reviewed);
    await finishReview('首批交接与采样记录已逐项核对。');
    const v1URL = await publish('v1', 'major');
    const v1 = await read('/revisions/v1');
    expect(v1.sections[0].body).toBe(reviewed);
    await checker.goto(v1URL);
    const md1 = await readFile(await download('下载 Markdown', 'v1.md'), 'utf8');
    expect(md1).toContain(first);
    expect(md1).toContain('采样记录.txt');
    expect(md1).toContain('交接记录.txt');
    expect(md1).not.toContain('补测交接单.txt');
    expect(md1).not.toContain(cumulative);

    await button(author, '以此版本开启下一版草稿').click();
    await expect(body).toHaveValue(reviewed);
    await admin.goto(hubURL);
    await admin.getByRole('tab',{name:'项目上下文',exact:true}).click();
    await upload('补测交接单.txt');
    await submitAndClaim(hubURL);
    const feedback = '请单列中游补测份数、签收累计及补测单出处。';
    await checker.getByLabel('校审意见').fill(feedback);
    await button(checker, '退回编写').click();
    await expect(text(checker, '已退回')).toBeVisible();
    await author.reload();
    await expect(text(author, '校审意见 · ' + feedback)).toBeVisible();
    await button(author, '继续编写').click();
    await expect(body).toHaveValue(reviewed);
    await citeMaterials(['补测交接单.txt'], refs =>
      reviewed + '\n' + cumulative + '\n中游补测并签收 2 份，中游累计 20 份。' + refs);
    await submitAndClaim(hubURL);
    await expect(checker.getByLabel('章节正文')).toHaveValue(new RegExp(cumulative));
    await finishReview('补测批次已单列并核实出处。');
    const v11URL = await publish('v1.1', 'minor');
    const v11 = await read('/revisions/v1.1');
    await checker.goto(v11URL);
    const md11 = await readFile(await download('下载 Markdown', 'v1.1.md'), 'utf8');
    const word = await download('下载可编辑 Word', 'v1.1.docx');
    const xml = execFileSync('unzip', ['-p', word, 'word/document.xml'], { encoding: 'utf8' });
    const wordText = await checker.evaluate(source => {
      const doc = new DOMParser().parseFromString(source, 'application/xml');
      return Array.from(doc.getElementsByTagNameNS('*', 't'), node => node.textContent).join('');
    }, xml);
    for (const value of [first, cumulative, '采样记录.txt', '交接记录.txt', '补测交接单.txt']) {
      expect(md11).toContain(value);
      expect(wordText).toContain(value);
    }
    await text(checker, '版本与对比').click();
    await choose(checker, '对比起点', '正式版 v1');
    await choose(checker, '对比终点', '正式版 v1.1');
    await button(checker, '对比版本').click();
    const old = checker.getByRole('list', { name: 'v1 对比行', exact: true });
    const next = checker.getByRole('list', { name: 'v1.1 对比行', exact: true });
    await expect(text(old, first)).toBeVisible();
    await expect(old).not.toContainText(cumulative);
    await expect(text(next, first)).toBeVisible();
    await expect(next.getByRole('listitem').filter({ hasText: cumulative })).toHaveText('新增行：' + cumulative);
    await checker.locator('.dr-diff').screenshot({ path: info.outputPath('two-releases.png') });

    await admin.goto(v11URL);
    await text(admin, '经验与技能').click();
    await text(admin, '正式版复盘').click();
    await button(admin, '为 v1.1 生成复盘候选').click();
    await expect(text(admin, 'v1.1 · 第 1 次 · 候选生成完成')).toBeVisible();
    const runs = await read('/rsi-runs');
    expect(runs).toHaveLength(1);
    const [run] = runs;
    expect(run.releaseLabel).toBe('v1.1');
    const projectId = new URL(hubURL).hash.split('/')[3];
    async function learning() {
      const res = await admin.request.get('/api/doc-report-spaces/' + projectId + '/learnings');
      expect(res.ok()).toBe(true);
      const rows = await res.json();
      expect(rows).toHaveLength(1);
      return rows[0];
    }
    const candidate = await learning();
    expect(candidate).toMatchObject({ status: 'proposed', originRunId: run.id });
    await text(admin, '审批候选').click();
    await admin.getByLabel('可复用正文').fill('首批与补测分列，每批核对签收单。');
    await choose(admin, '继承范围', '整个项目');
    await button(admin, '确认批准并启用').click();
    await expect(text(admin, '技能 · 已启用 · 整个项目 · 第 1 版')).toBeVisible();
    expect(await learning()).toMatchObject({ id: candidate.id, status: 'approved', originRunId: run.id });
    expect(await read('/revisions/v1')).toEqual(v1);
    expect(await read('/revisions/v1.1')).toEqual(v11);
  } finally {
    await Promise.all([admin, author, checker].map(page => page.close()));
  }
});
