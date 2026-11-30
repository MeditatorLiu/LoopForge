'use strict';

window.docReportReviewUI = function ({
  api,
  el,
  group,
  button,
  field,
  label,
  link,
  code,
  spacePath,
  reportPath,
  showError,
  createPanel,
  learning,
}) {
  function select(title, entries) {
    const n = el('select');
    n.setAttribute('aria-label', title);
    for (const [value, text] of entries) {
      const o = el('option', text);
      o.value = value;
      n.append(o);
    }
    return n;
  }
  function releases(space, empty) {
    return select('正式版来源', [
      ['', empty],
      ...(space.releases || []).map((r) => [r.id, r.title + ' · ' + r.label]),
    ]);
  }
  function panel(title, load) {
    const box = el('details', undefined, 'panel'),
      body = el('div');
    box.append(el('summary', title), body);
    box.ontoggle = async () => {
      if (box.open) {
        try {
          await load(body);
        } catch (e) {
          showError(e);
        }
      }
    };
    return box;
  }
  function downloads(path, ref) {
    const base = path + '/revisions/' + code(ref) + '/export?format=';
    return group('row', link('下载 Markdown', base + 'md'), link('下载打印版 HTML', base + 'html'));
  }
  function controls(data, space, update) {
    const allowed = data.allowedActions,
      ui = group('row');
    const keys = new Map();
    let syncOpenComments;
    function transition(op, args = {}) {
      const payload = {
        expectedStateVersion: data.report.stateVersion,
        ...args,
      };
      const signature = op + JSON.stringify(payload);
      if (!keys.has(signature)) keys.set(signature, crypto.randomUUID());
      return update('POST', '/actions/' + op, {
        ...payload,
        idempotencyKey: keys.get(signature),
      });
    }
    for (const [op, name] of [
      ['withdraw', '撤回送审'],
      ['claim', '认领校审'],
      ['unclaim', '交接校审'],
      ['revise', '继续编写'],
    ]) {
      if (allowed.includes(op)) ui.append(button(name, () => transition(op)));
    }
    if (allowed.includes('return')) {
      const feedback = el('textarea');
      feedback.rows = 2;
      feedback.className = 'feedback';
      feedback.setAttribute('aria-label', '校审意见');
      feedback.placeholder = '校审意见';
      ui.append(
        feedback,
        button('退回编写', () => transition('return', { summary: feedback.value })),
        button('完成校审', () => transition('complete_review', { summary: feedback.value }), 'primary'),
      );
    }
    if (allowed.includes('release')) {
      const form = el('details'),
        title = el('summary', '正式定稿');
      const major = data.report.releaseMajor,
        minor = data.report.releaseMinor;
      const choices = [['major', '大版本 v' + (major + 1)]];
      if (major > 0) choices.push(['minor', '小版本 v' + major + '.' + (minor + 1)]);
      const bump = select('发版方式', choices),
        ack = field('checkbox', '确认按当前稿定稿');
      const count = el('span', String(data.openComments));
      const summary = el('p');
      summary.append('定稿来源 ' + data.latestRevision.label + ' · 未解决评论 ', count, ' 条');
      syncOpenComments = (open, edited) => {
        if (edited || open !== data.openComments || ack.disabled) {
          data.openComments = open;
          count.textContent = String(open);
          ack.checked = false;
          ack.disabled = false;
        }
      };
      form.append(
        title,
        summary,
        bump,
      );
      form.append(
        group(
          'row',
          label(
            data.report.state === 'returned'
              ? '已核对退回意见，无需再次校审，按当前稿定稿'
              : '已核对校审结果和剩余评论，按当前稿定稿',
            ack,
          ),
          button(
            '确认定稿',
            async () => {
              if (!ack.checked) throw new Error('请先确认已核对当前稿。');
              try {
                await transition('release', {
                  bump: bump.value,
                  expectedRevisionId: data.report.latestRevisionId,
                  acknowledgeOpenComments: ack.checked,
                  expectedOpenComments: data.openComments,
                });
              } catch (err) {
                if (err.code === 'comment_count_changed') {
                  ack.checked = false;
                  ack.disabled = true;
                }
                throw err;
              }
            },
            'primary',
          ),
        ),
      );
      ui.append(form);
    }
    if (allowed.includes('start_draft')) {
      const source = releases(space, '本报告最新正式版');
      ui.append(
        source,
        button('开启下一版草稿', () => transition('start_draft', { seedReleaseId: source.value })),
      );
    }
    if (allowed.includes('archive') || allowed.includes('unarchive')) {
      const archived = data.report.state === 'archived';
      const box = el('details');
      box.append(
        el('summary', '归档管理'),
        button(archived ? '恢复报告' : '归档报告', () => transition(archived ? 'unarchive' : 'archive')),
      );
      ui.append(box);
    }
    if (data.openRound?.summary) ui.append(el('p', '校审意见 · ' + data.openRound.summary));
    if (data.report.latestReleaseId)
      ui.append(
        link(
          '查看正式版 ' + data.releases[0].label,
          '#/r/' + code(data.report.id) + '/v/' + code(data.releases[0].label),
        ),
      );
    return { ui, syncOpenComments };
  }
  function comments(data, path, section, syncOpenComments) {
    let latest = 0;
    async function load(body, edited = false) {
      const request = ++latest;
      const rows = await api(path + '/comments');
      if (request !== latest || !body.isConnected) return;
      syncOpenComments?.(rows.filter((r) => r.status === 'open').length, edited);
      body.replaceChildren();
      for (const r of rows) {
        const item = group(
          'panel',
          el('small', (r.status === 'open' ? '待处理' : '已解决') + ' · #' + r.authorId),
          el('p', r.body),
        );
        if (r.quote) item.append(el('blockquote', r.quote));
        if (r.sectionId) {
          const section = data.sections.find((s) => s.sectionId === r.sectionId);
          if (section) item.prepend(el('strong', section.heading));
        }
        if (r.parentId) {
          const parent = rows.find((c) => c.id === r.parentId);
          if (parent) item.append(el('small', '回复 · ' + parent.body));
        }
        if (data.allowedActions.includes('comment')) {
          const reply = el('details'),
            input = el('textarea');
          input.setAttribute('aria-label', '回复正文');
          reply.append(
            el('summary', '回复评论'),
            input,
            button('提交回复', async () => {
              await api(path + '/comments', 'POST', {
                body: input.value,
                parentId: r.id,
                sectionId: r.sectionId,
                revisionRef: r.revisionId || 'draft',
              });
              await load(body, true);
            }),
          );
          item.append(reply);
        }
        if (
          data.allowedActions.includes('comment_status') &&
          (data.caps.admin ||
            data.caps.assignedWriter ||
            data.caps.assignedReviewer ||
            r.authorId === data.actorId)
        ) {
          item.append(
            button(r.status === 'open' ? '标为已解决' : '重新打开', async () => {
              await api('/api/doc-report-comments/' + code(r.id) + '/status', 'POST', {
                status: r.status === 'open' ? 'resolved' : 'open',
                rowVersion: r.rowVersion,
              });
              await load(body, true);
            }),
          );
        }
        body.append(item);
      }
      if (!rows.length) body.append(el('p', '暂无评论。'));
      if (data.allowedActions.includes('comment')) {
        const input = el('textarea');
        input.className = 'feedback';
        input.setAttribute('aria-label', '评论正文');
        body.append(
          input,
          button('添加章节评论', async () => {
            await api(path + '/comments', 'POST', {
              body: input.value,
              sectionId: section.sectionId,
            });
            await load(body, true);
          }),
        );
      }
    }
    return panel('评论', load);
  }
  function materials(space, data) {
    const rid = data?.report.id || '',
      path = spacePath(space.projectId) + '/materials',
      actions = data?.allowedActions || space.allowedActions;
    async function load(body) {
      const rows = await api(path + (rid ? '?reportId=' + code(rid) : ''));
      body.replaceChildren();
      for (const m of rows) {
        const url = '/api/doc-report-materials/' + code(m.id);
        const row = group(
          'row',
          link(m.name, url + '/content'),
          el('small', (m.reportId ? '报告资料' : '项目资料') + ' · ' + m.size + ' 字节'),
        );
        if (m.textStatus === 'unsupported') row.append(el('small', '可下载原件，暂不支持提取正文'));
        else
          row.append(
            link(
              m.textStatus === 'truncated' ? '下载提取文本（截断）' : '下载提取文本',
              url + '/content?format=text',
            ),
          );
        if (actions.includes('delete_material') && (space.caps.admin || space.actorId === m.uploadedBy)) {
          const action = el('details');
          action.append(
            el('summary', '移除资料'),
            button('确认移除', async () => {
              await api(url, 'DELETE');
              await load(body);
            }),
          );
          if (space.caps.admin && space.caps.interactive)
            action.append(
              button('永久清除文件内容', async () => {
                await api(url + '?purge=1', 'DELETE');
                await load(body);
              }),
            );
          row.append(action);
        }
        body.append(row);
      }
      if (!rows.length) body.append(el('p', '暂无共享资料。'));
      if (actions.includes('upload')) {
        const f = field('file', '选择资料文件');
        body.append(
          group(
            'row',
            f,
            button('上传共享资料', async () => {
              if (!f.files.length) throw new Error('请选择文件。');
              const form = new FormData();
              form.set('file', f.files[0]);
              if (rid) form.set('reportId', rid);
              await api(path, 'POST', form);
              await load(body);
            }),
          ),
        );
      }
    }
    return panel('过程资料', load);
  }
  function diffSide(version, lines, change) {
    const passage = el('ul', undefined, 'report-diff-lines');
    passage.setAttribute('aria-label', version + ' 对比行');
    for (const [kind, text] of lines) {
      if (kind !== 'ctx' && kind !== change) continue;
      const line = el('li');
      if (kind === change) {
        line.className = 'report-diff-' + kind;
        line.append(el('b', kind === 'add' ? '新增行：' : '删除行：'));
      }
      line.append(text);
      passage.append(line);
    }
    return group('panel', el('strong', version), passage);
  }
  function history(data, path) {
    return panel('版本与对比', async (body) => {
      const h = await api(path + '/revisions');
      const refs = [
        ['draft', '当前草稿'],
        ...(h.releases || []).map((r) => [r.label, '正式版 ' + r.label]),
        ...(h.revisions || []).map((r) => [
          r.label,
          (r.kind === 'submission' ? '送审稿 ' : '校审修订 ') + r.label,
        ]),
      ];
      body.replaceChildren();
      for (const [ref, text] of refs)
        body.append(
          group('row', link(text, '#/r/' + code(data.report.id) + '/v/' + code(ref)), downloads(path, ref)),
        );
      if (refs.length > 1) {
        const from = select('对比起点', refs),
          to = select('对比终点', refs),
          out = el('div');
        from.selectedIndex = 1;
        body.append(
          group(
            'row',
            from,
            to,
            button('对比版本', async () => {
              const diff = await api(path + '/diff?from=' + code(from.value) + '&to=' + code(to.value));
              out.replaceChildren();
              if (diff.files?.length) out.append(el('p', '仅显示有变化的行及附近内容，完整正文请打开版本。'));
              for (const f of diff.files || []) {
                out.append(
                  el('h3', f.assetName),
                  group(
                    'version-diff',
                    diffSide(diff.from, f.lines, 'del'),
                    diffSide(diff.to, f.lines, 'add'),
                  ),
                );
              }
              for (const m of diff.moved || [])
                out.append(el('p', m.heading + ' · 第 ' + m.from + ' 节 → 第 ' + m.to + ' 节'));
              if (!diff.files?.length && !diff.moved?.length) out.append(el('p', '两个版本的章节内容一致。'));
            }),
          ),
          out,
        );
      }
    });
  }
  async function viewer(id, ref, isCurrent, root, crumb) {
    const path = reportPath(id),
      s = await api(path + '/revisions/' + code(ref) + '?render=1');
    if (!isCurrent()) return;
    crumb.replaceChildren(link('返回报告', '#/r/' + code(id)));
    root.replaceChildren(
      el('h1', s.title),
      el('p', (s.released ? '正式版本 ' : '过程版本 ') + s.label),
    );
    if (s.released) {
      const credits = el('dl', undefined, 'release-credits');
      const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'long', timeStyle: 'long' });
      const time = el('time', date.format(new Date(s.createdAt)));
      time.dateTime = s.createdAt;
      const published = el('dd');
      published.append(time);
      credits.append(
        el('dt', '编写人'), el('dd', s.writers || '未记录'),
        el('dt', '校审人'), el('dd', s.reviewers || '未记录'),
        el('dt', '发布时间'), published,
      );
      root.append(credits);
    }
    const files = downloads(path, ref);
    if (s.released) {
      if (s.wordExportAvailable)
        files.append(link('下载可编辑 Word', path + '/revisions/' + code(ref) + '/export?format=docx'));
      else files.append(el('small', '此服务器的 Word 转换器不可用。'));
    }
    root.append(files);
    const [data, space] = await Promise.all([api(path), api(spacePath(s.projectId))]);
    if (!isCurrent()) return;
    root.append(history(data, path));
    if (s.released) {
      root.append(...learning.releasePanels(data, s, space, isCurrent));
      const source = data.releases.find((r) => r.label === s.label);
      if (source && data.allowedActions.includes('start_draft')) {
        const key = crypto.randomUUID();
        root.append(
          button('以此版本开启下一版草稿', async () => {
            await api(path + '/actions/start_draft', 'POST', {
              seedReleaseId: source.id,
              expectedStateVersion: data.report.stateVersion,
              idempotencyKey: key,
            });
            location.hash = '#/r/' + code(id);
          }),
        );
      }
      if (source && space.allowedActions.includes('create')) {
        const form = el('details');
        form.append(el('summary', '以此版本衍生新报告'), createPanel(space, source.id));
        root.append(form);
      }
    }
    s.sections.forEach((sec, i) => {
      const article = el('article');
      article.innerHTML = s.rendered[i];
      if (s.released) {
        for (const table of article.querySelectorAll('table')) {
          const scroll = group('release-table-scroll');
          scroll.tabIndex = 0;
          scroll.setAttribute('role', 'region');
          scroll.setAttribute('aria-label', sec.heading + '表格');
          table.before(scroll);
          scroll.append(table);
        }
      }
      const refs = (s.released ? [] : s.sources?.[sec.id] || []).map((v) => el('p', v.title + ' · ' + v.marker));
      root.append(group('panel', el('h2', sec.heading), article, ...refs));
    });
    if (s.released && s.references?.length) {
      const list = el('ol', undefined, 'release-references');
      for (const label of s.references) {
        const source = el('li', label);
        source.tabIndex = -1;
        list.append(source);
      }
      root.append(group('panel', el('h2', '参考来源'), list));
      for (const marker of root.querySelectorAll('article button[data-source-number]')) {
        marker.onclick = () => list.children[Number(marker.dataset.sourceNumber) - 1]?.focus();
      }
    }
  }
  return { controls, materials, comments, history, viewer, releases };
};
