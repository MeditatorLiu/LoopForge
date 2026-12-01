'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  const main = $('workspace');
  const code = encodeURIComponent;
  // Explicitly support self-hosted HTTP: only randomUUID requires a secure
  // origin; getRandomValues is available on ordinary HTTP in modern browsers.
  function newUUID() {
    const webCrypto = globalThis.crypto;
    if (typeof webCrypto?.randomUUID === 'function') return webCrypto.randomUUID();
    if (typeof webCrypto?.getRandomValues !== 'function')
      throw new Error('当前浏览器不支持生成安全编号。请使用新版浏览器后重试。');
    const bytes = webCrypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
    return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
  }
  const spacePath = (id) => '/api/doc-report-spaces/' + code(id);
  const reportPath = (id) => '/api/doc-reports/' + code(id);
  const stateName = {
    drafting: '编写中',
    in_review: '校审中',
    reviewed: '校审完成',
    returned: '已退回',
    released: '已定稿',
    archived: '已归档',
  };
  const messages = {
    ai_disabled: '此空间已关闭 AI。',
    rsi_active: '此正式版本已有复盘任务在执行。',
    rsi_budget_exceeded: '项目的本日或本月复盘额度已用尽。',
    learning_conflict: '候选版本已变化，请重新打开核对。',
    confirm_learning_scope: '请选择继承范围和适用场景。',
    confirm_public_learning: '请确认平台共享内容可以公开。',
    invalid_learning: '请核对候选的标题、正文和适用场景。',
    material_overlap: '候选与过程资料大段重复，请改写为通用方法。',
    auth_required_off: '报告空间需要管理员开启登录鉴权。',
    authentication_required: '请返回工作台登录。',
    not_found: '找不到报告，或你尚未加入此项目。',
    forbidden: '当前账号没有此操作权限。',
    participants_required: '请至少指定一名编写人和一名校审人。',
    invalid_participant: '请从已授权的项目成员中选择。',
    empty_submission: '请先填写至少一个章节。',
    empty_heading: '请填写每个章节的标题。',
    eligible_reviewer_required: '请分配另一位校审人，或由管理员开启允许自审。',
    structure_conflict: '章节顺序已变化，请刷新后重试。',
    state_conflict: '报告状态已变化，请刷新后重试。',
    space_conflict: '空间设置已变化，请刷新后重试。',
    comment_count_changed: '未解决评论数量已变化。请重新展开评论或刷新页面，核对后再确认定稿。',
    acknowledgement_required: '请确认已核对退回意见和未解决评论。',
    return_feedback_required: '请填写退回意见或在本轮留下评论。',
    project_quota_exceeded: '项目资料容量已满。',
    file_too_large: '文件超过单个资料限额。',
    unclaim_required: '请先交接本轮校审，再调整认领人的分工。',
    last_section: '报告至少需要保留一个章节。',
    section_conflict: '章节已有其他修改，请核对后合并。',
    revision_conflict: '送审版本已变化，请刷新后重新核对。',
    comment_conflict: '评论状态已变化，请刷新后确认。',
    project_archived: '项目已归档，当前仅可阅读。',
    project_owner_required: '请先在项目中指定负责人。',
    invalid_title: '请输入 1 至 300 字的报告标题。',
    integrity_error: '版本内容校验失败，请联系项目管理员。',
    text_unsupported: '此文件暂不支持提取正文，可下载原件。',
    invalid_comment: '请填写有效的评论正文。',
    invalid_transition: '报告状态已变化，请刷新后重试。',
    invalid_ai_request: '请核对写作方式、资料和输入长度。',
    ai_busy: '生成任务已满，请稍后再试。',
    ai_daily_limit_exceeded: '项目今日模型额度已用完。',
    ai_credentials_required: '请在个人配置中选择可用模型或绑定执行机器。',
    ai_engine_restricted: '此模型需要使用本人的执行机器。',
    invalid_ai_model: '所选模型不可用。',
    runner_unavailable: '所选执行机器不可用。',
    select_comments: '请至少选择一条校审意见。',
    binding_conflict: '授权范围已变化，请刷新后重新核对。',
    invalid_binding: '请检查知识连接器及来源范围。',
    shared_knowledge_disabled: '共享知识需要管理员开启并批准指定来源。',
    suggestion_decided: '建议状态已变化，请刷新。',
    draft_frozen: '草稿已送审。请保留本地修改。',
  };
  let flush = async () => {},
    hasChanges = () => false,
    activeHash = '',
    deferredHash = '',
    navigation = 0;
  function el(tag, text, cls) {
    const n = document.createElement(tag);
    if (text !== undefined) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  }
  function group(cls, ...children) {
    const n = el('div', undefined, cls);
    n.append(...children);
    return n;
  }
  function notice(text = '') {
    $('notice').textContent = text;
    $('notice').hidden = !text;
  }
  function showError(e) {
    notice(messages[e.code] || (e.code ? '操作未完成，请刷新后核对权限和报告状态。' : e.message));
  }
  function button(text, fn, cls) {
    const n = el('button', text, cls);
    n.type = 'button';
    n.onclick = async () => {
      n.disabled = true;
      notice();
      try {
        await fn();
      } catch (e) {
        showError(e);
      } finally {
        n.disabled = false;
      }
    };
    return n;
  }
  function link(text, hash) {
    const a = el('a', text);
    a.href = hash;
    return a;
  }
  function field(type, title, value = '') {
    const n = el('input');
    n.type = type;
    n.setAttribute('aria-label', title);
    if (type === 'checkbox') n.checked = Boolean(value);
    else n.value = value;
    return n;
  }
  function label(text, control) {
    const n = el('label');
    n.append(control, text);
    return n;
  }
  function badge(state) {
    const n = el('span', stateName[state] || state, 'hui-badge');
    n.dataset.tone =
      {
        in_review: 'info',
        reviewed: 'success',
        returned: 'warn',
        released: 'success',
      }[state] || 'neutral';
    return n;
  }
  async function api(path, method = 'GET', body) {
    const response = await fetch(path, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: body === undefined || body instanceof FormData ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined || body instanceof FormData ? body : JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(data.error || data.code || '请求失败'), data);
    return data;
  }
  const learning = window.docReportLearningUI({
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
  });
  const review = window.docReportReviewUI({
    learning,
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
    newUUID,
  });
  const ai = window.docReportAIUI({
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
  });
  function rolePicker(space, role, selected = []) {
    const box = el('fieldset'),
      inputs = [];
    const title = role === 'writer' ? '编写人' : '校审人';
    box.append(el('legend', title));
    for (const m of space.members) {
      if (!space.roles.some((g) => g.userId === m.userId && g.role === role && !g.stale)) continue;
      const input = field('checkbox', title + ' ' + m.name, selected.includes(m.userId));
      inputs.push([m.userId, input]);
      box.append(label(m.name, input));
    }
    if (!inputs.length) box.append(el('small', '请先在空间设置中授权。'));
    return {
      box,
      values: () => inputs.filter(([, n]) => n.checked).map(([id]) => id),
    };
  }
  function rolePanel(space, reload) {
    const panel = group('panel', el('h2', '空间与角色设置'));
    const self = field('checkbox', '允许提交者自审', space.settings.allowSelfReview);
    const strict = field('checkbox', '退回后必须再次校审', space.settings.releaseRequiresReviewed);
    const aiEnabled = field('checkbox', '启用 AI 建议', space.settings.aiEnabled !== false);
    const shared = field('checkbox', '允许按来源共享知识库', space.settings.allowSharedKnowledge);
    const save = (enabled) =>
      api(spacePath(space.projectId), 'PUT', {
        enabled,
        rowVersion: space.rowVersion,
        settings: {
          ...space.settings,
          aiEnabled: aiEnabled.checked,
          allowSharedKnowledge: shared.checked,
          allowSelfReview: self.checked,
          releaseRequiresReviewed: strict.checked,
        },
      }).then(reload);
    panel.append(
      group(
        'row',
        label('启用 AI 建议', aiEnabled),
        label('允许按来源共享知识库', shared),
        label('允许提交者自审', self),
        label('退回后必须再次校审', strict),
        button(space.enabled ? '保存设置' : '开启报告空间', () => save(true), 'primary'),
      ),
    );
    if (!space.enabled) return panel;
    for (const m of space.members) {
      const grants = space.roles.filter((g) => g.userId === m.userId);
      const row = group('row dr-role-row', el('strong', m.name));
      const inputs = ['writer', 'reviewer'].map((role, i) => {
        const input = field(
          'checkbox',
          m.name + ' ' + ['编写', '校审'][i],
          grants.some((g) => g.role === role),
        );
        row.append(label(['编写', '校审'][i], input));
        return [role, input];
      });
      row.append(
        button('保存分工', async () => {
          await api(spacePath(space.projectId) + '/roles/' + m.userId, 'PUT', {
            roles: inputs.filter(([, n]) => n.checked).map(([r]) => r),
          });
          await reload();
        }),
      );
      panel.append(row);
    }
    const stale = new Set(space.roles.filter((grant) => grant.stale).map((grant) => grant.userId));
    for (const id of stale) {
      panel.append(
        group(
          'row',
          el('small', '已离开项目的成员 #' + id),
          button('清除失效分工', async () => {
            await api(spacePath(space.projectId) + '/roles/' + id, 'PUT', {
              roles: [],
            });
            await reload();
          }),
        ),
      );
    }
    panel.append(button('停用报告空间', () => save(false)));
    return panel;
  }
  function createPanel(space, source = '') {
    const title = field('text', '报告标题');
    title.placeholder = '报告标题';
    title.maxLength = 300;
    const template = el('select');
    template.setAttribute('aria-label', '报告模板');
    for (const [v, t] of [
      ['standard', '标准模板'],
      ['blank', '空白报告'],
    ]) {
      const o = el('option', t);
      o.value = v;
      template.append(o);
    }
    const seed = review.releases(space, '从模板新建');
    seed.value = source;
    const writers = rolePicker(space, 'writer'),
      reviewers = rolePicker(space, 'reviewer');
    return group(
      'panel',
      el('h2', '创建报告'),
      group('row', title, template, seed),
      writers.box,
      reviewers.box,
      button(
        '创建草稿',
        async () => {
          if (!title.value.trim()) throw new Error('请输入报告标题。');
          const d = await api(spacePath(space.projectId) + '/reports', 'POST', {
            title: title.value,
            template: template.value,
            seedReleaseId: seed.value,
            writers: writers.values(),
            reviewers: reviewers.values(),
          });
          location.hash = '#/r/' + code(d.report.id);
        },
        'primary',
      ),
    );
  }
  async function hub(id, ticket, queue = false) {
    const path = spacePath(id),
      space = await api(path);
    const rows = space.enabled ? await api(path + (queue ? '/queue' : '/reports')) : [];
    if (ticket !== navigation) return;
    $('crumb').textContent = space.name;
    const view = group(
      'hub',
      group(
        'dr-heading',
        el('h1', space.name),
        el(
          'p',
          space.enabled
            ? '集中跟进报告编写、校审和正式版本。'
            : '开启报告空间后，就能分配角色并创建第一份报告。',
        ),
      ),
    );
    const reload = () => hub(id, ticket, queue);
    const canConfigure = space.allowedActions.includes('configure');
    if (space.enabled) {
      const allReports = button('报告列表', () => hub(id, ticket, false));
      allReports.setAttribute('aria-pressed', String(!queue));
      const pending = button('待我处理', () => hub(id, ticket, true));
      pending.setAttribute('aria-pressed', String(queue));
      const list = group('panel dr-list', el('h2', '项目报告'), group('dr-switch', allReports, pending));
      if (!rows.length)
        list.append(el('p', queue ? '当前没有待处理报告。' : '项目中还没有报告。', 'dr-empty'));
      for (const r of rows)
        list.append(group('dr-list-row', link(r.title, '#/r/' + code(r.id)), badge(r.state)));
      const primary = group('dr-hub-primary', list);
      if (space.allowedActions.includes('create')) primary.append(createPanel(space));
      const tools = el('aside', undefined, 'dr-hub-tools');
      tools.setAttribute('aria-label', '项目资料与设置');
      const settings = canConfigure ? rolePanel(space, reload) : null;
      const needsRoles = ['writer', 'reviewer'].some(
        (role) => !space.roles.some((g) => g.role === role && !g.stale),
      );
      if (settings && needsRoles) tools.append(settings);
      tools.append(review.materials(space), ai.knowledge(space), learning.learnings(space));
      if (settings && !needsRoles) tools.append(settings);
      view.append(group('dr-hub-grid', primary, tools));
    } else if (canConfigure) view.append(rolePanel(space, reload));
    else view.append(el('p', '报告空间尚未开启，请联系项目管理员。', 'panel dr-empty'));
    main.replaceChildren(view);
  }
  async function projects(ticket) {
    const [auth, all] = await Promise.all([api('/api/auth/current'), api('/api/projects')]);
    if (ticket !== navigation) return;
    if (!auth.authRequired) throw Object.assign(new Error(), { code: 'auth_required_off' });
    const uid = auth.user.id;
    const list = group('panel dr-list', el('h2', '我的项目'));
    const mine = all.filter((p) => p.ownerId === uid || p.members?.some((m) => m.userId === uid));
    if (!mine.length)
      list.append(el('p', '还没有项目。新建一个项目，或请项目管理员邀请你加入。', 'dr-empty'));
    for (const p of mine)
      list.append(
        group(
          'dr-list-row',
          link(p.name, '#/p/' + code(p.id)),
          el('small', p.ownerId === uid ? '项目管理员' : '项目成员'),
        ),
      );
    const create = el('details', undefined, 'panel dr-create');
    create.append(el('summary', '新建项目'));
    const name = field('text', '项目名称');
    name.placeholder = '例如：流域监测季度报告';
    name.maxLength = 100;
    const nameLabel = el('label', '项目名称', 'dr-field');
    nameLabel.append(name);
    const members = el('fieldset');
    members.append(el('legend', '加入项目的成员'));
    const memberHint = el('p', '正在读取成员列表…', 'dr-hint');
    memberHint.setAttribute('role', 'status');
    const search = field('search', '搜索成员');
    search.placeholder = '按姓名或账号搜索';
    search.hidden = true;
    const options = group('dr-member-options');
    const noMatch = el('p', '没有匹配的成员。', 'dr-hint');
    noMatch.hidden = true;
    members.append(memberHint, search, options, noMatch);
    const selection = new Map();
    search.oninput = () => {
      const query = search.value.trim().toLowerCase();
      let matches = 0;
      for (const option of options.children) {
        option.hidden = !option.dataset.search.includes(query);
        if (!option.hidden) matches++;
      }
      noMatch.hidden = matches > 0;
    };
    let loaded = false,
      loading = false;
    create.ontoggle = async () => {
      if (!create.open || loaded || loading) return;
      loading = true;
      if (document.activeElement === create.querySelector('summary')) name.focus();
      memberHint.textContent = '正在读取成员列表…';
      try {
        const users = await api('/api/users');
        for (const u of users.filter((u) => u.id !== uid)) {
          const n = field('checkbox', '项目成员 ' + (u.chineseName || u.loginName));
          const option = label(u.chineseName || u.loginName, n);
          option.dataset.search = [u.chineseName, u.loginName].filter(Boolean).join(' ').toLowerCase();
          options.append(option);
          selection.set(u.id, n);
        }
        loaded = true;
        search.hidden = selection.size === 0;
        memberHint.textContent = selection.size
          ? '可选。创建后，在空间设置中为成员分配编写或校审角色。'
          : '暂无可添加的成员，可以稍后添加。';
      } catch (e) {
        memberHint.textContent = '无法读取成员。请关闭再展开重试。';
        showError(e);
      } finally {
        loading = false;
      }
    };
    create.append(
      nameLabel,
      members,
      button(
        '创建项目',
        async () => {
          if (!name.value.trim()) throw new Error('请输入项目名称。');
          const id = 'doc-' + newUUID();
          await api('/api/projects', 'POST', {
            id,
            name: name.value.trim(),
            ownerId: uid,
            members: [...selection]
              .filter(([, n]) => n.checked)
              .map(([userId]) => ({ userId, role: 'member' })),
          });
          location.hash = '#/p/' + code(id);
        },
        'primary',
      ),
    );
    main.replaceChildren(
      group(
        'hub',
        group('dr-heading', el('h1', '报告空间'), el('p', '按项目组织资料，协作编写、校审和发布报告。')),
        create,
        list,
      ),
    );
  }
  async function workspace(id, ticket) {
    const path = reportPath(id);
    let data = await api(path),
      space = await api(spacePath(data.report.projectId));
    if (ticket !== navigation) return;
    let selected = data.sections[0].sectionId;
    const current = () => data.sections.find((s) => s.sectionId === selected) || data.sections[0];
    function render(focusChapter = false) {
      if (ticket !== navigation) return;
      const section = current(),
        editable = data.allowedActions.includes('edit');
      selected = section.sectionId;
      const heading = field('text', '章节标题', section.heading);
      heading.className = 'heading-input';
      heading.maxLength = 300;
      const body = el('textarea');
      body.value = section.body;
      body.setAttribute('aria-label', '章节正文');
      heading.readOnly = body.readOnly = !editable;
      const status = el('small', editable ? '已保存' : '只读'),
        conflict = group('panel'),
        preview = group('preview');
      conflict.hidden = preview.hidden = true;
      let timer,
        pending,
        server,
        frozen = false,
        composing = false;
      const dirty = () => heading.value !== section.heading || body.value !== section.body;
      hasChanges = dirty;
      function resolve(theirs) {
        const base = el('pre', section.heading + '\n' + section.body);
        const remote = el('pre', theirs.heading + '\n' + theirs.body);
        const adopt = (useRemote) => {
          if (useRemote) {
            heading.value = theirs.heading;
            body.value = theirs.body;
          }
          Object.assign(section, theirs);
          server = null;
          conflict.hidden = true;
          if (useRemote) {
            notice();
            render();
            return;
          }
          return save();
        };
        conflict.hidden = false;
        conflict.replaceChildren(
          el('strong', '章节已有其他修改'),
          el('p', '原始版本'),
          base,
          el('p', '服务端最新'),
          remote,
          el('p', '我的修改保留在编辑框中，可继续合并。'),
          group(
            'row',
            button('采用服务端版本', () => adopt(true)),
            button('保存合并后的修改', () => adopt(false)),
          ),
        );
      }
      async function save() {
        clearTimeout(timer);
        if (pending) await pending;
        if (frozen) throw new Error('请先复制或放弃未保存的修改。');
        if (server) throw new Error('请先解决章节冲突。');
        if (composing) throw new Error('请先完成输入。');
        if (!dirty()) return;
        const change = {
          heading: heading.value,
          body: body.value,
          baseVersion: section.version,
        };
        status.textContent = '保存中…';
        pending = api(path + '/sections/' + code(selected), 'PUT', change)
          .then((updated) => {
            Object.assign(section, updated);
            status.textContent = dirty() ? '待保存' : '已保存';
            const active = outline.querySelector('[aria-current=true]');
            if (active) active.textContent = updated.heading || '无标题章节';
          })
          .catch((e) => {
            status.textContent = '未保存';
            if (e.code === 'section_conflict') {
              server = e.current;
              resolve(server);
              throw new Error('请核对服务端和本地版本。');
            }
            if (['draft_frozen', 'project_archived', 'forbidden', 'not_found'].includes(e.code)) {
              frozen = true;
              heading.readOnly = body.readOnly = true;
              const recovery = el('textarea');
              recovery.setAttribute('aria-label', '未保存文字');
              recovery.readOnly = true;
              recovery.hidden = true;
              recovery.value = heading.value + '\n' + body.value;
              conflict.hidden = false;
              conflict.replaceChildren(
                el('p', '草稿已冻结或权限已变化。本地修改尚未保存。'),
                button('复制未保存文字', async () => {
                  recovery.hidden = false;
                  recovery.focus();
                  recovery.select();
                  try {
                    await navigator.clipboard.writeText(recovery.value);
                    status.textContent = '本地文字已复制';
                  } catch {
                    status.textContent = '已选中未保存文字，请使用系统复制命令。';
                  }
                }),
                recovery,
                button('放弃本地修改并继续', async () => {
                  flush = async () => {};
                  hasChanges = () => false;
                  location.hash = deferredHash || '#/p/' + code(space.projectId);
                  deferredHash = '';
                }),
              );
            }
            throw e;
          })
          .finally(() => {
            pending = null;
          });
        await pending;
        if (dirty()) await save();
      }
      flush = save;
      function schedule() {
        clearTimeout(timer);
        if (server || frozen) return;
        status.textContent = '待保存';
        if (!composing) timer = setTimeout(() => save().catch(showError), 1500);
      }
      for (const n of [heading, body]) {
        n.oninput = schedule;
        n.oncompositionstart = () => {
          composing = true;
          clearTimeout(timer);
        };
        n.oncompositionend = () => {
          composing = false;
          schedule();
        };
      }
      const outline = group('panel outline', el('h2', '章节'));
      for (const s of data.sections) {
        const b = button(s.heading || '无标题章节', async () => {
          await save();
          selected = s.sectionId;
          render(document.activeElement === document.body || document.activeElement === b);
        });
        b.setAttribute('aria-current', String(s.sectionId === selected));
        outline.append(b);
      }
      async function updateWorkspace(method, suffix, payload) {
        main.inert = true;
        try {
          await save();
          data = await api(path + suffix, method, payload);
          if (suffix === '/actions/release')
            space.releases = [
              ...data.releases,
              ...space.releases.filter((r) => r.reportId !== data.report.id),
            ];
          render();
        } finally {
          main.inert = false;
        }
      }
      const structure = updateWorkspace;
      if (editable)
        outline.append(
          button('添加章节', () =>
            structure('POST', '/sections', {
              afterSectionId: selected,
              baseStructureVersion: data.report.structureVersion,
            }),
          ),
        );
      async function showPreview() {
        const result = !editable
          ? await api(path + '/sections/' + code(selected) + '/preview')
          : await api('/api/doc-reports/preview', 'POST', {
              projectId: space.projectId,
              reportId: id,
              markdown: body.value,
            });
        const article = el('article');
        article.innerHTML = result.html;
        preview.replaceChildren(el('h2', heading.value), article, ...result.lint.map((v) => el('small', v)));
        preview.hidden = !editable && !body.hidden;
      }
      const controls = group('row');
      if (editable) controls.append(button('预览', showPreview));
      else {
        body.hidden = heading.hidden = true;
        const showRaw = button('查看原文', async () => {
          body.hidden = heading.hidden = !body.hidden;
          preview.hidden = !body.hidden;
          showRaw.textContent = body.hidden ? '查看原文' : '查看排版';
        });
        controls.append(showRaw);
        showPreview().catch(showError);
      }
      if (editable) {
        controls.append(button('保存草稿', save));
        for (const [delta, t] of [
          [-1, '上移'],
          [1, '下移'],
        ]) {
          const order = data.sections.map((s) => s.sectionId),
            i = order.indexOf(selected),
            j = i + delta;
          if (j < 0 || j >= order.length) continue;
          [order[i], order[j]] = [order[j], order[i]];
          controls.append(
            button(t, () =>
              structure('PUT', '/structure', {
                order,
                baseStructureVersion: data.report.structureVersion,
              }),
            ),
          );
        }
        if (data.sections.length > 1)
          controls.append(
            button('删除本章', async () => {
              await save();
              const confirm = group(
                'row',
                el('span', '删除此章节及其正文？'),
                button('确认删除', () =>
                  structure(
                    'DELETE',
                    '/sections/' +
                      code(selected) +
                      '?baseVersion=' +
                      section.version +
                      '&baseStructureVersion=' +
                      data.report.structureVersion,
                  ),
                ),
                button('取消', () => confirm.remove()),
              );
              controls.append(confirm);
            }),
          );
      }
      const top = group('row dr-report-meta', badge(data.report.state));
      const names = new Map(space.members.map((m) => [m.userId, m.name]));
      for (const [role, name] of [
        ['writer', '编写'],
        ['reviewer', '校审'],
      ]) {
        const team = data.participants
          .filter((p) => p.role === role)
          .map((p) => names.get(p.userId) || '已离开项目');
        top.append(el('small', name + ' · ' + team.join('、')));
      }
      if (data.latestRevision && data.openRound)
        top.append(
          el(
            'span',
            (data.latestRevision.kind === 'submission' ? '送审版本 ' : '校审修订 ') +
              data.latestRevision.label +
              ' · 第 ' +
              data.openRound.round +
              ' 轮',
          ),
        );
      if (data.allowedActions.includes('submit')) {
        const key = newUUID();
        top.append(
          button(
            '送审',
            () =>
              updateWorkspace('POST', '/actions/submit', {
                expectedStateVersion: data.report.stateVersion,
                idempotencyKey: key,
              }),
            'primary',
          ),
        );
      }
      $('crumb').replaceChildren(link(space.name, '#/p/' + code(space.projectId)));
      status.setAttribute('role', 'status');
      const editor = group(
        'panel dr-editor',
        group('dr-editor-bar', el('h2', '章节正文'), status),
        heading,
        body,
        controls,
        conflict,
        preview,
      );

      const reviewControls = review.controls(data, space, updateWorkspace);
      main.replaceChildren(
        el(
          'h1',
          data.report.state === 'released'
            ? data.latestRelease.title
            : data.report.state === 'in_review' && !editable
              ? data.latestRevision.title || '历史送审稿（原始标题未记录）'
              : data.report.title,
        ),
        top,
        reviewControls.ui,
        group(
          'bench',
          outline,
          editor,
          group(
            'review-drawer',
            el('h2', '协作与资料', 'dr-drawer-title'),
            ai.suggestions(data, space, section, save, async () => {
              data = await api(path);
              render();
            }),
            ai.knowledge(space, data),
            learning.learnings(space, id),
            review.comments(data, path, section, reviewControls.syncOpenComments),
            review.history(data, path),
            review.materials(space, data),
          ),
        ),
      );
      if (data.allowedActions.includes('rename')) {
        const details = el('details'),
          title = field('text', '报告标题', data.report.title);
        title.maxLength = 300;
        details.append(
          el('summary', '修改报告标题'),
          group(
            'row',
            title,
            button('保存标题', () =>
              updateWorkspace('PATCH', '', {
                title: title.value,
                expectedStateVersion: data.report.stateVersion,
              }),
            ),
          ),
        );
        main.append(details);
      }
      if (data.allowedActions.includes('assign')) {
        const details = el('details'),
          summary = el('summary', '报告成员分工');
        details.append(summary);
        const picker = (r) =>
          rolePicker(
            space,
            r,
            data.participants.filter((p) => p.role === r).map((p) => p.userId),
          );
        const writers = picker('writer'),
          reviewers = picker('reviewer');
        details.append(
          writers.box,
          reviewers.box,
          button('保存报告成员', async () => {
            await updateWorkspace('PATCH', '', {
              expectedStateVersion: data.report.stateVersion,
              writers: writers.values(),
              reviewers: reviewers.values(),
            });
          }),
        );
        main.append(details);
      }
      if (focusChapter) outline.querySelector('button[aria-current="true"]').focus();
    }
    render();
  }
  async function navigate() {
    const dest = location.hash || '#/';
    if (dest === activeHash) return;
    try {
      await flush();
    } catch (e) {
      deferredHash = dest;
      history.replaceState(null, '', activeHash || '#/');
      showError(e);
      return;
    }
    const ticket = ++navigation;
    deferredHash = '';
    activeHash = dest;
    flush = async () => {};
    hasChanges = () => false;
    notice();
    main.replaceChildren();
    $('crumb').textContent = '';
    main.setAttribute('aria-busy', 'true');
    try {
      const [, kind, id, version, ref] = dest.split('/');
      if (kind === 'p' && id) await hub(decodeURIComponent(id), ticket);
      else if (kind === 'r' && id && version === 'v' && ref)
        await review.viewer(
          decodeURIComponent(id),
          decodeURIComponent(ref),
          () => ticket === navigation,
          main,
          $('crumb'),
        );
      else if (kind === 'r' && id) await workspace(decodeURIComponent(id), ticket);
      else await projects(ticket);
    } catch (e) {
      if (ticket === navigation) showError(e);
    } finally {
      if (ticket === navigation) main.setAttribute('aria-busy', 'false');
    }
  }
  $('theme').onclick = () => {
    const root = document.documentElement;
    root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('agentflow.theme.v3', root.dataset.theme);
  };
  window.addEventListener('hashchange', navigate);
  window.addEventListener('beforeunload', (e) => {
    if (hasChanges()) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  navigate();
})();
