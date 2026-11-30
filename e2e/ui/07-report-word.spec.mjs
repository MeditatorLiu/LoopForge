import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { api } from '../lib/api.mjs';
import { cfg } from '../lib/env.mjs';
import { reportTeam } from '../lib/doc-reports.mjs';

test('download the published Chinese report after the next draft changes', async ({ page }, info) => {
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
  await req(writer, 'PUT', section, {
    baseVersion: 1, heading: '监测结论',
    body: [
      '本月完成三个断面的复测，样品数量与采样记录一致。[[cite:field_log]]',
      '## 采样与复核', '- 采样员按断面登记样品。\n- 校审人核对交接数量。',
      '| 断面 | 样品数 |\n| --- | --- |\n| 上游 | 12 |\n| 中游 | 18 |\n| 下游 | 15 |',
      '> 现场记录采用当地时间，汇总时统一核对日期。',
    ].join('\n\n'),
  });
  await act(writer, 'submit');
  await act(reviewer, 'claim');
  await act(reviewer, 'complete_review');
  await act(writer, 'release', { expectedRevisionId: data.latestRevision.id });
  await act(writer, 'start_draft');
  await req(writer, 'PUT', section, { baseVersion: data.sections[0].version, body: '下一版尚未发布的文字' });
  const exportAt = (ref) => path + '/revisions/' + ref + '/export?format=docx';
  await req(outsider, 'GET', exportAt('v1'), undefined, 404);
  for (const ref of ['draft', 'rev-1'])
    expect((await req(writer, 'GET', exportAt(ref), undefined, 400)).code).toBe('word_release_required');
  const [name, value] = reviewer.cookie.split(';')[0].split('=');
  await page.context().addCookies([{ name, value, url: cfg.base }]);
  await page.goto(cfg.base + '/app/doc-reports.html#/r/' + data.report.id + '/v/v1');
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
      tables: nodes('tbl').length,
      lists: nodes('numPr').length,
    };
  }, xml);
  for (const expected of ['河流水质 / 月度报告', '本月完成三个断面', reviewer.name, writer.name,
    'v1', '参考来源', 'field_log']) expect(body.text).toContain(expected);
  expect(body.tables).toBe(1);
  expect(body.lists).toBeGreaterThan(0);
  expect(body.text).not.toContain('下一版尚未发布的文字');
  expect(await file.failure()).toBeNull();
});
