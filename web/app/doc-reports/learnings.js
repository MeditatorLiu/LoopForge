'use strict';

window.docReportLearningUI = function ({
  api,
  el,
  button,
  field,
  label,
  group,
  code,
  reportPath,
  spacePath,
  showError,
}) {
  function choice(name, pairs, value) {
    const s = el('select');
    s.setAttribute('aria-label', name);
    for (const [id, text] of pairs) {
      const o = el('option', text);
      o.value = id;
      s.append(o);
    }
    s.value = value;
    return s;
  }
  function panel(name, load, isCurrent) {
    const box = el('details', undefined, 'panel'),
      body = el('div');
    box.append(el('summary', name), body);
    const refresh = (...args) => load(body, box, ...args);
    const onError = (error) => {
      if (box.isConnected && isCurrent()) showError(error);
    };
    box.ontoggle = () => {
      if (box.open) refresh().catch(onError);
    };
    return { box, refresh, onError };
  }
  const status = { proposed: '待审批', approved: '已启用', rejected: '已拒绝', retired: '已停用' };
  const scopes = { report: '指定报告', project: '整个项目', platform: '全平台' };
  function learningPanel(space, reportId, isCurrent) {
    const base = spacePath(space.projectId);
    let request = 0;
    return panel(reportId ? '经验与技能' : '项目经验与技能', async function load(body, box, keepForms = false) {
      if (!box.open || !box.isConnected || !isCurrent()) return;
      const ticket = ++request;
      const current = () => ticket === request && box.open && box.isConnected && isCurrent();
      const query = new URLSearchParams({ includePlatform: '1' });
      if (reportId) query.set('reportId', reportId);
      const rows = await api(base + '/learnings?' + query);
      if (!current()) return;
      if (!rows.length) {
        body.replaceChildren(el('p', '暂无经验或技能。'));
        return;
      }
      const canManage = space.allowedActions.includes('learning_decision');
      const reports = canManage ? await api(base + '/reports') : [];
      if (!current()) return;
      const origins = new Map(reports.map((r) => [r.id, r]));
      // Keep unchanged cards in place so a new candidate cannot reset an open approval form.
      const existing = new Map(Array.from(body.children, (node) => [node.dataset.id, node]));
      let previous = null;
      for (const row of rows) {
        const origin = origins.get(row.originReportId);
        const key = JSON.stringify([row.rowVersion, origin?.title, origin?.state]);
        const saved = existing.get(row.id);
        if (keepForms && row.rowVersion && saved?.dataset.version === key) {
          existing.delete(row.id);
          previous = saved;
          continue;
        }
        const item = group(
          'panel',
          el('h2', row.title),
          el(
            'small',
            (row.kind === 'skill' ? '技能' : '经验') +
              ' · ' +
              status[row.status] +
              ' · ' +
              scopes[row.scope] +
              ' · 第 ' +
              row.version +
              ' 版',
          ),
          el('p', row.body),
        );
        if (row.rationale) item.append(el('p', row.rationale));
        if (row.evidenceRefs?.length) item.append(el('small', '依据 ' + row.evidenceRefs.join('、')));
        if (row.retireHint) item.append(el('p', '停用建议 · ' + row.retireHint));
        if (row.reviewNote) item.append(el('p', '审批记录 · ' + row.reviewNote));
        item.dataset.id = row.id;
        item.dataset.version = key;
        body.insertBefore(item, previous ? previous.nextSibling : body.firstChild);
        previous = item;
        if (origin) {
          const suffix = origin.state === 'archived' ? '（已归档）' : '';
          item.append(el('small', '来源报告 · ' + origin.title + suffix, 'learning-origin'));
        }
        if (
          !canManage || row.projectId !== space.projectId ||
          (row.scope === 'platform' && !space.allowedActions.includes('approve_platform_learning')) ||
          !['approved', 'proposed'].includes(row.status)
        ) continue;
        const canEdit = origin && origin.state !== 'archived';
        if (!canEdit && row.status === 'proposed') continue;
        const title = field('text', '沉淀标题', row.title),
          description = field('text', '沉淀说明', row.description || '');
        const text = el('textarea');
        text.setAttribute('aria-label', '可复用正文');
        text.value = row.body;
        const audience = choice(
          '用于',
          [
            ['writing', '编写'],
            ['review', '校审'],
            ['both', '编写与校审'],
          ],
          row.audience,
        );
        const note = field('text', '审批备注');
        note.placeholder = '审批备注';
        const decide = async (decision, params = {}) => {
          await api('/api/doc-report-learnings/' + code(row.id) + '/decide', 'POST', {
            decision,
            rowVersion: row.rowVersion,
            note: note.value,
            ...params,
          });
          await load(body, box);
        };
        const edits = () => ({
          title: title.value,
          description: description.value,
          body: text.value,
          audience: audience.value,
        });
        const form = el('details');
        form.append(el('summary', row.status === 'proposed' ? '审批候选' : '管理已启用版本'));
        if (canEdit) form.append(title, description, text, audience);
        form.append(note);
        item.append(form);
        if (row.status === 'approved') {
          if (canEdit) form.append(button('另起修订候选', () => decide('revise', edits())));
          form.append(button('确认停用此版本', () => decide('retire')));
          continue;
        }
        const entries = [
          ['', '请选择继承范围'],
          ['report', '指定报告'],
          ['project', '整个项目'],
        ];
        if (space.allowedActions.includes('approve_platform_learning'))
          entries.push(['platform', '全平台可见']);
        const scope = choice('继承范围', entries, ''),
          target = choice(
            '继承报告',
            reports.map((r) => [r.id, r.title]),
            row.scopeReportId || row.originReportId,
          );
        const check = field('checkbox', '确认平台共享内容已排除机密资料'),
          confirm = label('确认平台共享内容已排除机密资料', check);
        scope.onchange = () => {
          target.hidden = scope.value !== 'report';
          confirm.hidden = scope.value !== 'platform';
          check.checked = false;
        };
        scope.onchange();
        form.append(
          scope,
          target,
          confirm,
          button('确认批准并启用', () => {
            if (!scope.value) throw new Error('请选择此版本的继承范围。');
            if (scope.value === 'platform' && !check.checked)
              throw new Error('请核对全平台可见的内容并确认。');
            return decide('approve', {
              ...edits(),
              scope: scope.value,
              scopeReportId: target.value,
              confirmNoConfidentialData: check.checked,
            });
          }),
          button('拒绝此候选', () => decide('reject')),
        );
      }
      for (const stale of existing.values()) stale.remove();
    }, isCurrent);
  }
  function releasePanels(data, version, space, isCurrent) {
    const list = learningPanel(space, data.report.id, isCurrent);
    const pending = new Set();
    const entries = new Map();
    let loading = false, timer, controls;
    const path = reportPath(data.report.id);
    const history = panel('正式版复盘', async (body, box) => {
      if (loading || !box.isConnected || !isCurrent()) return;
      clearTimeout(timer);
      loading = true;
      try {
        await update(body, box);
        if (pending.size && box.isConnected && isCurrent())
          timer = setTimeout(() => history.refresh().catch(history.onError), 700);
      } finally {
        loading = false;
      }
    }, isCurrent);
    async function update(body, box) {
      const current = () => box.isConnected && isCurrent();
      const rows = (await api(path + '/rsi-runs')).filter((r) => r.releaseLabel === version.label);
      if (!current()) return;
      let active = false, completed = false;
      for (const row of rows) {
        if (['queued', 'running'].includes(row.status)) {
          pending.add(row.id);
          active = true;
        } else if (pending.delete(row.id) && row.status === 'proposed') completed = true;
      }
      if (completed && list.box.open) list.refresh(true).catch(list.onError);
      if (data.allowedActions.includes('rsi') && !active && !controls) {
        const catalog = await api('/api/assistant/models');
        if (!current()) return;
        const model = choice('复盘模型', [
          ['', '使用默认模型'],
          ...(catalog.models || []).map((m) => [m.id, m.name || m.id]),
        ], '');
        controls = el('div');
        controls.append(
          model,
          button('为 ' + version.label + ' 生成复盘候选', async () => {
            const { run } = await api(path + '/releases/' + code(version.label) + '/rsi', 'POST', { model: model.value });
            pending.add(run.id);
            await history.refresh();
          }),
        );
        body.prepend(controls);
      }
      if (controls) controls.hidden = active;
      let previous = controls;
      for (const row of rows) {
        const state = { queued: '排队中', running: '生成中', proposed: '候选生成完成', failed: '生成失败' }[
          row.status
        ];
        const summary = row.releaseLabel + ' · 第 ' + row.attempt + ' 次 · ' + state;
        let entry = entries.get(row.id);
        if (!entry) {
          entry = el('div');
          entry.append(el('p'));
          const evidence = el('details');
          evidence.append(el('summary', '查看本轮依据'));
          for (const v of row.evidence || []) evidence.append(el('small', v.ref), el('pre', v.text));
          entry.append(evidence);
          body.insertBefore(entry, previous ? previous.nextSibling : body.firstChild);
          entries.set(row.id, entry);
        }
        previous = entry;
        if (entry.firstChild.textContent === summary) continue;
        entry.firstChild.textContent = summary;
        if (row.error)
          entry.append(
            el(
              'p',
              {
                material_overlap: '候选与过程资料大段重复。',
                invalid_rsi_output: '模型输出未通过候选校验。',
                ai_expired: '任务已超时。',
                ai_access_changed: '管理员权限或项目状态已变化。',
              }[row.error] || '复盘未完成，请核对配置后重试。',
            ),
          );
      }
    }
    return [history.box, list.box];
  }
  return { learnings: (space, id = '') => learningPanel(space, id, () => true).box, releasePanels };
};
