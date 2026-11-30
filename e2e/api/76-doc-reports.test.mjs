import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { api } from '../lib/api.mjs';
import { reportTeam } from '../lib/doc-reports.mjs';
import { cfg } from '../lib/env.mjs';

test('local report team drafts, resolves a stale save and submits a frozen revision', async (t) => {
  if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(cfg.base).hostname))
    return t.skip('disposable local fixture only');
  const { owner, writer, reviewer, project, headers } = await reportTeam();
  const req = (actor, method, path, body, expect = 200) =>
    api(method, path, body, { cookie: actor.cookie, headers, expect });
  const space = '/api/doc-report-spaces/' + project.id;
  const disable = await req(owner, 'GET', space);
  assert.equal(disable.enabled, false);
  await req(owner, 'PUT', space, { rowVersion: 0, enabled: true });
  for (const [u, roles] of [
    [owner, ['writer']],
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
      reviewers: [writer.id, reviewer.id],
    },
    201,
  );
  const path = '/api/doc-reports/' + created.report.id;
  assert.equal((await req(writer, 'GET', space + '/reports')).length, 1);
  await req(owner, 'PATCH', path, { title: '协作报告', expectedStateVersion: 1 });
  const withSecond = await req(writer, 'POST', path + '/sections', {
    heading: '附录',
    baseStructureVersion: 1,
  });
  const [first, second] = withSecond.sections.map((s) => s.sectionId);
  await req(writer, 'PUT', path + '/structure', { order: [second, first], baseStructureVersion: 2 });
  await req(writer, 'DELETE', path + '/sections/' + second + '?baseVersion=1&baseStructureVersion=3');
  const section = path + '/sections/' + first;
  await req(owner, 'PUT', section, { body: '初稿', baseVersion: 1 });
  const stale = await req(writer, 'PUT', section, { body: '并行稿', baseVersion: 1 }, 409);
  assert.equal(stale.current.body, '初稿');
  await req(writer, 'PUT', section, { body: '**合并稿**', baseVersion: stale.current.version });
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
});
