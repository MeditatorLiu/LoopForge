// Disposable local fixtures only. Each actor signs in with a real session.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { api, browserSession } from './api.mjs';
import { cfg } from './env.mjs';

export async function reportTeam({ createProject = true } = {}) {
  assert.ok(
    ['localhost', '127.0.0.1', '[::1]'].includes(new URL(cfg.base).hostname),
    'use the local throwaway platform',
  );
  const adminCookie = await browserSession();
  assert.ok(adminCookie, 'local acceptance login must be enabled');
  const headers = { Origin: cfg.base };
  const suffix = randomUUID().slice(0, 8);
  async function account(role) {
    const login = 'report-' + role + '-' + suffix,
      password = randomUUID();
    const account = await api(
      'POST',
      '/api/platform/accounts',
      { loginName: login, password },
      { cookie: adminCookie, headers },
    );
    const res = await api(
      'POST',
      '/api/auth/password',
      { login, password },
      { auth: false, headers, raw: true },
    );
    const cookie = res.headers
      .getSetCookie()
      .map((value) => value.split(';')[0])
      .join('; ');
    assert.ok(cookie && account.userId);
    return { id: account.userId, name: account.chineseName || login, cookie };
  }
  const owner = await account('owner'),
    writer = await account('writer'),
    reviewer = await account('reviewer');
  const id = 'doc-' + suffix,
    projectName = '协作验收 ' + suffix;
  if (!createProject) return { owner, writer, reviewer, projectName };
  const project = await api(
    'POST',
    '/api/projects',
    {
      id,
      name: projectName,
      members: [
        { userId: writer.id, role: 'member' },
        { userId: reviewer.id, role: 'member' },
      ],
    },
    { cookie: owner.cookie, headers },
  );
  assert.equal(project.ownerId, owner.id);
  return {
    owner,
    writer,
    reviewer,
    outsider: await account('outsider'),
    project,
    headers,
  };
}
