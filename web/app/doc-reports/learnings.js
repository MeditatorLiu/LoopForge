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
  function panel(name, load) {
    const box = el('details', undefined, 'panel'),
      body = el('div');
    box.append(el('summary', name), body);
    box.ontoggle = () => {
      if (box.open) load(body, box).catch(showError);
    };
    return box;
  }
  const status = { proposed: '待审批', approved: '已启用', rejected: '已拒绝', retired: '已停用' };
  const scopes = { report: '指定报告', project: '整个项目', platform: '全平台' };
  function learnings(space, reportId = '') {
    const base = spacePath(space.projectId);
    return panel(reportId ? '经验与技能' : '项目经验与技能', async function load(body, box) {
      const query = new URLSearchParams({ includePlatform: '1' });
      if (reportId) query.set('reportId', reportId);
      const rows = await api(base + '/learnings?' + query);
      if (!box.isConnected || !box.open) return;
      body.replaceChildren();
      if (!rows.length) {
        body.append(el('p', '暂无经验或技能。'));
        return;
      }
      const canManage = space.allowedActions.includes('learning_decision');
      const reports = canManage ? await api(base + '/reports') : [];
      const origins = new Map(reports.map((r) => [r.id, r]));
      for (const row of rows) {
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
        body.append(item);
        const origin = origins.get(row.originReportId);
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
    });
  }
  function release(data, version) {
    const path = reportPath(data.report.id);
    return panel('正式版复盘', async function load(body, box) {
      const rows = (await api(path + '/rsi-runs')).filter((r) => r.releaseLabel === version.label);
      if (!box.open || !box.isConnected) return;
      body.replaceChildren();
      const active = rows.some((r) => ['queued', 'running'].includes(r.status));
      if (data.allowedActions.includes('rsi') && !active) {
        const catalog = await api('/api/assistant/models');
        const model = choice('复盘模型', [
          ['', '使用默认模型'],
          ...(catalog.models || []).map((m) => [m.id, m.name || m.id]),
        ], '');
        body.append(
          model,
          button('为 ' + version.label + ' 生成复盘候选', async () => {
            await api(path + '/releases/' + code(version.label) + '/rsi', 'POST', { model: model.value });
            await load(body, box);
          }),
        );
      }
      for (const row of rows) {
        const state = { queued: '排队中', running: '生成中', proposed: '候选生成完成', failed: '生成失败' }[
          row.status
        ];
        body.append(el('p', row.releaseLabel + ' · 第 ' + row.attempt + ' 次 · ' + state));
        if (row.error)
          body.append(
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
        const evidence = el('details');
        evidence.append(el('summary', '查看本轮依据'));
        for (const v of row.evidence || []) evidence.append(el('small', v.ref), el('pre', v.text));
        body.append(evidence);
      }
      if (active)
        setTimeout(() => {
          if (box.open && box.isConnected) load(body, box).catch(showError);
        }, 700);
    });
  }
  return { learnings, release };
};
