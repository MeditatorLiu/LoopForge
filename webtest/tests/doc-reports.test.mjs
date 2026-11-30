import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

async function workspace(t, actions) {
  const root = new URL('../../web/app/', import.meta.url);
  const dom = new JSDOM(await readFile(new URL('doc-reports.html', root), 'utf8'), {
    url: 'http://localhost/app/doc-reports.html#/r/report',
    runScripts: 'outside-only',
  });
  const w = dom.window;
  t.after(() => w.close());
  const space = { projectId: 'project', settings: {}, members: [], allowedActions: [] };
  const section = { sectionId: 'sec', heading: '摘要', body: '原始段落', version: 1 };
  const report = {
    report: { id: 'report', projectId: 'project', state: 'drafting', title: '合成报告' },
    actorId: 2,
    sections: [section],
    allowedActions: actions,
    participants: [],
  };
  let nextID = 0;
  const timers = new Map();
  w.setTimeout = (fn, delay) => {
    timers.set(++nextID, { fn, delay });
    return nextID;
  };
  w.clearTimeout = (id) => timers.delete(id);
  const call = [];
  let suggestion;
  w.fetch = async (path, opts) => {
    const p = opts.body ? JSON.parse(opts.body) : {};
    call.push([opts.method, path, p]);
    let data,
      ok = true;
    if (path.endsWith('/ai/write')) {
      suggestion = {
        id: 'job',
        kind: 'write',
        status: 'queued',
        requestedBy: 2,
        sectionId: 'sec',
        baseSectionVersion: section.version,
      };
      data = { suggestion };
    } else if (path.endsWith('/decide')) {
      suggestion.status = p.decision === 'accept' ? 'accepted' : 'dismissed';
      if (p.decision === 'accept') {
        section.body = p.finalText;
        section.version++;
      }
      data = suggestion;
    } else if (path.endsWith('/doc-report-suggestions/job')) {
      suggestion.status = 'pending';
      suggestion.output = { text: '合成建议' };
      data = suggestion;
    } else if (path.endsWith('/ai/suggestions')) data = suggestion ? [suggestion] : [];
    else if (path.endsWith('/sections/sec')) {
      ok = p.baseVersion === section.version;
      if (ok) Object.assign(section, p, { version: section.version + 1 });
      data = ok ? section : { code: 'section_conflict', current: section };
    } else if (path.endsWith('/doc-report-spaces/project')) data = space;
    else if (path.endsWith('/doc-reports/report')) data = report;
    else if (path.endsWith('/preview')) data = { html: '<p>原始段落</p>', lint: [] };
    else data = [];
    return { ok, json: async () => structuredClone(data) };
  };
  for (const file of ['learnings.js', 'ai.js', 'review.js', 'doc-reports.js'])
    w.eval(await readFile(new URL('doc-reports/' + file, root), 'utf8'));
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  await tick();
  const button = (text) => [...w.document.querySelectorAll('button')].find((n) => n.textContent === text);
  const byLabel = (name) => w.document.querySelector('[aria-label="' + name + '"]');
  const openAI = async () => {
    const box = [...w.document.querySelectorAll('details')].find(
      (n) => n.querySelector('summary').textContent === 'AI 写作与校审',
    );
    const load = box.ontoggle;
    box.ontoggle = null;
    box.open = true;
    await load();
  };
  const runTimers = async (delay) => {
    for (const [id, timer] of [...timers])
      if (timer.delay === delay) {
        timers.delete(id);
        await timer.fn();
      }
    await tick();
  };
  return { section, byLabel, button, openAI, call, timers, runTimers, w, tick };
}

test('report editor pauses for IME and conflicts, then adopts the saved heading and outline', async (t) => {
  const h = await workspace(t, ['edit']);
  const body = h.byLabel('章节正文');
  body.oncompositionstart();
  body.value = '本地输入';
  body.oninput();
  assert.equal(h.timers.size, 0);
  body.oncompositionend();
  assert.equal(h.timers.size, 1);
  Object.assign(h.section, { heading: '已保存的新标题', body: '已保存的段落', version: 2 });
  await h.runTimers(1500);
  assert.ok(h.button('采用服务端版本'));
  body.value += '继续核对';
  body.oninput();
  assert.equal(h.timers.size, 0);
  await h.button('采用服务端版本').onclick();
  assert.equal(h.byLabel('章节标题').value, '已保存的新标题');
  assert.equal(h.byLabel('章节正文').value, '已保存的段落');
  assert.equal(h.w.document.querySelector('.outline [aria-current=true]').textContent, '已保存的新标题');
  assert.ok(h.w.document.body.textContent.includes('已保存'));
});

test('report drawer polls, previews, accepts edited text and dismisses a second suggestion', async (t) => {
  const h = await workspace(t, ['edit', 'write', 'decide']);
  const generate = async () => {
    await h.openAI();
    await h.button('生成写作建议').onclick();
    await h.runTimers(550);
  };
  await generate();
  assert.ok(h.w.document.querySelector('.version-diff').textContent.includes('原始段落'));
  assert.equal(h.byLabel('章节正文').value, '原始段落');
  h.byLabel('待采纳正文').value = '人工核对';
  await h.button('确认写入正文').onclick();
  assert.equal(h.byLabel('章节正文').value, '人工核对');
  await generate();
  h.byLabel('放弃原因').value = '沿用当前稿';
  await h.button('放弃建议').onclick();
  assert.equal(h.section.body, '人工核对');
  assert.deepEqual(h.call.at(-2)[2], { decision: 'dismiss', reason: '沿用当前稿' });
});

test('read-only members see formatted content without generation or editing controls', async (t) => {
  const h = await workspace(t, []);
  await h.openAI();
  assert.equal(h.button('生成写作建议'), undefined);
  assert.equal(h.button('保存草稿'), undefined);
  assert.ok(h.byLabel('章节正文').hidden);
  assert.equal(h.w.document.querySelector('article').textContent, '原始段落');
});
