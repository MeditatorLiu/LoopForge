import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { api, waitFor } from '../lib/api.mjs';
import { cfg } from '../lib/env.mjs';
import { reportTeam } from '../lib/doc-reports.mjs';

test('download the frozen water report and compare its reviewed supplement', async ({ page }, info) => {
  test.skip(process.env.DOC_REPORT_TEST_WORD !== '1', 'requires the local Word converter');
  const { owner, writer, reviewer, outsider, project, headers } = await reportTeam();
  const req = (user, method, path, body, expect = 200) =>
    api(method, path, body, { cookie: user.cookie, headers, expect });
  const space = '/api/doc-report-spaces/' + project.id;
  await req(owner, 'PUT', space, { enabled: true, rowVersion: 0 });
  for (const [u, role] of [[writer, 'writer'], [reviewer, 'reviewer']])
    await req(owner, 'PUT', space + '/roles/' + u.id, { roles: [role] });
  let data = await req(owner, 'POST', space + '/reports', {
    title: '河流水质 / 月度报告', template: 'blank', writers: [writer.id], reviewers: [reviewer.id],
  }, 201);
  const path = '/api/doc-reports/' + data.report.id;
  const section = path + '/sections/' + data.sections[0].sectionId;
  const act = async (u, name, extra = {}) => {
    data = await req(u, 'POST', path + '/actions/' + name, {
      expectedStateVersion: data.report.stateVersion, idempotencyKey: randomUUID(), ...extra,
    });
  };
  const address = 'https://example.invalid/records?batch=first&section=mid';
  const inline = '**首批复核**，*签收数量*，批次 `演练采一`。';
  const sampleLink = '[采样说明](' + address + ')';
  await req(writer, 'PUT', section, {
    baseVersion: 1, heading: '监测结论',
    body: [
      '【演练用合成报告】本月完成三个断面的复测，首批共四十五份，样品数量与交接记录一致。[[cite:field_log]]',
      inline + '见' + sampleLink + '。相对路径示例：[本地附件](notes.txt)。',
      '## 采样与复核', '- 采样员按断面登记样品。\n- 校审人核对交接数量。',
      '| 断面 | 样品数 |\n| --- | --- |\n| 上游 | 12 |\n| 中游 | 18 |\n| 下游 | 15 |',
      '> 现场记录采用当地时间，汇总时统一核对日期。',
    ].join('\n\n'),
  });
  const upload = async (title) => {
    const content = await readFile(new URL('../../docs/ai-doc-platform/water-pilot/' + title + '.txt', import.meta.url), 'utf8');
    const form = new FormData();
    form.set('file', new Blob([content]), title + '.txt');
    return (await req(writer, 'POST', space + '/materials', form)).id;
  };
  const materialIds = [await upload('采样记录'), await upload('交接记录')];
  data = await req(writer, 'POST', path + '/sections', {
    heading: '交叉复核', baseStructureVersion: data.report.structureVersion,
  });
  async function propose(sectionId, ids) {
    const job = await req(writer, 'POST', path + '/ai/write', { sectionId, mode: 'draft', materialIds: ids }, 202);
    return waitFor('合成建议待人工核对', async () => {
      const row = await req(writer, 'GET', '/api/doc-report-suggestions/' + job.suggestion.id);
      return row.status === 'pending' && row;
    }, { timeoutMs: 8000, intervalMs: 100 });
  }
  const labels = [];
  const firstReceipt = '首批签收 45 份。';
  const sectionNote = '新增断面编号沿用首批。';
  const initialScope = '本版仅列首批交接。';
  const revisedScope = '补测后累计签收 47 份。';
  for (const [i, sec] of data.sections.entries()) {
    const result = await propose(sec.sectionId, materialIds);
    const sources = materialIds.map((id) => result.sources.find((source) => source.ref === id));
    const [a, b] = sources.map((source) => '[[cite:' + source.marker + ']]');
    if (!i) labels.push(...sources.map((source) => source.title + ' · ' + source.marker));
    await req(writer, 'POST', '/api/doc-report-suggestions/' + result.id + '/decide', {
      decision: 'accept', baseVersion: sec.version, placement: 'append',
      finalText: i ? ['**交叉确认' + b + '**，另见' + a, firstReceipt, sectionNote, initialScope].join('\n')
        : '采样计数' + a + '，交接计数' + b,
    });
  }
  await act(writer, 'submit');
  await act(reviewer, 'claim');
  await act(reviewer, 'complete_review');
  await act(writer, 'release', { expectedRevisionId: data.latestRevision.id });
  const frozen = await req(reviewer, 'GET', path + '/revisions/v1');
  expect(frozen.sections[0].body).toContain('首批共四十五份');
  expect(frozen.sections[0].body).not.toContain('累计四十七份');
  await act(writer, 'start_draft');
  await req(writer, 'PUT', path + '/structure', {
    baseStructureVersion: data.report.structureVersion,
    order: [data.sections[1].sectionId, data.sections[0].sectionId],
  });
  const supplement = await upload('补测交接单');
  await act(writer, 'submit');
  const movedRevision = data.latestRevision.label;
  await act(reviewer, 'claim');
  await act(reviewer, 'return', { summary: '请将中游两份补测样品单列并给出累计数。' });
  await act(writer, 'revise');
  const target = data.sections.find(s => s.heading === '监测结论');
  const crossCheck = data.sections.find(s => s.heading === '交叉复核');
  await req(writer, 'PUT', path + '/sections/' + crossCheck.sectionId, {
    baseVersion: crossCheck.version, body: crossCheck.body.replace(initialScope, revisedScope),
  });
  const ready = await propose(target.sectionId, [supplement]);
  const source = ready.sources.find((s) => s.ref === supplement);
  expect(source.title).toBe('补测交接单.txt');
  expect(await req(reviewer, 'GET', '/api/doc-report-materials/' + supplement + '/content?format=text')).toContain('累计四十七份');
  const update = '中游补测两份，已签收；中游累计二十份，三个断面累计四十七份。';
  await req(writer, 'POST', '/api/doc-report-suggestions/' + ready.id + '/decide', {
    decision: 'accept', baseVersion: target.version, placement: 'append', finalText: update + '[[cite:' + source.marker + ']]',
  });
  expect(await req(reviewer, 'GET', path + '/revisions/v1')).toEqual(frozen);
  await act(writer, 'submit');
  await act(reviewer, 'claim');
  await act(reviewer, 'complete_review', { summary: '首批与补测已分列，出处已复核。' });
  await act(writer, 'release', { bump: 'minor', expectedRevisionId: data.latestRevision.id });
  const minor = await req(reviewer, 'GET', path + '/revisions/v1.1');
  expect(minor.label).toBe('v1.1');
  expect(minor.sections[1].body).toContain('首批共四十五份');
  expect(minor.sections[1].body).toContain(update);
  expect(minor.sources[target.sectionId].some((s) => s.ref === supplement)).toBe(true);
  expect(await req(reviewer, 'GET', path + '/revisions/v1')).toEqual(frozen);
  const exportAt = (ref) => path + '/revisions/' + ref + '/export?format=docx';
  await req(outsider, 'GET', exportAt('v1'), undefined, 404);
  for (const ref of ['draft', 'rev-1'])
    expect((await req(writer, 'GET', exportAt(ref), undefined, 400)).code).toBe('word_release_required');
  const [name, value] = reviewer.cookie.split(';')[0].split('=');
  await page.context().addCookies([{ name, value, url: cfg.base }]);
  await page.goto(cfg.base + '/app/doc-reports.html#/r/' + data.report.id + '/v/v1');
  const refs = page.getByRole('button', { name: /查看参考来源/ });
  await expect(refs).toHaveText(['[1]', '[2]', '[2]', '[1]']);
  const list = page.getByRole('heading', { name: '参考来源' }).locator('..').getByRole('listitem');
  await expect(list).toHaveText(labels);
  const jumpRequests = [];
  const recordRequest = (r) => jumpRequests.push(r.url());
  page.on('request', recordRequest);
  await refs.nth(2).focus();
  await page.keyboard.press('Enter');
  await expect(list.nth(1)).toBeFocused();
  await expect(list.nth(1)).toBeInViewport();
  page.off('request', recordRequest);
  expect(jumpRequests).toEqual([]);
  await expect(page).toHaveURL(/\/v\/v1$/);
  const unresolved = '〔未核实来源 · field_log〕';
  await expect(page.locator('article').first()).toContainText(unresolved);
  const sectionPreview = page.locator('article').first();
  await expect(sectionPreview.locator('strong')).toHaveText('首批复核');
  await expect(sectionPreview.locator('em')).toHaveText('签收数量');
  await expect(sectionPreview.locator('code')).toHaveText('演练采一');
  await expect(sectionPreview.getByRole('link', { name: '采样说明' })).toHaveAttribute('href', address);
  await expect(sectionPreview.getByRole('link', { name: '本地附件' })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('frozen-references.png'), fullPage: true });
  for (const [format, name] of [['md', '下载 Markdown'], ['html', '下载打印版 HTML']]) {
    const saved = info.outputPath('v1.' + format);
    const pending = page.waitForEvent('download');
    await page.getByRole('link', { name }).click();
    await (await pending).saveAs(saved);
    const text = await readFile(saved, 'utf8');
    expect(text).toContain(unresolved);
    expect(text).not.toContain('累计四十七份');
    if (format === 'md') {
      expect(text).toContain(inline);
      expect(text.replaceAll('&amp;', '&')).toContain(sampleLink);
      expect(text).toContain('\\[本地附件](notes.txt)');
      expect(text).toContain('| 断面 | 样品数 |\n| --- | --- |');
      expect(Array.from(text.matchAll(/\[\^(\d+)\](?!:)/g), (m) => m[1])).toEqual(['1', '2', '2', '1']);
      expect(text.split('\n').filter((line) => /^\[\^\d+\]: /.test(line)))
        .toEqual(labels.map((label, i) => '[^' + (i + 1) + ']: ' + label));
    } else {
      expect(text).toContain('<strong>首批复核</strong>，<em>签收数量</em>，批次 <code>演练采一</code>');
      const html = await page.evaluate((text) => {
        const doc = new DOMParser().parseFromString(text, 'text/html');
        return {
          link: [...doc.querySelectorAll('a')].find((a) => a.textContent === '采样说明')?.getAttribute('href'),
          markers: [...doc.querySelectorAll('sup a')].map((a) => a.getAttribute('href')),
          labels: [...doc.querySelectorAll('li[id]')].map((li) => li.textContent),
        };
      }, text);
      expect(html.link).toBe(address);
      expect(html.markers).toEqual(['#source-1', '#source-2', '#source-2', '#source-1']);
      expect(html.labels).toEqual(labels);
    }
  }
  const exportsForRelease = async () => (await req(reviewer, 'GET', path + '/events'))
    .filter((event) => event.action === 'export' && event.subjectId === 'v1');
  const earlierExports = await exportsForRelease();
  expect(earlierExports).toHaveLength(2); // Markdown and HTML
  if (process.env.DOC_REPORT_TEST_WORD_UNAVAILABLE === '1') {
    await expect(page.getByText('此服务器的 Word 转换器不可用。')).toBeVisible();
    await expect(page.getByRole('link', { name: '下载可编辑 Word' })).toHaveCount(0);
    expect((await req(reviewer, 'GET', exportAt('v1'), undefined, 503)).code).toBe('word_export_unavailable');
    expect(await exportsForRelease()).toEqual(earlierExports);
    return;
  }
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: '下载可编辑 Word' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('河流水质 月度报告-v1.docx');
  const saved = info.outputPath(file.suggestedFilename());
  await file.saveAs(saved);
  const xml = execFileSync('unzip', ['-p', saved, 'word/document.xml'], { encoding: 'utf8' });
  const body = await page.evaluate((source) => {
    const doc = new DOMParser().parseFromString(source, 'application/xml');
    const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const nodes = (name) => Array.from(doc.getElementsByTagNameNS(word, name));
    return {
      text: nodes('p').map((p) => p.textContent).join('\n'),
      runs: nodes('r').filter((r) => ['首批复核', '签收数量', '演练采一'].includes(r.textContent))
        .map((r) => ({ text: r.textContent, bold: r.getElementsByTagNameNS(word, 'b').length > 0,
          italic: r.getElementsByTagNameNS(word, 'i').length > 0,
          style: r.getElementsByTagNameNS(word, 'rStyle')[0]?.getAttributeNS(word, 'val') })),
      tables: nodes('tbl').length,
      lists: nodes('numPr').length,
    };
  }, xml);
  for (const expected of ['河流水质 / 月度报告', '本月完成三个断面', reviewer.name, writer.name,
    'v1', '参考来源', unresolved, ...labels]) expect(body.text).toContain(expected);
  expect(body.text.match(/\[\d+\]/g)).toEqual(['[1]', '[2]', '[2]', '[1]']);
  expect(body.text.indexOf(labels[0])).toBeLessThan(body.text.indexOf(labels[1]));
  expect(body.text).toContain('采样说明（' + address + '）');
  expect(body.runs).toEqual(expect.arrayContaining([
    expect.objectContaining({ text: '首批复核', bold: true }),
    expect.objectContaining({ text: '签收数量', italic: true }),
    expect.objectContaining({ text: '演练采一', style: 'VerbatimChar' }),
  ]));
  expect(body.tables).toBe(1);
  expect(body.lists).toBeGreaterThan(0);
  expect(body.text).not.toContain('累计四十七份');
  expect(await file.failure()).toBeNull();
  const afterDownload = await exportsForRelease();
  expect(afterDownload).toHaveLength(earlierExports.length + 1);
  expect(afterDownload.at(-1).actorId).toBe(reviewer.id);
  await page.goto(cfg.base + '/app/doc-reports.html#/r/' + data.report.id + '/v/v1.1');
  await expect(page.locator('article').nth(1)).toContainText(update);
  await expect(page.getByRole('listitem').filter({ hasText: '补测交接单.txt' })).toBeVisible();
  const history = page.getByText('版本与对比', { exact: true });
  await history.click();
  const from = page.getByLabel('对比起点');
  const to = page.getByLabel('对比终点');
  const compare = page.getByRole('button', { name: '对比版本' });
  await from.selectOption('v1');
  await to.selectOption('v1.1');
  const response = page.waitForResponse(r => new URL(r.url()).pathname === path + '/diff');
  await compare.click();
  const diff = await (await response).json();
  const lines = diff.files.find(f => f.assetName === '交叉复核').lines;
  expect(lines).toEqual(expect.arrayContaining([['ctx', firstReceipt], ['ctx', sectionNote], ['del', initialScope], ['add', revisedScope]]));
  const comparison = page.locator('.version-diff').filter({ hasText: firstReceipt });
  const contextHint = page.getByText('仅显示有变化的行及附近内容，完整正文请打开版本。', { exact: true });
  await expect(contextHint).toBeVisible();
  const oldSide = comparison.locator('.panel').first();
  const newSide = comparison.locator('.panel').last();
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(oldSide).toContainText(firstReceipt);
    await expect(newSide).toContainText(firstReceipt);
    await expect(oldSide).not.toContainText(revisedScope);
    await expect(newSide).not.toContainText(initialScope);
    await expect(newSide).toContainText(revisedScope);
    await comparison.screenshot({ path: info.outputPath('release-diff-' + width + '.png') });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = await cdp.send('Accessibility.getFullAXTree');
  await cdp.detach();
  const byId = new Map(nodes.map(node => [node.nodeId, node]));
  function axText(node) {
    if (node.role.value === 'StaticText') return node.name.value;
    return node.childIds.map(id => axText(byId.get(id))).join('');
  }
  const axLists = nodes.filter(node => node.role.value === 'list' && node.name.value?.endsWith(' 对比行'));
  const axRows = axLists.map(list => ({
    version: list.name.value,
    rows: list.childIds.map(id => byId.get(id)).filter(n => n.role.value === 'listitem').map(axText),
  }));
  await writeFile(info.outputPath('release-diff-ax.json'), JSON.stringify(axRows, null, 2));
  expect(axRows).toEqual(expect.arrayContaining([
    { version: 'v1 对比行', rows: [firstReceipt, sectionNote, '删除行：' + initialScope] },
    { version: 'v1.1 对比行', rows: [firstReceipt, sectionNote, '新增行：' + revisedScope] },
  ]));
  await expect(oldSide.getByText('v1', { exact: true })).toBeVisible();
  await expect(newSide.getByText('v1.1', { exact: true })).toBeVisible();
  const moved = page.getByText('交叉复核 · 第 2 节 → 第 1 节');
  await expect(moved).toBeVisible();
  await to.selectOption(movedRevision);
  await compare.click();
  await expect(page.locator('.version-diff')).toHaveCount(0);
  await expect(contextHint).toHaveCount(0);
  await expect(moved).toBeVisible();
  await to.selectOption('v1');
  await compare.click();
  await expect(page.getByText('两个版本的章节内容一致。')).toBeVisible();
  await expect(moved).toHaveCount(0);
  await history.click();
  for (const [format, name] of [['md', '下载 Markdown'], ['html', '下载打印版 HTML']]) {
    const pending = page.waitForEvent('download');
    await page.getByRole('link', { name }).click();
    const saved = info.outputPath('v1.1.' + format);
    await (await pending).saveAs(saved);
    const text = await readFile(saved, 'utf8');
    for (const expected of ['v1.1', '首批共四十五份', update, '补测交接单.txt']) expect(text).toContain(expected);
    if (format === 'md') expect(text).toContain(inline);
  }
  expect(await req(reviewer, 'GET', path + '/revisions/v1')).toEqual(frozen);
  expect(await req(reviewer, 'GET', path + '/revisions/v1.1')).toEqual(minor);
});
