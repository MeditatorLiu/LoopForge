import { choose } from '../lib/harness-select.mjs';
import { test, expect } from '@playwright/test';
import { reportTeam } from '../lib/doc-reports.mjs';
import { fileURLToPath } from 'node:url';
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
  const { owner, writer, reviewer, outsider, project, headers } = await reportTeam();
  const space = '/api/doc-report-spaces/' + project.id;
  const req = (u, method, path, body) => api(method, path, body, { cookie: u.cookie, headers });
  await req(owner, 'PUT', space, { enabled: true, rowVersion: 0, settings: { allowSharedKnowledge: true } });
  for (const [u, role] of [
    [writer, 'writer'],
    [reviewer, 'reviewer'],
  ])
    await req(owner, 'PUT', space + '/roles/' + u.id, { roles: [role] });
  const d = await req(owner, 'POST', space + '/reports', {
    title: '河流水质 / 月度报告',
    template: 'blank',
    writers: [writer.id],
    reviewers: [reviewer.id],
  });
  async function open(u) {
    const c = await browser.newContext();
    const [name, value] = u.cookie.split(';')[0].split('=');
    await c.addCookies([{ name, value, url: cfg.base }]);
    const p = await c.newPage();
    await p.goto(cfg.base + '/#/reports/r/' + d.report.id);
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
  const guidance = '按断面分列采集数与签收数，同批次不重复计数。';
  const hub = cfg.base + '/#/reports/p/' + project.id;
  try {
    await Promise.all([admin.goto(hub), reader.goto(hub)]);
    await admin.getByRole('tab', {name:'资料',exact:true}).click();
    await admin.getByLabel('选择资料文件').setInputFiles(fileURLToPath(
      new URL('../../docs/ai-doc-platform/water-pilot/采样记录.txt', import.meta.url),
    ));
    await admin.getByRole('button', { name: '上传共享资料' }).click();
    await expect(admin.getByRole('link', { name: '采样记录.txt', exact: true })).toBeVisible();
    const [material] = await req(owner, 'GET', space + '/materials');
    await reader.getByRole('tab', {name:'知识',exact:true}).click();
    await choose(reader, '知识共享范围', '项目共享，需管理员批准');
    await reader.getByLabel('演练编校资料', { exact: true }).check();
    await reader.getByRole('button', { name: '保存知识绑定' }).click();
    await expect(reader.getByText('项目共享 · 待批准')).toBeVisible();
    await admin.getByRole('tab', {name:'知识',exact:true}).click();
    await admin.getByRole('button', { name: '批准共享' }).click();
    await expect(admin.getByText('项目共享 · 已启用')).toBeVisible();
    const [binding] = await req(owner, 'GET', space + '/knowledge');
    await reader.goto(page.url());
    await page.getByLabel('章节正文').fill('合成河段首批样品四十五份。');
    await page.getByRole('tab', {name:'AI',exact:true}).click();
    await page.getByLabel('引用已绑定知识库').check();
    await page.getByLabel('引用资料 采样记录.txt', { exact: true }).check();
    await page.getByLabel('给 AI 的要求').fill('根据现有段落扩写');
    await page.getByRole('button', { name: '生成写作建议' }).click();
    await expect(page.getByLabel('待采纳正文')).toHaveValue(/合成写作建议 \[\[cite:/);
    await expect(page.getByLabel('章节正文')).toHaveValue('合成河段首批样品四十五份。');
    const verified = (await page.getByLabel('待采纳正文').inputValue()).replace(
      '合成写作建议',
      '合成演练：首批采样四十五份。',
    );
    await page.getByLabel('待采纳正文').fill(verified);
    await page.screenshot({ path: info.outputPath('writer-confirmation.png') });
    await page.getByRole('button', { name: '确认写入正文' }).click();
    await expect(page.getByLabel('章节正文')).toHaveValue(verified);
    await page.getByRole('tab', {name:'AI',exact:true}).click();
    await page.getByRole('button', { name: '生成写作建议' }).click();
    await page.getByLabel('放弃原因').fill('保留人工稿');
    await page.getByRole('button', { name: '放弃建议' }).click();
    await expect(page.getByRole('button', { name: '放弃建议' })).toHaveCount(0);
    await page.getByRole('button', { name: '送审', exact: true }).click();
    await expect(page.getByText(/送审版本 rev-1/)).toBeVisible();
    await reader.reload();
    await reader.getByRole('tab', {name:'AI',exact:true}).click();
    const request=reader.waitForRequest(r=>r.url().endsWith('/ai/review'));
    await reader.getByRole('button', { name: '生成校审建议' }).click();
    expect((await request).postDataJSON().revisionRef).toBe((await req(reviewer,'GET','/api/doc-reports/'+d.report.id)).latestRevision.id);
    await expect(reader.getByLabel('校审建议正文')).toHaveValue('合成校审意见');
    await expect(reader.getByRole('link', { name: '校审依据 · rev-1' })).toBeVisible();
    const selectComment = reader.getByRole('checkbox', { name: '选择校审意见 1' });
    await expect(selectComment).not.toBeChecked();
    await expect(reader.getByRole('button', { name: '确认创建所选评论' })).toBeDisabled();
    await reader.getByLabel('校审建议正文').fill('请补充来源说明。');
    await selectComment.check();
    await reader.getByRole('button', { name: '确认创建所选评论' }).click();
    await expect(reader.getByRole('button', { name: '确认创建所选评论' })).toHaveCount(0);
    await reader.getByRole('tab', {name:'评论',exact:true}).click();
    await expect(reader.getByText('请补充来源说明。', { exact: true })).toBeVisible();
    await reader.getByRole('button', { name: '认领校审' }).click();
    await reader.getByLabel('章节正文').fill(verified + ' 校审复核。');
    await reader.getByLabel('校审意见',{exact:true}).fill('已经核对引用。');
    await reader.getByRole('button', { name: '完成校审' }).click();
    await expect(reader.getByText('校审完成', { exact: true })).toBeVisible();
    await page.reload();
    await page.getByText('正式定稿', { exact: true }).click();
    await page.getByLabel('确认按当前稿定稿', { exact: true }).check();
    await page.getByRole('button', { name: '确认定稿' }).click();
    await page.getByRole('link', { name: '查看正式版 v1' }).click();
    await admin.goto(page.url());
    const reportPath = '/api/doc-reports/' + d.report.id;
    const frozen = await req(writer, 'GET', reportPath + '/revisions/v1');
    await admin.getByText('经验与技能', { exact: true }).click();
    await expect(admin.getByText('暂无经验或技能。')).toBeVisible();
    await admin.getByText('正式版复盘', { exact: true }).click();
    await admin.getByRole('button', { name: '为 v1 生成复盘候选' }).click();
    await expect(admin.getByText('v1 · 第 1 次 · 候选生成完成')).toBeVisible();
    const cited = Object.values(frozen.sources).flat();
    expect(cited.some((s) => s.kind === 'material' && s.ref === material.id)).toBe(true);
    expect(cited.some((s) => s.kind === 'knowledge' && s.bindingId === binding.id)).toBe(true);
    const runs = await req(owner, 'GET', reportPath + '/rsi-runs');
    expect(runs).toHaveLength(1);
    const [run] = runs;
    const candidates = await req(owner, 'GET', space + '/learnings');
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({ originRunId: run.id, status: 'proposed' });
    const evidence = (kind) => run.evidence.filter((e) => e.kind === kind).map((e) => e.text).join(' ');
    expect(evidence('suggestion')).toContain('保留人工稿');
    expect(evidence('suggestion')).toMatch(/edit_ratio=0\.[0-9]*[1-9]/);
    expect(evidence('comment')).toContain('请补充来源说明。');
    expect(evidence('review')).toContain('已经核对引用。');
    expect(evidence('revision')).toContain('校审复核。');
    await expect(admin.getByText('审批候选', { exact: true })).toBeVisible();
    await admin.getByText('审批候选', { exact: true }).click();
    await admin.getByRole('button', { name: '确认批准并启用' }).click();
    await expect(admin.getByText('请选择此版本的继承范围。')).toBeVisible();
    await choose(admin, '继承范围', '整个项目');
    await admin.getByLabel('可复用正文').fill(guidance);
    await admin.getByRole('button', { name: '确认批准并启用' }).click();
    await expect(admin.getByText('技能 · 已启用 · 整个项目 · 第 1 版')).toBeVisible();
    await admin.screenshot({ path: info.outputPath('released-learning.png') });
    const [learning] = await req(owner, 'GET', space + '/learnings?status=approved');

    // A separate, explicitly requested run arrives while the previous card is being edited.
    await admin.getByText('管理已启用版本', { exact: true }).click();
    const previousNote = admin.getByText('管理已启用版本', { exact: true }).locator('..').getByLabel('审批备注');
    await previousNote.fill('未提交的试用备注');
    const historyURL = '**' + reportPath + '/rsi-runs';
    async function holdNextHistoryRead() {
      const held = Promise.withResolvers();
      const resume = Promise.withResolvers();
      await admin.route(historyURL, async (route) => {
        const response = await route.fetch();
        held.resolve();
        await resume.promise;
        await route.fulfill({ response });
      }, { times: 1 });
      return { held: held.promise, resume: resume.resolve };
    }
    let reads = 0;
    admin.on('request', (r) => {
      if (new URL(r.url()).pathname === reportPath + '/rsi-runs') reads++;
    });
    const secondRead = await holdNextHistoryRead();
    const reviewPanel = admin.getByText('正式版复盘', { exact: true });
    try {
      await admin.getByRole('button', { name: '为 v1 生成复盘候选' }).click();
      await secondRead.held;
      await reviewPanel.click();
      await reviewPanel.click();
      await reviewPanel.click();
      expect(reads).toBe(1);
      await previousNote.focus();
    } finally {
      secondRead.resume();
    }
    await expect(admin.getByText('审批候选', { exact: true })).toBeVisible();
    await expect(previousNote).toBeFocused();
    await expect(previousNote).toHaveValue('未提交的试用备注');
    await expect(admin.getByText('v1 · 第 2 次 · 候选生成完成')).toBeHidden();
    expect(await req(owner, 'GET', space + '/learnings?status=approved')).toEqual([learning]);
    const again = await req(owner, 'GET', reportPath + '/rsi-runs');
    expect(again).toHaveLength(2);
    const pending = await req(owner, 'GET', space + '/learnings?status=proposed');
    expect(pending).toHaveLength(1);
    expect(pending[0].originRunId).toBe(again.find((r) => r.attempt === 2).id);
    const lateRead = await holdNextHistoryRead();
    const responseDone = admin.waitForEvent('requestfinished', {
      predicate: (r) => new URL(r.url()).pathname === reportPath + '/rsi-runs',
    });
    try {
      await reviewPanel.click();
      await lateRead.held;
      await admin.getByRole('link', { name: '返回报告' }).click();
      await expect(admin.getByText('归档管理', { exact: true })).toBeVisible();
    } finally {
      lateRead.resume();
    }
    await responseDone;
    await expect(reviewPanel).toHaveCount(0);
    await expect(admin.getByText('审批候选', { exact: true })).toHaveCount(0);
    await admin.getByRole('tab', {name:'经验',exact:true}).click();
    const candidate = admin.getByText('审批候选', {exact:true});
    await candidate.click();
    const approval = candidate.locator('..');
    await approval.getByLabel('审批备注').fill('已核实本报告范围');
    await admin.getByRole('tab', {name:'评论',exact:true}).click();
    await admin.getByRole('tab', {name:'经验',exact:true}).click();
    await expect(approval.getByLabel('审批备注')).toHaveValue('已核实本报告范围');
    await choose(admin,'继承范围','指定报告');
    await choose(admin,'继承报告','河流水质 / 月度报告');
    await approval.getByRole('button',{name:'确认批准并启用'}).click();
    const scopedCard=admin.getByText('技能 · 已启用 · 指定报告 · 第 1 版').locator('..');
    await scopedCard.getByText('管理已启用版本',{exact:true}).click();
    await scopedCard.getByRole('button',{name:'另起修订候选'}).click();
    const revisionCandidate = admin.getByText('审批候选',{exact:true});
    await revisionCandidate.click();
    await revisionCandidate.locator('..').getByRole('button',{name:'拒绝此候选'}).click();
    await expect(revisionCandidate).toHaveCount(0);
    await scopedCard.getByRole('button',{name:'确认停用此版本'}).click();
    await admin.locator('#confirmOkBtn').click();
    await expect(admin.getByText('技能 · 已停用 · 指定报告 · 第 1 版')).toBeVisible();
    await admin.getByText('归档管理', { exact: true }).click();
    await admin.getByRole('button', { name: '归档报告' }).click();
    await expect(admin.locator('#reportsHost').getByText('已归档', { exact: true })).toBeVisible();
    await admin.getByRole('link', { name: project.name, exact: true }).click();
    await admin.getByRole('tab', {name:'经验',exact:true}).click();
    const approvedCard = admin.getByText('技能 · 已启用 · 整个项目 · 第 1 版').locator('..');
    const origin = approvedCard.getByText('来源报告 · 河流水质 / 月度报告（已归档）');
    await expect(origin).toBeVisible();
    const evidenceLabel = approvedCard.locator('small').filter({ hasText: /^依据 / });
    expect((await origin.boundingBox()).y).toBeGreaterThan((await evidenceLabel.boundingBox()).y);
    const other = await req(owner, 'POST', space + '/reports', {
      title: '澄湾河段交接复核简报（合成）',
      template: 'blank',
      writers: [writer.id],
      reviewers: [reviewer.id],
    });
    await page.goto(cfg.base + '/#/reports/r/' + other.report.id);
    await page.getByRole('tab', {name:'AI',exact:true}).click();
    await page.getByLabel('引用已绑定知识库').check();
    await page.getByLabel('引用资料 采样记录.txt', { exact: true }).check();
    await page.getByRole('button', { name: '生成写作建议' }).click();
    await expect(page.getByLabel('待采纳正文')).toHaveValue(new RegExp(guidance));
    const [reuse] = await req(writer, 'GET', '/api/doc-reports/' + other.report.id + '/ai/suggestions');
    const proposed = await page.getByLabel('待采纳正文').inputValue();
    for (const source of [
      reuse.sources.find((s) => s.kind === 'material' && s.ref === material.id),
      reuse.sources.find((s) => s.kind === 'knowledge' && s.bindingId === binding.id),
      reuse.sources.find((s) => s.kind === 'release' && s.title.includes('v1')),
    ]) {
      expect(source).toBeDefined();
      expect(proposed).toContain('[[cite:' + source.marker + ']]');
    }
    await reader.goto(hub);
    await reader.getByRole('tab', {name:'知识',exact:true}).click();
    await reader.getByRole('button', { name: '撤销绑定' }).click();
    await reader.locator('#confirmOkBtn').click();
    await expect(reader.getByText('项目共享 · 已撤销')).toBeVisible();
    const denied = await api('GET', space + '/learnings', undefined, {
      cookie: outsider.cookie,
      headers,
      raw: true,
      expect: 404,
    });
    expect(denied.data.code).toBe('not_found');
    await admin.getByText('管理已启用版本', { exact: true }).click();
    await expect(admin.getByRole('button', { name: '另起修订候选' })).toHaveCount(0);
    await api('POST', '/api/doc-report-learnings/' + learning.id + '/decide',
      { decision: 'retire', rowVersion: learning.rowVersion },
      { cookie: reviewer.cookie, headers, expect: 403 });
    await admin.getByLabel('审批备注').fill('替换已归档项目经验');
    await admin.screenshot({ path: info.outputPath('retire-from-project.png') });
    await admin.getByRole('button', { name: '确认停用此版本' }).click();
    await admin.locator('#confirmOkBtn').click();
    await expect(admin.getByText('技能 · 已停用 · 整个项目 · 第 1 版')).toBeVisible();
    await page.getByRole('button', { name: '放弃建议' }).click();
    await expect(page.getByRole('button', { name: '放弃建议' })).toHaveCount(0);
    await page.getByRole('tab', {name:'AI',exact:true}).click();
    await page.getByLabel('引用资料 采样记录.txt', {exact:true}).uncheck();
    await page.getByRole('button', { name: '生成写作建议' }).click();
    await expect(page.getByLabel('待采纳正文')).toHaveValue(/^合成写作建议 \[\[cite:rel_/);
    await expect(page.getByLabel('待采纳正文')).not.toHaveValue(new RegExp(guidance));
    expect((await req(writer, 'GET', reportPath)).report.state).toBe('archived');
    expect(await req(writer, 'GET', reportPath + '/revisions/v1')).toEqual(frozen);
    const events = await req(owner, 'GET', reportPath + '/events');
    const audit = events.filter((e) => e.action === 'learning_retire' && e.subjectId === learning.id);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actorId: owner.id, fromState: 'approved', toState: 'retired' });
    expect(JSON.parse(audit[0].payloadJson)).toMatchObject({ note: '替换已归档项目经验', scope: 'project' });
  } finally {
    await Promise.all([page, reader, admin].map((p) => p.context().close()));
  }
});
