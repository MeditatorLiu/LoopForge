import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { api } from '../lib/api.mjs';
import { reportTeam } from '../lib/doc-reports.mjs';
import { cfg } from '../lib/env.mjs';

test('report team drafts, reviews, returns, releases and starts a new report', async (t) => {
  if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(cfg.base).hostname))
    return t.skip('disposable local fixture only');
  const { owner, writer, reviewer, outsider, project, headers } = await reportTeam();
  const req = (actor, method, path, body, expect = 200) =>
    api(method, path, body, { cookie: actor.cookie, headers, expect });
  const space = '/api/doc-report-spaces/' + project.id;
  const disable = await req(owner, 'GET', space);
  assert.equal(disable.enabled, false);
  await req(owner, 'PUT', space, { rowVersion: 0, enabled: true });
  for (const [u, roles] of [
    [owner, ['writer', 'reviewer']],
    [writer, ['writer', 'reviewer']],
    [reviewer, ['reviewer']],
  ]) {
    await req(owner, 'PUT', space + '/roles/' + u.id, { roles });
  }
  const created = await req(
    owner,
    'POST',
    space + '/reports',
    {
      title: '合成报告',
      template: 'blank',
      writers: [owner.id, writer.id],
      reviewers: [owner.id, writer.id, reviewer.id],
    },
    201,
  );
  const path = '/api/doc-reports/' + created.report.id;
  assert.equal((await req(writer, 'GET', space + '/reports')).length, 1);
  const requestAI = {
    mode: 'draft',
    sectionId: created.sections[0].sectionId,
    model: 'codex:synthetic-account-model',
  };
  await req(outsider, 'POST', path + '/ai/write', requestAI, 404);
  assert.equal(
    (await req(writer, 'POST', path + '/ai/write', requestAI, 422)).code,
    'ai_credentials_required',
  );
  await req(owner, 'PATCH', path, {
    title: '协作报告',
    expectedStateVersion: 1,
  });
  const withSecond = await req(writer, 'POST', path + '/sections', {
    heading: '附录',
    baseStructureVersion: 1,
  });
  const [first, second] = withSecond.sections.map((s) => s.sectionId);
  await req(writer, 'PUT', path + '/structure', {
    order: [second, first],
    baseStructureVersion: 2,
  });
  await req(writer, 'DELETE', path + '/sections/' + second + '?baseVersion=1&baseStructureVersion=3');
  const section = path + '/sections/' + first;
  await req(owner, 'PUT', section, { body: '初稿', baseVersion: 1 });
  const stale = await req(writer, 'PUT', section, { body: '并行稿', baseVersion: 1 }, 409);
  assert.equal(stale.current.body, '初稿');
  await req(writer, 'PUT', section, {
    body: '**合并稿**',
    baseVersion: stale.current.version,
  });
  const preview = await req(writer, 'POST', '/api/doc-reports/preview', {
    projectId: project.id,
    reportId: created.report.id,
    markdown: '**合并稿**',
  });
  assert.match(preview.html, /<strong>合并稿<\/strong>/);
  const action = { idempotencyKey: randomUUID(), expectedStateVersion: 2 };
  const sent = await req(writer, 'POST', path + '/actions/submit', action);
  assert.equal(sent.report.state, 'in_review');
  assert.equal(sent.openRound.submittedBy, writer.id);
  assert.equal(sent.latestRevision.label, 'rev-1');
  assert.deepEqual(
    (await req(writer, 'POST', path + '/actions/submit', action)).latestRevision,
    sent.latestRevision,
  );
  const queue = await req(reviewer, 'GET', space + '/queue');
  assert.equal(queue[0].id, created.report.id);
  assert.equal((await req(reviewer, 'GET', path)).sections[0].body, '**合并稿**');
  assert.equal(
    (await req(writer, 'PUT', section, { body: 'later', baseVersion: 3 }, 409)).code,
    'draft_frozen',
  );
  let current = sent;
  async function transition(u, op, extra = {}) {
    current = await req(u, 'POST', path + '/actions/' + op, {
      idempotencyKey: randomUUID(),
      expectedStateVersion: current.report.stateVersion,
      ...extra,
    });
  }
  const personal = await req(
    reviewer,
    'POST',
    '/api/auth/tokens',
    { name: 'synthetic test', expiresInDays: 1 },
    201,
  );
  await api(
    'POST',
    path + '/actions/claim',
    {
      idempotencyKey: randomUUID(),
      expectedStateVersion: sent.report.stateVersion,
    },
    { token: personal.token, expect: 403 },
  );
  await req(outsider, 'GET', path, undefined, 404);
  await req(
    owner,
    'PATCH',
    path,
    { reviewers: [writer.id], expectedStateVersion: current.report.stateVersion },
    409,
  );
  const snapshotTitle = (await req(writer, 'GET', path + '/revisions/rev-1')).title;
  current = await req(owner, 'PATCH', path, {
    title: '下一期工作标题',
    expectedStateVersion: current.report.stateVersion,
  });
  assert.equal((await req(writer, 'GET', path + '/revisions/rev-1')).title, snapshotTitle);
  await transition(reviewer, 'claim');
  await req(reviewer, 'PUT', section, {
    body: '复核结论 [[cite:m1]]',
    baseVersion: 3,
  });
  await transition(reviewer, 'unclaim');
  await transition(owner, 'claim');
  await transition(owner, 'complete_review', { summary: '已复核' });
  assert.equal(current.latestRevision.label, 'rev-2');
  await transition(writer, 'release', {
    expectedRevisionId: current.latestRevision.id,
    bump: 'major',
  });
  const official = current.latestRelease;
  assert.equal(official.label, 'v1');
  const diff = await req(reviewer, 'GET', path + '/diff?from=rev-1&to=v1');
  assert.ok(diff.files[0].lines.some(([kind, line]) => kind === 'add' && line.includes('复核结论')));
  const download = (u, route, expect = 200) =>
    api('GET', route, undefined, {
      cookie: u.cookie,
      headers,
      raw: true,
      expect,
    });
  for (const fmt of ['md', 'html']) {
    const released = await download(writer, path + '/revisions/v1/export?format=' + fmt);
    const draft = await download(writer, path + '/revisions/rev-1/export?format=' + fmt);
    assert.match(released.text, /未核实来源 · m1/);
    assert.doesNotMatch(released.text, /DRAFT/);
    assert.match(draft.text, /DRAFT/);
  }
  await transition(writer, 'start_draft');
  await transition(writer, 'submit');
  await transition(reviewer, 'claim');
  const c = await req(reviewer, 'POST', path + '/comments', {
    sectionId: first,
    quote: '复核结论',
    body: '请确认单位',
  });
  await transition(reviewer, 'return');
  await transition(writer, 'revise');
  await req(writer, 'PUT', section, {
    body: '已确认单位',
    baseVersion: current.sections[0].version,
  });
  await req(writer, 'POST', '/api/doc-report-comments/' + c.id + '/status', {
    status: 'resolved',
    rowVersion: c.rowVersion,
  });
  await transition(writer, 'submit');
  await transition(owner, 'claim');
  await transition(owner, 'complete_review');
  await transition(writer, 'release', {
    bump: 'minor',
    expectedRevisionId: current.latestRevision.id,
  });
  assert.equal(current.latestRelease.label, 'v1.1');
  const minor = current.latestRelease.id;
  await transition(writer, 'start_draft');
  await transition(writer, 'submit');
  await transition(reviewer, 'claim');
  await transition(reviewer, 'return', { summary: '请编写确认最终稿' });
  const release = {
    expectedStateVersion: current.report.stateVersion,
    expectedRevisionId: current.latestRevision.id,
    idempotencyKey: randomUUID(),
  };
  assert.equal(
    (await req(writer, 'POST', path + '/actions/release', release, 409)).code,
    'acknowledgement_required',
  );
  await transition(writer, 'release', {
    expectedRevisionId: current.latestRevision.id,
    acknowledgeOpenComments: true,
  });
  assert.equal(current.latestRelease.label, 'v2');
  assert.equal(current.latestRelease.releasedOverReturn, true);
  const copy = await req(
    owner,
    'POST',
    space + '/reports',
    {
      title: '续篇',
      seedReleaseId: minor,
      writers: [writer.id],
      reviewers: [reviewer.id],
    },
    201,
  );
  assert.equal(copy.sections[0].body, '已确认单位');
  assert.deepEqual(await req(owner, 'GET', path + '/rsi-runs'), []);
  assert.deepEqual(await req(writer, 'GET', space + '/learnings'), []);
  await req(writer, 'POST', path + '/releases/v1/rsi', {}, 403);
  await req(owner, 'POST', path + '/releases/rev-1/rsi', {}, 404);
  const orig = await req(owner, 'GET', path + '/revisions/' + official.id);
  assert.equal(orig.sections[0].body, '复核结论 [[cite:m1]]');
  const form = new FormData();
  form.set('file', new Blob(['共享原件']), 'shared.txt');
  form.set('reportId', created.report.id);
  const material = await req(writer, 'POST', space + '/materials', form);
  const content = '/api/doc-report-materials/' + material.id + '/content';
  assert.ok((await req(reviewer, 'GET', space + '/materials')).some((m) => m.id === material.id));
  const raw = await download(reviewer, content);
  assert.equal(raw.text, '共享原件');
  assert.match(raw.headers.get('content-disposition'), /attachment/);
  assert.equal(raw.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(raw.headers.get('content-security-policy'), "default-src 'none'");
  assert.equal((await download(reviewer, content + '?format=text')).text, raw.text);
  await download(outsider, content, 404);
  await req(outsider, 'GET', space + '/materials', undefined, 404);
  await req(outsider, 'GET', path + '/revisions/v1/export?format=html', undefined, 404);
  await req(owner, 'DELETE', '/api/doc-report-materials/' + material.id);
  await download(reviewer, content, 404);
  await req(owner, 'DELETE', '/api/doc-report-materials/' + material.id + '?purge=1');
  const events = await req(writer, 'GET', path + '/events');
  assert.ok(events.some((e) => e.action === 'export'));
  assert.ok((await req(writer, 'GET', path + '/comments')).some((row) => row.id === c.id));
  assert.equal((await req(reviewer, 'GET', path + '/revisions')).releases.length, 3);
  await transition(owner, 'archive');
  await transition(owner, 'unarchive');
  await transition(writer, 'start_draft');
  await transition(writer, 'submit');
  await transition(writer, 'withdraw');
  assert.equal(current.report.state, 'drafting');
});
