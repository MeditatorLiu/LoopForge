'use strict';
window.docReportAIUI = function ({
  api,
  el,
  group,
  button,
  field,
  label,
  code,
  spacePath,
  reportPath,
  showError,
}) {
  function select(name, options) {
    const n = el('select');
    n.setAttribute('aria-label', name);
    for (const [v, t] of options) {
      const o = el('option', t);
      o.value = v;
      n.append(o);
    }
    return n;
  }
  function panel(name, load) {
    const d = el('details', undefined, 'panel'),
      body = el('div');
    d.append(el('summary', name), body);
    d.ontoggle = async () => {
      if (d.open)
        try {
          await load(body, d);
        } catch (e) {
          showError(e);
        }
    };
    return d;
  }
  function knowledge(space, data) {
    const rid = data?.report.id || '',
      path = spacePath(space.projectId) + '/knowledge';
    return panel('知识库绑定', async function load(body) {
      const rows = await api(path + (rid ? '?reportId=' + code(rid) : ''));
      body.replaceChildren();
      for (const r of rows) {
        const state = {
          active: '已启用',
          pending_approval: '待批准',
          revoked: '已撤销',
          suspended: '已暂停',
        }[r.status];
        const item = group(
          'panel',
          el('strong', r.connectorId),
          el('p', (r.sharing === 'personal' ? '个人绑定' : '项目共享') + ' · ' + state),
          el('small', r.mode === 'all' ? '全部来源' : r.sources.join('、')),
        );
        const url = '/api/doc-report-knowledge/' + code(r.id);
        if (space.allowedActions.includes('approve_binding') && r.status === 'pending_approval')
          item.append(
            button('批准共享', async () => {
              await api(url + '/approve', 'POST', { rowVersion: r.rowVersion });
              await load(body);
            }),
          );
        if (
          r.status !== 'revoked' &&
          space.allowedActions.includes('revoke_binding') &&
          (r.ownerUserId === space.actorId || (space.caps.admin && r.sharing === 'project'))
        )
          item.append(
            button('撤销绑定', async () => {
              await api(url, 'DELETE');
              await load(body);
            }),
          );
        body.append(item);
      }
      if (!rows.length) body.append(el('p', '当前范围暂无知识绑定。'));
      if (!(data?.allowedActions || space.allowedActions).includes('bind')) return;
      const connectors = (await api('/api/knowledge/connectors')).filter((c) => c.enabled);
      if (!connectors.length) {
        body.append(el('p', '先在个人知识库配置中启用连接器，即可在这里绑定。'));
        return;
      }
      const conn = select(
          '知识连接器',
          connectors.map((c) => [c.id, c.name]),
        ),
        scope = select('知识来源范围', [
          ['all', '个人全部来源'],
          ['allowlist', '指定来源'],
        ]),
        sharing = select('知识共享范围', [
          ['personal', '仅本人检索'],
          ...(space.settings.allowSharedKnowledge ? [['project', '项目共享，需管理员批准']] : []),
        ]),
        choices = group('row');
      let generation = 0;
      async function sources() {
        const ticket = ++generation;
        choices.replaceChildren();
        if (sharing.value === 'project') scope.value = 'allowlist';
        if (scope.value === 'all') return;
        const list = await api('/api/knowledge/connectors/' + code(conn.value) + '/sources');
        if (ticket !== generation) return;
        for (const s of list) {
          const box = field('checkbox', s.name || s.id);
          box.value = s.id;
          choices.append(label(s.name || s.id, box));
        }
      }
      for (const n of [conn, scope, sharing]) n.onchange = () => sources().catch(showError);
      body.append(
        conn,
        sharing,
        scope,
        choices,
        button('保存知识绑定', async () => {
          const picked = [...choices.querySelectorAll('input:checked')].map((n) => n.value);
          if (scope.value === 'allowlist' && !picked.length) throw new Error('请至少选择一个来源。');
          await api(path, 'POST', {
            reportId: rid,
            connectorId: conn.value,
            mode: scope.value,
            sharing: sharing.value,
            sources: picked,
          });
          await load(body);
        }),
      );
    });
  }
  function suggestions(data, space, section, save, refresh) {
    const path = reportPath(data.report.id);
    return panel('AI 写作与校审', async function load(body, box) {
      body.replaceChildren();
      const list = el('div');
      body.append(list);
      const rows = await api(path + '/ai/suggestions');
      const history = data.allowedActions.includes('review') || rows.some((s) => s.kind === 'review')
        ? await api(path + '/revisions') : null;
      const revisionLabels = new Map((history?.revisions || []).map((r) => [r.id, r.label]));
      const states = {
        queued: '已排队',
        running: '生成中',
        pending: '待确认',
        accepted: '已采纳',
        dismissed: '已放弃',
        failed: '生成失败',
      };
      const errors = {
        ai_expired: '任务已超时，可重新生成。',
        invalid_ai_output: '模型未返回有效结构，可重新生成。',
        ai_access_changed: '项目分工或知识授权已变化。',
        ai_failed: '生成失败，请检查模型配置后重试。',
      };
      async function display(s, item) {
        if (!box.isConnected || !box.open) return;
        item.replaceChildren(
          el('strong', (s.kind === 'write' ? '写作建议' : '校审建议') + ' · ' + states[s.status]),
        );
        if (s.kind === 'review' && s.revisionRef) {
          const version = el('a', '校审依据 · ' + (revisionLabels.get(s.revisionRef) || s.revisionRef));
          version.href = '#/r/' + code(data.report.id) + '/v/' + code(s.revisionRef);
          item.append(version);
        }
        if (s.error) item.append(el('p', errors[s.error] || '任务未完成。'));
        if (['running', 'queued'].includes(s.status)) {
          setTimeout(async () => {
            if (!item.isConnected || !box.open) return;
            try {
              await display(await api('/api/doc-report-suggestions/' + code(s.id)), item);
            } catch (e) {
              showError(e);
            }
          }, 550);
          return;
        }
        const out = s.output || {},
          own =
            s.requestedBy === data.actorId &&
            data.allowedActions.includes('decide') &&
            data.allowedActions.includes(s.kind) &&
            s.status === 'pending';
        if (out.summary || out.notes) item.append(el('p', out.summary || out.notes));
        const decide = async (payload) => {
          const main = box.closest('main');
          main.inert = true;
          try {
            await save();
            await api('/api/doc-report-suggestions/' + code(s.id) + '/decide', 'POST', payload);
            await refresh();
          } catch (e) {
            if (e.code === 'section_conflict')
              throw new Error('正文已有新版。请复制要保留的建议文字，再重新生成。');
            throw e;
          } finally {
            main.inert = false;
          }
        };
        if (s.kind === 'write' && out.text) {
          const old = data.sections.find((v) => v.sectionId === s.sectionId);
          item.append(
            group(
              'version-diff',
              group('panel', el('strong', '当前正文'), el('pre', old?.body || '')),
              group('panel', el('strong', 'AI 建议'), el('pre', out.text)),
            ),
          );
          if (own) {
            const input = el('textarea');
            input.setAttribute('aria-label', '待采纳正文');
            input.value = out.text;
            const placement = select('写入方式', [
              ['replace_section', '替换本章正文'],
              ['append', '追加到本章末尾'],
            ]);
            item.append(
              input,
              placement,
              button('确认写入正文', () =>
                decide({
                  decision: 'accept',
                  finalText: input.value,
                  baseVersion: s.baseSectionVersion,
                  placement: placement.value,
                }),
              ),
            );
          }
        }
        if (s.kind === 'review' && out.comments) {
          const fields = [];
          for (const c of out.comments) {
            const check = field('checkbox', '选择校审意见 ' + (fields.length + 1)),
              input = el('textarea');
            input.setAttribute('aria-label', '校审建议正文');
            input.value = c.body;
            check.disabled = input.readOnly = !own;
            item.append(label(c.quote || '章节意见', check), input);
            fields.push([check, input]);
          }
          if (own && fields.length) {
            const publish = button('确认创建所选评论', () => {
              const indexes = fields.flatMap(([c], i) => (c.checked ? [i] : []));
              return decide({
                decision: 'accept',
                commentIndexes: indexes,
                commentEdits: Object.fromEntries(indexes.map((i) => [i, fields[i][1].value])),
              });
            });
            publish.disabled = true;
            for (const [check] of fields) {
              check.onchange = () => { publish.disabled = !fields.some(([c]) => c.checked); };
            }
            item.append(publish);
          }
        }
        for (const source of s.sources || [])
          item.append(el('small', source.marker + ' · ' + source.title + ' '));
        if (own) {
          const reason = field('text', '放弃原因');
          reason.placeholder = '放弃原因（可选）';
          item.append(
            reason,
            button('放弃建议', () => decide({ decision: 'dismiss', reason: reason.value })),
          );
        }
      }
      for (const s of rows) {
        const item = group('panel');
        list.append(item);
        await display(s, item);
      }
      const actions = data.allowedActions.filter((v) => v === 'write' || v === 'review');
      if (!actions.length) return;
      const catalog = await api('/api/assistant/models'),
        models = select('报告模型', [
          ['', '使用账户默认模型'],
          ...(catalog.models || []).map((m) => [m.id, m.name || m.id]),
        ]);
      const mode = select('写作方式', [
          ['draft', '起草'],
          ['expand', '扩写'],
          ['rewrite', '改写'],
          ['summarize', '摘要'],
        ]),
        instruction = el('textarea');
      instruction.className = 'feedback';
      instruction.setAttribute('aria-label', '给 AI 的要求');
      const kb = field('checkbox', '引用已绑定知识库'),
        materials = group('row');
      for (const m of await api(spacePath(space.projectId) + '/materials?reportId=' + code(data.report.id))) {
        if (m.textStatus === 'unsupported') continue;
        const input = field('checkbox', '引用资料 ' + m.name);
        input.value = m.id;
        materials.append(label(m.name, input));
      }
      body.append(models, instruction, label('引用已绑定知识库（生成的建议对项目成员可见）', kb), materials);
      const launch = async (kind, params) => {
        await save();
        const out = await api(path + '/ai/' + kind, 'POST', {
          ...params,
          model: models.value,
          useKnowledge: kb.checked,
          materialIds: [...materials.querySelectorAll('input:checked')].map((v) => v.value),
        });
        const item = group('panel');
        list.prepend(item);
        await display(out.suggestion, item);
      };
      if (actions.includes('write'))
        body.append(
          mode,
          button('生成写作建议', () =>
            launch('write', {
              sectionId: section.sectionId,
              mode: mode.value,
              instruction: instruction.value,
            }),
          ),
        );
      if (actions.includes('review')) {
        const ref = select(
          '校审版本',
          [...history.revisions, ...history.releases].map((v) => [v.id, v.label]),
        );
        body.append(
          ref,
          button('生成校审建议', () =>
            launch('review', { revisionRef: ref.value, focus: instruction.value }),
          ),
        );
      }
    });
  }
  return { knowledge, suggestions };
};
