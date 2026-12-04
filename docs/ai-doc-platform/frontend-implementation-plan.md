# 报告写作前端替换实施计划

| 项目 | 内容 |
|---|---|
| 阶段 | 四阶段流程的第 1 阶段：Claude Opus 5.5 High 编写本计划；第 2 阶段由 Antigravity Gemini 4 Carbon 独立审查与质疑；第 3 阶段由 Codex 实现；第 4 阶段由 Claude 对 Codex 交付的固定候选提交做独立验收 |
| 基线 | 本地分支 `ai-doc-platform`，HEAD `c485b60cad08bd78e2b1798f2c7a71d839c11278`（2026-12-01 核对，无漂移）；上游 `origin/main` 本地引用 `90e2634`，合并基 `83e6af8` |
| 取代 | 本文取代 `implementation-plan.md` 中「报告前端做成独立页面」的决定。旧计划的后端、数据和流程设计继续有效 |
| 范围 | 只替换报告写作前端。服务端接口、数据库、迁移、权限和状态机保持不变 |
| 负责人更正 | 2026-12-01：「旧链接也不要了」。本文不保留任何旧地址跳转、跳转壳、别名或兼容路由；旧页面地址按服务器正常的「不存在」处理。此更正优先于本文早期版本中有关旧链接的内容 |
| 修订 | 第 2 版（2026-12-01）：处理 Gemini 4 Carbon 对第 1 版（706 行，SHA-256 `4518fb05…cc940246`）的 3 项 P0 和 3 项 P1。逐项处理、证据与异议见附录 A |

## 1. 结论

1. 报告写作界面改为 LoopForge 工作台外壳（`web/index.html` + `web/app.js`）中的一个普通视图 `reports`，地址为 `/#/reports/...`。
   - 视图内容用 React 19.3.1 编写（与 `chatbot/package.json` 和已安装依赖一致），由现有 `chatbot/` 的 Vite 6.4.5 构建产出第二个固定文件名入口 `web/native-chat/doc-reports.js`，按需加载方式参照现有 `prompt-editor.js`。
   - 入口本身很小，用动态 `import()` 加载界面分块，使组件 CSS 由 Vite 以 `<link>` 确定加载（4.6，已实测）。
   - 不新增前端框架、构建工具或独立应用。
2. 导航、登录、项目上下文、主题、语言、确认对话框和提示消息都使用外壳已有实现。
   - 视图在 `index.html` 中带静态页头标记，满足外壳顶栏规则和 `topbar_title_test.go`。
   - 视图登记为无二级侧栏视图，并在 `harness-ui.css` 的 Harness 视图名单中登记。
   - 报告视图不再有自己的左栏、主题按钮或登录处理。
3. 达到功能对等后，在同一交付分支内删除旧的 `web/app/doc-reports.html` 页面、整个 `web/app/doc-reports/` 目录（脚本与 `doc-reports.css`），以及运行时代码和现行文档中所有指向旧页面的链接与路径。
   - 不保留跳转、跳转壳、别名或旧路由兼容，也不伪造 404。
     - `/app/doc-reports.html` 及其旧资源地址交给服务器真实的「不存在」处理：静态文件缺失时 `studioFileServer` 返回 404，没有应用回落（`internal/httpapi/server.go:766-779`、`studio.go`）。
     - 外壳内的旧式哈希 `/#/r/<id>`、`/#/p/<id>` 不是已登记视图，按外壳原有规则回到默认视图，不打开任何报告界面。
   - 原有项目、报告、章节、版本和正式版的标识与数据不变，全部通过新的规范地址 `/#/reports/...` 访问（4.5）。
   - 回滚依靠版本控制（回退提交），不保留面向用户的旧界面或开关。
4. 现有前端的每一个可达功能都在第 6 节的不丢失矩阵中映射到新界面、接口、角色和验收用例。任何一行未通过验收，都不得删除旧界面。
5. 改用 React 本身不算可用性修复。可用性改进来自第 5 节的三个角色界面：设置清单、编写工作台和校审队列。

### 1.1 不做的事

- 不改 `internal/`、`migrations/` 的非测试代码，不改接口路径、请求或响应字段、错误码、权限判断、状态版本或幂等语义。
- 不新增批量接口：角色表「一次保存」由前端逐个调用现有接口实现，并如实展示部分成功（见 4.8）。
- 不把整个外壳改写成 React，不迁移其他业务页面，不改 `chatbot/src/App.jsx` 的工作台逻辑。
- 不改外壳全局登录跳转行为，不新增登录后返回参数（4.8）。
- 不引入富文本编辑器、新的 Markdown 渲染器、状态管理库或路由库。
- 不复制外壳的导航、登录、主题或项目选择。
- 不做用户可见的灰度、开关或新旧界面并存发布。

## 2. 基线核验

除特别注明外，下表均在 `git archive c485b60` 的隔离副本中完成，使用临时 SQLite、本机 Chrome 和合成账号，只走环回网络。

| 核验项 | 结果 | 方式 |
|---|---|---|
| HEAD | `c485b60`，分支 `ai-doc-platform`，工作树只有未跟踪的 `implementation-plan.md` 与本文件 | `git rev-parse HEAD`、`git status --short` |
| 上游 | 没有名为 `upstream` 的远端；`origin/main` = `90e2634`（未重新抓取）。合并基之后，上游 4 个提交改了 `web/app.js`（+3/−1）、`workbench.js`、`access.js`、`sops.js`、`i18n-en.js` 及 `chatbot/` 若干文件，均不涉及报告文件。2026-10-01 以来上游提交数：`harness-ui.css` 8 个、`app.js` 44 个、`index.html` 63 个 | `git merge-base`、`git diff --stat`、`git log --since` |
| 本分支前端改动 | 相对合并基 8 个文件 +2509 行；唯一的共享文件改动是 `web/index.html` +4 行（左栏链接） | `git diff --stat 83e6af8 HEAD -- web chatbot` |
| 依赖版本 | `react`/`react-dom` 19.3.1、`vite` 6.4.5、`vitest` 4.1.12、`dompurify` 3.4.17。`c485b60:chatbot/package.json` 与已安装包一致 | `git show`、读取 `node_modules/*/package.json` |
| 旧界面普通 HTTP | `TestDocReportLocalBrowser` 两个用例均通过：环回地址，以及映射为 `loopforge-doc-report.test` 的非环回 HTTP（`isSecureContext=false`，`crypto.randomUUID` 不存在） | 实测 |
| 旧界面 DOM 测试 | `webtest/tests/doc-reports.test.mjs` 3/3 通过 | 实测 |
| 外壳布局（无侧栏视图 `issues`、`approvals`） | 1280×900：网格 `56px 1210px`，二级侧栏隐藏，主区 x=70、宽 1210。390×844：网格 `56px 334px`，图标栏可见（宽 56），主区 x=56、宽 334，`scrollWidth`=390，左栏「业务报告」按钮可见；顶栏存在，`view-has-heading` 时顶栏标题隐藏 | 实测（临时探针 spec，未写入仓库） |
| 外壳布局（有侧栏视图 `evolution`） | 1280×900：网格 `56px 304px 906px`，即未登记为无侧栏的视图会显示 304px 二级侧栏 | 实测 |
| 按需加载与 CSS | 入口用动态 `import()` 加载界面分块后，在外壳页面以 `<script type="module" src="/chatbot/doc-reports.js">` 注入：Vite 自动插入 `/chatbot/assets/HarnessSelect-*.css`、`usePanelPresence-*.css` 两个 `<link>`；`HarnessSelect` 触发器与浮层圆角均为 8px，图标为 SVG；控制台无错误 | 实测 |
| 外壳页面实际 CSP | `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; …`。在该 CSP 下，脚本插入的 `<style>` 生效（探针颜色 `rgb(1, 2, 3)` 被应用） | 实测 |
| 浮层位置 | `HarnessSelect` 浮层挂在 `document.body`，不在 `[data-i18n-skip]` 内 | 实测 |
| JS 入口的副作用 CSS | 若组件在入口的静态依赖里以副作用方式导入 CSS，会被抽成独立文件，入口不会加载。故采用动态 `import()`（见上一行） | 检查构建产物 |
| 隔离构建的写入 | 第 1 版试验把 `chatbot/node_modules` 用符号链接接入隔离副本，`vite build` 在主工作树被忽略的 `chatbot/node_modules/.vite-temp` 留下一个空目录（git 状态不受影响）。第 2 版起改为写时复制克隆（`cp -cR`，约 2.6 秒），见 9.1 | 观察 |

## 3. 现有前端事实（证据）

| 层 | 事实 | 位置 |
|---|---|---|
| 外壳 | 不经构建的经典脚本，按顺序加载；视图是 `<section id="xxxView" class="view">`；`#/<view>` 路由；`app/start.js` 必须最后加载 | `web/index.html:1440-1492`，`web/app.js` 中 `viewTitles`/`restoredView`/`persistView`/`switchView`/`applyHashRoute`，`web/app_bundle_test.go:70-90` |
| 顶栏标题 | `switchView` 按目标视图是否含 `.page-heading,.page-header,.kb-head,.pa-ph` 切换 `body.view-has-heading`。`TestTopbarTitleHiddenWhenViewHasHeading` 要求 `index.html` 中除 `flow`、`collaboration` 外每个静态视图都含静态页头标记 | `web/app.js`（`switchView`），`web/topbar_title_test.go` |
| 二级侧栏 | `switchView` 中 `noSidebarViews=['issues','approvals','observability']` 决定 `body.no-sidebar` | `web/app.js`（`switchView`），`web/product-v4.css:62-70` |
| 窄屏网格 | ≤1000px 时 `frame.css` 以 `.platform-rail{display:none!important}` 和单列网格隐藏图标栏；`chat-codex.css` 以更高优先级的 `body .platform-rail{display:flex!important}` 和 `body .app-shell{grid-template-columns:var(--rail-w) minmax(0,1fr)!important}` 恢复。实测图标栏在 390px 可见 | `web/app/frame.css:16`，`web/chat-codex.css:200-205` |
| Harness 视图名单 | 按钮、页头和基础字体规则只对 `:is(#issuesView, …)` 名单内视图生效；`#reportsView` 不在其中。`.hui-badge` 为全局规则 | `web/app/harness-ui.css:73-80,141,153-235,263` |
| 外壳设计规范 | `harness-ui.css` 是 `--hui-*` 令牌唯一来源；`hui-select/date/upload/tooltip.js` 对原生控件做文档级增强；`afConfirm`/`afPrompt`/`afAlert`/`toast` 是全局函数 | `design.md`「设计规范」「表单控件、对话框与提示」，`web/app.js:112,284,304,337` |
| 提示消息类型 | `toast(message, type)` 的类型为 `'ok'`、`'err'`、`'warn'`、`'info'`；全仓库调用 `'err'` 138 次、`'ok'` 88 次、`'warn'` 20 次 | `web/app.js:112-116` |
| 外壳文案翻译 | `i18n.js` 在英文模式下于 `DOMContentLoaded` 首次遍历，此后用 MutationObserver 改写 `body` 内文本节点和属性；`[data-i18n-skip]` 跳过，`[data-i18n-data]` 只做整句匹配；`window.lfT(zh,en)` 始终可用；切换语言会整页刷新 | `web/i18n.js:35,86-100,223-274` |
| 外壳主题 | `agentflow.theme.v3` 保存 `light/dark/system`，`<html data-theme>` 只取 `light/dark`；监听 `storage` 事件同步 | `web/app.js:1097-1108` |
| 外壳离开确认 | 左栏点击先 `await confirmAssetLeave()`；`applyHashRoute` 在用户取消时 `pushState` 回原地址；项目切换 `selectProject` 也先 `confirmAssetLeave()` | `web/app.js:1012-1018,1111,2145-2147`，`web/app/assets.js:212` |
| 登录 | 访客由外壳 `location.replace('/login.html')`，登录成功后 `login.js` 执行 `location.replace('/')`：深链不保留，也没有返回参数 | `web/app.js:980`，`web/login.js:68` |
| React 工作区 | React 19.3.1、Vite 6.4.5、Vitest 4.1.12；构建输出到 `web/native-chat`，服务路径 `/chatbot/`；Vitest 行覆盖率门槛 81% | `chatbot/package.json`、`vite.config.js`、`vitest.config.js` |
| `HarnessSelect` | 属性仅 `value/onChange/options/disabled/ariaLabel/className/searchable/placeholder`；触发器为 `button.harness-select`，`aria-label` 为「<名称>：<当前值>」；浮层 `role="listbox"`，选项 `role="option"`；「没有匹配的选项」「搜索选项」写死为中文；浮层经 `createPortal` 挂到 `document.body` | `chatbot/src/HarnessSelect.jsx:19-27,128-198` |
| React 进入外壳的先例 | iframe：AI 工作台（`#chatNextFrame`）、LOOP 设计助手（`?surface=sop-designer`）。嵌入组件：`prompt-editor.js` 固定文件名入口，由 `sync-schedule.js` 按需加载并挂载 | `chatbot/src/prompt-editor-entry.jsx`，`web/app/sync-schedule.js:211-236` |
| 构建与嵌入 | Dockerfile 先 `npm --prefix chatbot run build` 再编译 Go；`web/embed.go` 以 `all:native-chat` 嵌入；`web/native-chat/` 被 `.gitignore` 忽略，因此 `git archive` 不含它 | `Dockerfile:6-28`，`.gitignore:18` |
| 前端覆盖率 | `webtest` 用 c8 统计 `web/app.js`、`web/app/*.js` 等（`.c8rc` 的 `include`），门槛在 `webtest/coverage-threshold.json`；`make coverage` 依次执行 `coverage-go`、`coverage-chatbot`、`coverage-web`，并需要先有 `web/native-chat` | `webtest/.c8rc.json`、`webtest/package.json`、`Makefile:12-27` |
| e2e 视图名单 | `e2e/ui/01-views.spec.mjs` 的 `TITLES` 列出每个视图的顶栏标题 | `e2e/ui/01-views.spec.mjs:8-17` |
| 旧 e2e 选择方式 | 报告 e2e 中 13 处对原生 `<select>` 调用 `selectOption` | `e2e/ui/05,06,07,10-*.spec.mjs` |
| 旧报告界面 | 独立 `/app/doc-reports.html`：自带左栏（← ▤ ◐ 字符）、主题按钮、`#/`、`#/p/<id>`、`#/r/<id>`、`#/r/<id>/v/<ref>` 路由，4 个 IIFE 脚本用手写 `el()` 拼 DOM | `web/app/doc-reports.html`，`web/app/doc-reports/{doc-reports,review,ai,learnings}.js` 共 1991 行 |
| 旧界面绕开打包守护 | `TestAppBundleFilesAreEmbeddedAndListed` 只匹配 `app/*.js`，子目录 `app/doc-reports/` 未被检查 | `web/app_bundle_test.go:78` |
| 服务端路由 | 50 个报告相关路由（其中 11 个状态动作由同一循环注册），全部在 `registerDocReportRoutes` 中 | `internal/httpapi/doc_reports.go:25-72` |
| 服务端渲染 | 预览、过程版本与正式版本的 HTML 由服务端生成并转义 | `internal/docreport/markdown.go:147-187` |
| 版本引用 | AI 校审下拉的值是 revision/release 的 `id`（`[v.id, v.label]`），作为 `revisionRef` 提交；版本列表、对比 `diff?from&to`、版本阅读 `/revisions/:ref` 和链接用 `label`；建议卡上的「校审依据」链接把 `revisionRef` 映射回 `label` | `ai.js:161-166,323-333`，`review.js:336-361,386` |
| 跨报告正式版 | 「从模板新建」与「开启下一版草稿」的来源列表取自 `space.releases`（同项目所有报告的正式版，值为 release `id`）；定稿成功后用返回的 `releases` 刷新 `space.releases` | `review.js:28-33,152-158`，`doc-reports.js:635-647` |
| 引用标记差异 | 工作台 `RichContent` 只识别 `[[knowledge:<id>]]`；报告正文用 `[[cite:mat_…]]`，正式版必须显示冻结时的服务端渲染 | `chatbot/src/knowledge-citations.js:332` |

## 4. 目标架构

### 4.1 挂载方式

- 外壳新增视图 `reports`，静态结构如下：

  ```html
  <section id="reportsView" class="view page-view">
    <header class="page-heading dr-page-heading"><h1>业务报告</h1></header>
    <div id="reportsHost" class="dr-root" data-i18n-skip></div>
  </section>
  ```

  - 静态 `.page-heading` 满足 `topbar_title_test.go`，并使 `switchView` 设置 `view-has-heading`，外壳顶栏标题不重复显示。
  - H1 固定为视图名「业务报告」（由外壳字典翻译），项目名或报告标题在 React 区内以 H2 显示，整页只有一个 H1。
- 视图登记：
  - 在 `switchView` 的 `noSidebarViews` 中加入 `'reports'`。实测未登记时出现 304px 空二级侧栏（第 2 节）。
  - 在 `harness-ui.css` 的 Harness 视图名单中登记 `#reportsView`（4.3），使 `.button`、`.button.primary`、`.hui-btn-soft`、`.danger-outline`、页头 H1 与基础字体生效。不加入 1200px 设置容器（工作台需要全宽），也不加入原生下拉与菜单规则（React 内不出现原生 `<select>`）。
- 经典脚本 `web/app/doc-reports-view.js`（约 100 行）负责：
  - 脚本求值时同步向 `window.LF_I18N_EN` 合并外壳自身显示的少量英文条目（4.7）；
  - 首次进入视图时插入 `<script type="module" src="/chatbot/doc-reports.js">`，参照 `sync-schedule.js:214-236`；
  - 调用 `window.LoopForgeDocReports.mount(host, ctx)`，离开视图时调用 `dispose()`；
  - 把离开确认、子路由更新、渲染、释放四个钩子暴露给 `app.js`。
- 入口 `doc-reports.js` 只定义 `mount`，内部 `import('./DocReportsApp.jsx')`。界面分块及其依赖组件的 CSS 由 Vite 预加载器以 `<link rel="stylesheet">` 插入，CSP `style-src 'self'` 允许，已实测。
- React 根挂在普通文档 DOM（不使用 shadow root），根节点带 `data-i18n-skip`，外壳翻译器不改写 React 管理的文本节点。报告界面文案用 `t(zh, en)`。
- React 渲染到 `document.body` 的浮层同样必须带 `data-i18n-skip`（4.6）。
- React 树内禁止渲染外壳会自动增强的元素：
  - 原生 `<select>`：改用 `HarnessSelect`；
  - `<input type="date">`：本功能不需要；
  - 可见的 `<input type="file">`：改为隐藏输入加按钮和 React 拖放区，`hui-upload.js:77` 会跳过隐藏输入。
- 勾选框和开关使用原生 `input`，外观由已全局加载的 `hui-controls.css` 提供。

### 4.2 文件树

```
chatbot/src/doc-reports/
  entry.jsx                 mount(host, ctx) → Promise<{ applyRoute, confirmLeave, dispose }>；内部 import('./DocReportsApp.jsx')；window.LoopForgeDocReports；派发 loopforge-doc-reports-ready
  DocReportsApp.jsx         路由分发、错误边界、全局状态提供者；以普通 import 引入 doc-reports.css 与所用组件
  route.js                  解析/生成 #/reports/...（纯函数，只接受规范形式，不含任何旧路由别名）
  http.js                   fetch 封装：same-origin、no-store、非 JSON 安全、err.code/err.current 透传、401 处理
  messages.js               错误码文案（从 doc-reports.js:29-84 原样迁移，补英文）
  i18n.js                   t(zh, en)、日期格式（zh-CN / en）
  ids.js                    UUIDv4：有 randomUUID 用之，否则 getRandomValues；两者都没有时报错（迁自 doc-reports.js:8-18）
  doc-reports.css           作用域 .dr-root，只引用 --hui-*，不声明令牌
  hooks/
    useResource.js          加载、取消过期请求、重试
    useSectionAutosave.js   章节自动保存状态机（见 4.9）
    useTransition.js        状态动作与幂等键（见 4.8）
    usePolling.js           AI 建议 550ms、复盘 700ms 轮询，视图离开或面板关闭即停止
    useLeaveGuard.js        离开分支判定、恢复缓冲区（见 4.9）
  components/
    SafeHTML.jsx            服务端 HTML 经 DOMPurify 后插入；表格包可聚焦滚动区；来源编号可聚焦
    ReportSelect.jsx        包装 HarnessSelect：固定传入 panelProps={{'data-i18n-skip':''}} 与双语 texts
    StateBadge.jsx  PeopleLine.jsx  ConfirmButton.jsx  FileDropButton.jsx
    DiffLines.jsx           并列对比（迁自 review.js diffSide 语义）
    ConflictResolver.jsx    三方对比与合并
    SetupChecklist.jsx  RoleMatrix.jsx  SectionOutline.jsx  RightPanelTabs.jsx
  screens/
    ReportsHome.jsx         我的项目、待我处理汇总、新建项目
    ProjectSpace.jsx        项目报告页：报告 / 待我处理 / 资料 / 知识 / 经验 / 设置
    SpaceSetup.jsx          管理员设置清单（空间、规则、角色、失效分工、停用）
    CreateReport.jsx        新建与「以此版本衍生」
    WriterWorkspace.jsx     编写 / 校审工作台（三栏 + 六个面板）
    ReviewPanel.jsx         校审与定稿动作区
    CommentsPanel.jsx  MaterialsPanel.jsx  KnowledgePanel.jsx  AIPanel.jsx
    VersionsPanel.jsx       版本列表、下载、对比
    ReleaseViewer.jsx       版本阅读页、署名、导出、复盘、经验
    LearningsPanel.jsx  RsiPanel.jsx
chatbot/src/HarnessSelect.jsx     只做向后兼容的增量：可选 panelProps（展开到浮层根元素）与 texts（search、empty，默认值保持现有中文）
chatbot/tests/doc-reports/*.test.{js,jsx}
chatbot/tests/harness-select-props.test.jsx   新增属性的单测，验证现有调用方行为不变

web/app/doc-reports-view.js       外壳加载器（经典脚本，由 index.html 加载）
web/doc_reports_shell_test.go     守护：静态页头、noSidebar 登记、harness-ui 名单登记、无旧页面文件
webtest/tests/doc-reports-view.test.mjs   加载器单测（jsdom）：按需插入一次脚本、挂载/释放、字典合并、钩子；计入 webtest c8 覆盖率
（删除）web/app/doc-reports.html、web/app/doc-reports/ 整个目录、webtest/tests/doc-reports.test.mjs、web/doc_reports_test.go

e2e/lib/harness-select.mjs        e2e 辅助：按可访问名称打开 HarnessSelect 并选择选项，替代原生 selectOption
e2e/ui/11-report-shell.spec.mjs       外壳接入、旧地址下线、规范地址访问原有数据、语言、主题、键盘、窄屏、样式与 CSP
e2e/ui/12-report-editing.spec.mjs     并发冲突、输入法、离开拦截（确定性哨兵）、冻结恢复、重试键
e2e/ui/13-report-governance.spec.mjs  资料删除/清除、知识绑定（项目级与报告级）、归档、撤回/交接、评论回复/状态、经验修订/停用/拒绝/全平台、衍生报告与跨报告来源、失效分工
docs/ai-doc-platform/frontend-acceptance.md   Codex 交付的自检记录
```

### 4.3 上游触点与合并锚点

只在下列位置改动上游文件。锚点以函数名、选择器或标记为准，不以行号为准，因为上游已有漂移；行号仅指 `c485b60`。

| 文件 | 锚点 | 改动 | 估计行数 |
|---|---|---|---|
| `chatbot/vite.config.js` | `rollupOptions.input` 的 `"prompt-editor"` 行之后；`entryFileNames` | 加 `"doc-reports"` 入口；固定文件名条件改为两项列表 | 2 |
| `chatbot/src/HarnessSelect.jsx` | 函数参数列表；`className="harness-select-panel"` 的元素；`搜索选项`、`没有匹配的选项` 两处文本 | 可选 `panelProps`、`texts`，默认行为不变 | 约 6 |
| `web/index.html` | 本分支已有的 `#railDocReportsEntry` | `<a href="/app/doc-reports.html">` 改为 `<button class="rail-btn nav" data-view="reports" id="railDocReportsEntry">`，保留 id、提示与 Harness `file-text` 图标 | 4（替换） |
| `web/index.html` | `<section id="evolutionView"` 之前 | 加 4.1 所示 section（含静态 `.page-heading`） | 4 |
| `web/index.html` | `<script src="/app/start.js">` 之前 | 加 `<script src="/app/doc-reports-view.js"></script>` | 1 |
| `web/app.js` | `viewTitles()` 返回对象 | 加 `reports:'业务报告'` | 1 |
| `web/app.js` | `switchView()` 中 `const noSidebarViews` | 数组加 `'reports'` | 1 |
| `web/app.js` | `persistView()` 中 `if(name==='evolution'…)` 之后 | 加 `if(name==='reports'&&routePart(0)==='reports')next=location.hash;` | 1 |
| `web/app.js` | `switchView()` 中 `evoDispose` 行之后，以及 `renderEvolutionView` 行之后 | 离开时 `docReportsDispose?.()`，进入时 `renderDocReportsView?.()` | 2 |
| `web/app.js` | `applyHashRoute()` 开头资产离开确认之后；同视图分支 `evoApplyRoute` 之后 | 离开报告视图前 `await docReportsConfirmLeave()`，取消时 `pushState` 回原地址；同视图时 `await docReportsApplyRoute?.()`（由其自行做子路由离开判定） | 3 |
| `web/app.js` | `bind()` 中 `.nav[data-view]` 点击处理的 `confirmAssetLeave` 之后 | 加 `if(!(await (window.docReportsConfirmLeave?.()??true)))return;` | 1 |
| `web/app.js` | `selectProject()` 中 `confirmAssetLeave` 之后 | 不改：报告视图不响应外壳项目切换（4.9），无需拦截 | 0 |
| `web/app/harness-ui.css` | `c485b60` 行 73（注释）、80（基础字体）、141（页头 H1）、153、168、169、171、182、190、196、200、208、218、223、230、235（按钮族） | 在每个 `:is(…)` 名单中紧随 `#issuesView` 或 `#evolutionView` 加入 `#reportsView`。不改 127（1200px 容器）和 365–483（原生下拉与菜单） | 16 处单行插入 |
| `e2e/ui/01-views.spec.mjs` | `TITLES` 对象 | 加 `reports: '业务报告'` | 1 |
| `Dockerfile` | `test -f web/native-chat/index.html` | 追加 `&& test -f web/native-chat/doc-reports.js` | 1 |
| `design.md` | 「启用视图与设置区容器」名单；新增「业务报告」节；「实现位置」表 | 文档 | 约 45 |

- `app.js` 合计 9 行插入，`harness-ui.css` 16 处单行插入。其余全部是新文件或新目录。
- 外壳自身显示的英文（左栏提示、`#pageTitle`、静态 H1「业务报告」→「Reports」）由 `doc-reports-view.js` 在脚本求值时同步合并进 `window.LF_I18N_EN`。
  - 该脚本是 `body` 末尾的同步经典脚本，早于 `DOMContentLoaded`，而 `i18n.js` 在 `DOMContentLoaded` 才首次遍历，且持有同一对象引用（`web/i18n.js:88,272`）。
  - e2e 11 验证英文模式下三处均为「Reports」。若不成立，退回在 `i18n-en.js` 中追加一行。

### 4.4 外壳适配接口 `ctx`

```js
mount(host, {
  route: () => string,                    // 当前 location.hash
  navigate: (hash, { replace } = {}) => void,  // 写入 #/reports/...，由外壳 persistView 保留子路由
  user: () => ({ id, loginName, chineseName, isGuest, isPlatformAdmin }),  // state.currentUser
  preferredProjectId: () => string,       // state.projectFilter，只用于首页预选，不回写
  confirm: (opts) => Promise<boolean>,    // afConfirm
  prompt: (opts, value) => Promise<string|null>,  // afPrompt
  toast: (message, type) => void,         // 外壳 toast，type 只用 'ok' | 'err' | 'warn' | 'info'
  t: (zh, en) => string,                  // lfT
  lang: () => 'zh' | 'en',                // lfLang
}) → Promise<{ applyRoute(): Promise<void>, confirmLeave(): Promise<boolean>, dispose() }>
```

- React 代码不直接读外壳全局变量，只通过 `ctx` 访问，便于在 Vitest 中替换。Vitest 断言 `toast` 只收到上述四种类型。
- 主题不经 `ctx`：同一文档内 `<html data-theme>` 与令牌自动生效。报告界面不得写 `agentflow.theme.v3`。

### 4.5 规范地址与旧地址下线

| 规范地址 | 页面 |
|---|---|
| `/#/reports` | 我的项目与待我处理汇总 |
| `/#/reports/p/<projectId>` | 项目报告页，默认「报告」标签 |
| `/#/reports/p/<projectId>/<tab>` | `tab` ∈ `queue`、`materials`、`knowledge`、`learnings`、`settings` |
| `/#/reports/r/<reportId>` | 编写或校审工作台 |
| `/#/reports/r/<reportId>/s/<sectionId>` | 定位到章节 |
| `/#/reports/r/<reportId>/v/<label>` | 版本阅读页，`label` 为 `draft`、`rev-N` 或 `vN[.M]`（与旧界面一致，用标签而非 ID） |

- 原有标识与数据不变：
  - 项目 ID 仍为 `doc-<uuid>`；报告、章节、版本 ID 和标签由服务端决定；
  - 已存在的项目、报告、正式版直接用上表地址打开；
  - ID 原样编码（`encodeURIComponent`）。
- 服务端接口地址（含导出 `/api/doc-reports/:id/revisions/:ref/export`）不属于旧页面地址，保持不变。
- 旧地址下线，不做任何映射：
  - **不提供**跳转文件、跳转壳、别名、兼容路由或自定义 404，也不在测试中拦截请求伪造 404。
  - `/app/doc-reports.html` 与 `/app/doc-reports/*` 删除后由服务器返回真实的 404（`studioFileServer` → `http.FileServer`，无应用回落）。
  - 外壳内 `/#/`、`/#/p/…`、`/#/r/…` 等旧式哈希按外壳原有 `restoredView` 规则进入默认视图。
  - `route.js` 不识别这些形式；`#/reports/` 下的未知子路径显示报告首页，并提示「找不到此页面」。
- 删除运行时代码与现行文档中所有指向旧页面的链接与路径：左栏链接、e2e 中的 `goto`、`webtest` 测试、`docs/ai-doc-platform/README.md` 的入口说明。
  - 历史验收记录（`m1-acceptance.md` 至 `m4-acceptance.md`、`viewport-acceptance.md`、`word-export-acceptance.md`、`archived-learning-acceptance.md`、`database-upgrade-acceptance.md`、`water-pilot/` 下的记录）是带日期的证据，保持原样，不作为现行入口。
  - e2e 11 中验证旧地址不可用的负向断言必须写出旧路径。两者均按 9.2 的扫描范围处理。
- 无权限或不存在的 ID 显示 `not_found` 文案「找不到报告，或你尚未加入此项目。」，不泄露是否存在。

### 4.6 组件与样式复用规则

| 需要 | 复用 | 说明 |
|---|---|---|
| 下拉选择 | `HarnessSelect`，经 `ReportSelect` 包装 | 浮层在 `document.body`，必须带 `data-i18n-skip`；「搜索选项」「没有匹配的选项」由 `t()` 提供 |
| 图标 | `HarnessIcon` | 禁止 Unicode 字符图标 |
| 标签页 | `SlidingTabs` + 外壳已加载的 `web/app/sliding-tabs.css` | 右侧面板、项目页标签、编辑/预览切换 |
| 展开收起动效 | `usePanelPresence` | 遵守 `prefers-reduced-motion` |
| 按钮、页头、徽标 | 外壳 `harness-ui.css` 类名（`#reportsView` 登记后生效；`.hui-badge` 为全局） | 不在 `doc-reports.css` 重定义按钮外观 |
| 确认与提示 | 外壳 `afConfirm`/`afPrompt`/`toast` | 不另写对话框 |
| 正文渲染 | 服务端 HTML + `dompurify` | 不用 `RichContent`，以免引入 Mermaid 等重依赖，并与 `[[cite:…]]` 冲突 |
| 编辑器 | 原生 `<textarea>` + 轻量工具栏（标题、列表、加粗、插入引用） | `ReferenceInput` 面向项目资产的 @ 引用，Monaco 是代码编辑器，二者都不适合业务编写 |

**CSS 加载规则：**
- 所有组件样式与 `doc-reports.css` 都在 `DocReportsApp.jsx` 的依赖图中以普通 `import` 引入，由动态分块的 `<link>` 加载。不使用 `?inline` 注入，也不依赖副作用 CSS 落在入口的静态依赖里。
- 外壳 CSP 实际允许内联样式，但不作为加载手段。
- 验收：e2e 11 断言 `/chatbot/assets/*.css` 的 `<link>` 存在，`button.harness-select` 与 `.harness-select-panel` 计算样式的 `border-radius` 为 8px，`#reportsView .button.primary` 背景为强调色，控制台无 CSP 错误。

**翻译治理：**
- 外壳对话框（`afConfirm`/`afPrompt`）和 `toast` 在外壳 DOM 内，会被外壳翻译器处理。传入的文案由 `t()` 生成，不拼接用户内容（报告标题、版本标签、资料名、来源名）；需要指名时写「此章节」「此资料」。
- 报告标题、版本标签、知识来源名等用户数据只出现在带 `data-i18n-skip` 的 React 区或浮层中。
- e2e 11 在英文模式下用以下名称断言它们原样不变：中文报告标题，以及与外壳字典键相同的资料名，例如「需求」。

禁止事项（由 Vitest 静态测试守护）：
- 导入 `chatbot/src/hui-tokens.css`：它会在外壳文档里重复声明令牌；
- 导入 `api.js`、`RichContent.jsx`、`App.jsx`：会把工作台重依赖拉进分块；
- 使用 `innerHTML`；只允许在 `SafeHTML.jsx` 内使用 `dangerouslySetInnerHTML`；
- 渲染原生 `<select>` 或可见文件输入；
- 直接使用 `HarnessSelect`（必须经 `ReportSelect`）；
- 写主题存储；
- `doc-reports.css` 中出现 `--hui-` 声明。

### 4.7 语言、主题、响应式、键盘与动效

- **语言**：
  - 所有界面文案通过 `t(zh, en)` 提供中英两版；错误码文案在 `messages.js` 中成对维护。
  - 用户内容（标题、正文、姓名、评论、资料名、来源名、版本标签）不翻译。
  - 日期用 `Intl.DateTimeFormat` 按 `ctx.lang()` 输出，并保留 `<time datetime>`。
  - 切换语言沿用外壳的整页刷新，刷新后保留当前子路由。
  - 外壳字典条目在加载器求值时同步注册（4.3）。
- **主题**：
  - 浅色、深色、跟随系统三种外壳偏好下颜色正确；
  - 只用 `--hui-*` 令牌，不写死颜色；
  - 不写 `agentflow.theme.v3`。验收时断言主题偏好为 `system` 时进出报告视图后仍为 `system`。
- **响应式**（以外壳实测网格为准，内容区 = 视口宽 − 56px 图标栏 − 外壳边距）：
  - 视口 ≥1200px：三栏（章节 240px / 正文自适应 / 右侧面板 360px）。
  - 1001–1199px：章节与正文两栏，右侧面板为可切换抽屉。
  - ≤1000px：单列。外壳保留 56px 图标栏（实测 390px 时内容区 334px）；章节大纲为顶部可折叠列表；右侧面板为整宽标签页。
  - 390×844 时 `document.documentElement.scrollWidth` 等于 390，`#reportsView` 左边界为 56、宽 334；宽表格在可聚焦滚动区内横向浏览（沿用 `viewport-acceptance.md` 的已验证行为）。
  - 窄屏图标栏依赖 `chat-codex.css` 对 `frame.css` 的优先级覆盖（第 3 节）。e2e 11 测量图标栏可见、左栏「业务报告」可点击、主区不落入 56px 列，以防外壳样式变动造成回归。
- **键盘**：
  - 所有操作可用 Tab 到达，可见焦点为 `--hui-focus-ring`；
  - 章节切换后焦点留在新选中章节按钮；
  - 右侧面板切换后焦点留在标签上，编辑器内容与光标位置不变；
  - 对话框关闭后焦点回到触发按钮；
  - 章节排序提供「上移」「下移」按钮作为拖动的替代；
  - `Ctrl/⌘+S` 立即保存；
  - Escape 关闭浮层和抽屉；
  - 来源编号可聚焦，按 Enter 跳到参考来源条目；
  - 校审意见框到「退回编写」「完成校审」的 Tab 顺序与旧界面一致。
- **动效**：展开收起约 200ms；`prefers-reduced-motion` 下直接呈现终态。
- **读屏语义**：
  - 状态区 `role="status"`，错误 `role="alert"`；
  - 对比列表保留 `aria-label="<版本> 对比行"`；
  - 表格滚动区保留 `role="region"` 和 `aria-label="<章节>表格"`；
  - 当前章节 `aria-current="true"`。

### 4.8 HTTP、登录、错误、编号与重试键

- `http.js`：
  - 先读文本，再尝试 JSON。非 JSON（代理 502/413 页面）给出「服务暂时不可用（HTTP 502）。请稍后重试，本地修改仍在编辑框中。」；
  - 错误对象带 `status`、`code`、`current` 等服务端字段；
  - 所有请求 `credentials: 'same-origin'`、`cache: 'no-store'`。
- **登录与 401**（与外壳现有行为一致，不改全局跳转）：
  - 未登录访问任何地址（包括规范报告深链）由外壳 `location.replace('/login.html')` 处理；登录后 `login.js` 回到 `/`。深链不自动恢复，用户可再次打开规范地址。
  - 会话中途收到 401 或 `authentication_required`：先清空恢复缓冲区（4.9），再 `location.replace('/login.html')`。
  - 不新增 `next`、`returnTo` 等参数，因此不存在开放重定向。
  - e2e 11 断言：未登录打开 `/#/reports/r/<id>` → 到 `/login.html`；登录后到 `/`；随后打开同一规范地址可见该报告。
- `ids.js`：
  - 安全上下文用 `crypto.randomUUID()`；普通 HTTP 用 `crypto.getRandomValues` 生成 RFC 4122 v4；
  - 两者都没有时抛出旧文案「当前浏览器不支持生成安全编号…」。不得退化为 `Math.random`。
- `useTransition`：
  - 幂等键按 `reportId|op|expectedStateVersion|稳定序列化的参数` 生成，存在模块级 Map 中，跨重新渲染和视图切换保留，成功后删除；
  - 请求失败后重试同一动作沿用同一键；
  - 状态版本变化后自然换新键。适用于 `submit`、`withdraw`、`claim`、`unclaim`、`complete_review`、`return`、`revise`、`release`、`start_draft`、`archive`、`unarchive`。
- **部分保存**：
  - 角色表一次保存：按成员顺序串行 `PUT /roles/:userId`，每行显示「已保存 / 失败原因」，失败行保留勾选状态，可单独重试；不伪装成全部成功。
  - 无论成功、部分失败或全部失败，结束后都重新 `GET` 空间。`CreateReport` 与报告成员分工的候选人只取服务端返回的未失效 `space.roles`，不取本地勾选状态。
  - 设置与开启空间：单次 `PUT` 带 `rowVersion`；`space_conflict` 时重新加载，并保留用户勾选供对照。
- **定稿后刷新**：定稿成功后用响应中的 `releases` 合并刷新 `space.releases`（等价于 `doc-reports.js:640-647`），使「开启下一版草稿」「从正式版新建」的来源列表不刷新页面即包含新版本。
- 所有写操作在请求中禁用对应按钮，完成后恢复；错误就近显示（`role="alert"`），成功用 `toast(…, 'ok')`。

### 4.9 编辑状态机与离开守卫

#### 4.9.1 自动保存（与旧实现等价，并补强）

`useSectionAutosave` 迁自 `doc-reports.js:478-633`，用纯函数 reducer 实现，以便在 Vitest 中穷举测试。

| 状态或事件 | 行为（旧实现等价） | 补强 |
|---|---|---|
| 输入 | 状态「待保存」，1.5 秒防抖后 `PUT /sections/:sid`，带 `heading`、`body`、`baseVersion` | 保存中继续输入，完成后若仍有差异立即再存 |
| 输入法组合 | `compositionstart` 取消计时，`compositionend` 后重新计时；组合中不保存，切换章节或离开时提示「请先完成输入」 | 同时检查 `event.isComposing`，兼容 Safari 事件顺序 |
| 成功 | 合并服务端返回的 `version`，大纲标题同步 | 状态显示「已保存 · 时间」 |
| `section_conflict` | 停止自动保存；显示原始版本与服务端最新（`err.current`）；本地文字留在编辑框；「采用服务端版本」或「保存合并后的修改」（以服务端版本号为基准保存） | 改为逐行对比（`DiffLines`），合并保存前用 `afConfirm` 说明会覆盖他人修改 |
| `draft_frozen`、`project_archived`、`forbidden`、`not_found` | 编辑框只读；「复制未保存文字」（剪贴板失败时选中文本）；「放弃本地修改并继续」 | 同时写入恢复缓冲区 |
| 网络失败或非 JSON | 旧实现显示通用错误 | 状态「未保存」，保留编辑框文字并写入恢复缓冲区，可「重试保存」 |
| 切换章节或执行动作 | 先 `flush()`；冲突、冻结或组合中则阻止 | 不变 |
| AI 采纳前、送审前、定稿前 | 先保存当前章节 | 不变 |

结构操作沿用旧参数：
- 添加：`afterSectionId`、`baseStructureVersion`；
- 排序：`PUT /structure` 带 `order`、`baseStructureVersion`；
- 删除：`DELETE` 带 `?baseVersion=&baseStructureVersion=`，至少保留一章，删除前先保存并经 `afConfirm`；
- `structure_conflict` 时重新加载。

#### 4.9.2 离开判定（`confirmLeave` 的四个互斥分支）

离开前先判定当前状态，分支互斥；每个分支各有独立验收（9.3），不把「保存成功」与「出现恢复」当作同一用例的必然结果。

| 分支 | 条件 | 结果 |
|---|---|---|
| A 干净 | 无未保存差异、无进行中请求 | 直接离开 |
| B 可保存 | 有差异，`flush()` 在 5 秒内成功 | 离开 |
| C 进行中 | 有一个已发出但未返回的 `PUT`，5 秒内未返回 | 不离开；`afConfirm`「正在保存，留在此页 / 放弃并离开」。选择放弃时，文字写入恢复缓冲区后离开；迟到的响应只更新缓冲区状态，不改写其他页面 |
| D 失败 | 冲突、冻结、输入法组合中、网络失败 | 不离开；显示对应的冲突、冻结或「请先完成输入」界面；`afConfirm` 提供「放弃并离开」，放弃时文字写入恢复缓冲区 |

#### 4.9.3 离开的入口与历史栈

| 入口 | 处理 |
|---|---|
| 报告内导航（章节、报告、标签、版本页链接） | React 通过 `ctx.navigate` 前先 `confirmLeave()`；切换右侧面板不算离开 |
| 报告内子路由经浏览器后退 / 前进或手改地址 | 外壳 `applyHashRoute` 同视图分支调用 `applyRoute()`：先判定；B 以外的分支用 `history.pushState` 恢复原报告地址（前进历史因此被截断，与外壳资产页做法一致） |
| 跨视图左栏点击 | `bind()` 中的钩子在 `switchView` 前调用 `confirmLeave()` |
| 跨视图经后退 / 前进 | `applyHashRoute` 在离开报告视图前调用 `confirmLeave()`，取消时 `pushState` 回原地址 |
| 外壳项目切换 | 报告视图不依赖 `state.projectFilter`，切换项目不卸载、不重渲染报告视图，不构成离开 |
| 关闭或刷新页面 | `beforeunload` 提示（有差异或进行中请求时）；缓冲区随页面消失 |

#### 4.9.4 恢复缓冲区

- 只保存在模块内存中，**不写** `sessionStorage` 或 `localStorage`，避免共享电脑残留。
- 键为 `userId|reportId|sectionId|baseVersion`。
- 以下情况清除：该章节保存成功；用户选择丢弃；收到 401；`ctx.user().id` 变化；登出（整页跳转后内存自然清空）。
- 回到同一用户、同一报告、同一章节时显示「有一段未保存的文字」，可比较（`DiffLines`）、恢复到编辑框或丢弃。版本号不同时同样显示，并标明「基于较早版本」。不自动提交。

### 4.10 渲染与冻结

- 可编辑草稿预览：`POST /api/doc-reports/preview`，请求体 `{projectId, reportId, markdown}`；只读章节：`GET /sections/:sid/preview`；`lint` 提示逐条显示。
- 版本阅读：`GET /revisions/:label?render=1`，按 `rendered[i]` 逐节显示。
  - 正式版显示 `references` 列表，并让 `button[data-source-number]` 聚焦对应条目；
  - 过程版本显示每节 `sources`。
- 前端不重新渲染或改写冻结内容，只用 DOMPurify 做纵深防御，并为表格包裹滚动区。
- 下载链接与旧界面完全相同：
  - `…/revisions/:label/export?format=md`
  - `…?format=html`
  - 正式版 `…?format=docx`；`wordExportAvailable=false` 时显示「此服务器的 Word 转换器不可用。」

## 5. 三个角色界面与原型

所有页面都在外壳内：左侧是外壳 56px 图标栏，「业务报告」按钮高亮；无二级侧栏；外壳顶栏标题由视图静态页头代替（`view-has-heading`）。下文原型只画报告视图内容区。静态 H1「业务报告」之下，React 区以 H2 显示项目名或报告标题。

### 5.1 管理员：首次设置（`/#/reports` → `/#/reports/p/<id>/settings`）

```
┌ H1 业务报告（静态页头） ─────────────────────────────────┐
│ 说明：按项目组织资料，协作编写、校审和发布报告            │
│ [＋ 新建报告项目]                                         │
│ ┌ 我的项目 ───────────────┐ ┌ 待我处理 ─────────────────┐ │
│ │ 流域监测季度报告  管理员 · 3 份 │ │ 华东水质复核 · 待认领 · 2 小时 │ │
│ │ 水利经营分析      编写     │ │ （某项目加载失败：重试）    │ │
│ └─────────────────────────┘ └──────────────────────────┘ │
└─────────────────────────────────────────────────────────┘

项目页 · 设置标签
┌ H2 流域监测季度报告  [报告][待我处理][资料][知识][经验][设置] ─┐
│ 设置清单  ●──●──○──○   已完成 2/4                          │
│ ① 项目与成员  ✓ 已有 3 名成员                               │
│ ② 开启报告空间  ✓                                          │
│ ③ 分工（一次保存）                                         │
│   成员            编写   校审                              │
│   林青            [✓]    [ ]                               │
│   宋阳            [ ]    [✓]                               │
│   已离开项目 #42  —      —     [清除失效分工]               │
│   [保存分工]   行内结果：林青 已保存 · 宋阳 失败（重试）       │
│   保存后重新读取空间；下方「创建报告」只按服务端已保存的分工预填 │
│ ④ 规则  (开关) 启用 AI 建议  (开关) 允许按来源共享知识库         │
│         (开关) 允许提交者自审  (开关) 退回后必须再次校审         │
│   [保存规则]                                              │
│ ────────────── 危险区 ──────────────  [停用报告空间]（确认）   │
│ 完成后：[创建第一份报告] → 模板、编写人、校审人按已保存分工预填   │
└─────────────────────────────────────────────────────────┘
```

- 未开启空间时，非管理员看到「报告空间尚未开启，请联系项目管理员。」
- 第 ③ 步完成（服务端已保存至少一名编写人和一名校审人）之前，「创建报告」按钮禁用并说明缺什么，不再出现无路可走的「请先在空间设置中授权」。
- 新建项目表单：名称（≤100 字）、成员搜索（按姓名或账号）、复选成员，提交 `POST /api/projects`，ID 仍为 `doc-<uuid>`，创建者为负责人。

### 5.2 编写人：工作台（`/#/reports/r/<id>`）

```
┌ 返回 流域监测季度报告 ──────────────────────────────────────────────────┐
│ H2 [华东水质与经营复核 ✎]  (编写中)  编写 林青 · 校审 宋阳  已保存 10:42      │
│ 送审版本 rev-2 · 第 1 轮                              [送审]（主按钮，按状态） │
│ ┌ 校审意见（退回时）：数据口径需补统计期。  [继续编写] ───────────────────┐   │
├────────────┬───────────────────────────────┬───────────────────────┤
│ 章节        │ [编辑][预览]                   │ [资料][AI][评论][版本][知识][经验] │
│ ▸ 第一章 概况 │ 章节标题 [第一章 概况          ]  │ 资料：报告级 + 项目级列表   │
│   第二章 复核 │ [H][•][B][插入引用]            │   下载原件 · 提取文本 · ⋯   │
│   结论      │ ┌───────────────────────────┐ │   [上传资料]（拖放）        │
│ [＋添加章节]  │ │ 正文 textarea               │ │ AI：方式 [改写▾] 模型 [默认▾] │
│ ⋯ 上移/下移  │ │                             │ │   资料 ☑  知识库 ☑          │
│ ⋯ 删除（确认）│ └───────────────────────────┘ │   [生成写作建议] → 建议卡    │
│            │ 冲突时：逐行对比 + [采用服务端][合并保存]│ 知识：本报告绑定 + 项目绑定   │
│            │ 冻结时：[复制未保存文字][放弃并继续]  │   [新建报告级绑定]           │
│            │ 恢复：有一段未保存的文字 [比较][恢复][丢弃]│ 经验：适用本报告的经验与候选   │
│            │                                 │   （有权限者可审批、修订、停用）│
├────────────┴───────────────────────────────┴───────────────────────┤
│ 更多 ⋯：报告成员分工（assign） · 归档管理（archive/unarchive） · 立即保存       │
└──────────────────────────────────────────────────────────────────┘
```

- 右侧六个面板与旧工作台抽屉一一对应：
  - 资料（`review.materials(space, data)`）；
  - AI（`ai.suggestions`）；
  - 评论（`review.comments`）；
  - 版本（`review.history`）；
  - 知识（`ai.knowledge(space, data)`，报告级，带 `reportId`）；
  - 经验（`learning.learnings(space, id)`，含候选审批、修订、停用）。
- 复盘候选的生成仍只在正式版阅读页（与旧实现一致，5.4）；生成后的候选在工作台「经验」面板中同样可审批。
- 面板切换只改变可见性，六个面板首次打开后保持挂载，以保留未提交的表单（审批草稿、AI 采纳正文、评论草稿）。中栏编辑器在面板切换、窄屏抽屉开合时都不卸载，文字、光标和输入法状态不受影响。
- 标题就地编辑（`rename`），去掉页面底部的「修改报告标题」。
- 去掉「保存草稿」按钮，改为自动保存加 `Ctrl/⌘+S` 与「⋯ 立即保存」，状态文字始终可见。
- 删除放进 ⋯ 菜单并经 `afConfirm`，不与上移、下移相邻。
- 标题显示规则沿用旧实现：
  - 已定稿显示 `latestRelease.title`；
  - 校审中且不可编辑显示 `latestRevision.title`，缺失时显示「历史送审稿（原始标题未记录）」；
  - 其余显示 `report.title`。
- 只读时默认显示排版，提供「查看原文 / 查看排版」切换。

### 5.3 校审人：队列与校审（`/#/reports` 汇总、`/#/reports/p/<id>/queue`、`/#/reports/r/<id>`）

```
待我处理（项目页 queue 标签；首页按项目汇总）
┌ 报告              提交人   轮次   等待      操作              ┐
│ 华东水质复核        林青    第 1 轮  2 小时    [打开]            │
│ 水利季度分析        周岚    第 2 轮  1 天      [打开]            │
└────────────────────────────────────────────────────────────┘

校审工作台（同一页面，按 allowedActions 呈现校审区；右侧同为六个面板）
┌ H2 华东水质复核 (校审中)  送审版本 rev-2 · 第 1 轮                          ┐
│ [认领校审]  或认领后：[交接校审]                                           │
├────────────┬─────────────────────────────┬─────────────────────────┤
│ 章节        │ 排版阅读（可切换原文 / 直接修改）  │ [资料][AI][评论 3][版本][知识][经验] │
│            │                              │ 评论：按章节、引用、回复        │
│            │                              │   [标为已解决][回复]           │
│            │                              │ AI 校审：校审版本 [rev-2▾]      │
│            │                              │   （值为版本 id，显示标签）       │
│            │                              │   [生成校审建议] → 勾选并修改    │
│            │                              │   意见 → [创建所选评论]         │
├────────────┴─────────────────────────────┴─────────────────────────┤
│ 校审意见 [                                  ]                         │
│ [退回编写]（无意见且本轮无评论时被服务端拒绝并就地提示）  [完成校审]（主）       │
└──────────────────────────────────────────────────────────────────┘

定稿（编写人或管理员，release 可用时）
┌ 正式定稿 ─ 定稿来源 rev-3 · 未解决评论 2 条 ─────────────────────┐
│ 发版方式 [大版本 v2 ▾ / 小版本 v1.1]                               │
│ ☐ 已核对校审结果和剩余评论，按当前稿定稿（退回状态时为「已核对退回意见…」）│
│ [确认定稿]  评论数变化 → 勾选被清除并禁用，直到重新核对                  │
│ 定稿后：space.releases 立即包含新版本，「开启下一版草稿」来源列表可选它     │
└──────────────────────────────────────────────────────────────┘
```

### 5.4 共用：版本阅读页（`/#/reports/r/<id>/v/<label>`）

```
┌ 返回报告   H2 华东水质复核   正式版本 v1.1                                   ┐
│ 编写人 林青 · 校审人 宋阳 · 发布时间 <time datetime>                          │
│ [下载 Markdown] [下载打印版 HTML] [下载可编辑 Word]                            │
│ [以此版本开启下一版草稿] [以此版本衍生新报告 ▸]                                 │
│ 正文（冻结渲染）… 来源编号 [1] → 参考来源列表                                    │
│ [版本与对比] 起点 [v1▾] 终点 [v1.1▾] [对比版本] → 并列「v1 对比行 / v1.1 对比行」 │
│ [正式版复盘] 模型 [默认▾] [为 v1.1 生成复盘候选] · 第 1 次 · 候选生成完成          │
│ [经验与技能] 候选卡 → 审批候选（标题、说明、可复用正文、用于、范围、确认）          │
└──────────────────────────────────────────────────────────────────┘
```

## 6. 功能清单与不丢失矩阵

**角色列**：「动作」指服务端返回的 `allowedActions`（空间级记为 `space.`，报告级记为 `report.`）；`caps` 为服务端能力字段。前端只按这些字段显示按钮，服务端仍是最终判断。

**验收列**：e2e 指 `e2e/ui/<编号>`，V 指 Vitest，G 指 Go 测试（已存在，不改）。

### 6.1 入口、项目与空间设置

| # | 旧功能（位置） | 新界面 / 组件 | 接口 | 角色或条件 | 验收 |
|---|---|---|---|---|---|
| 1 | 鉴权检查与「需要开启登录鉴权」（`doc-reports.js:376-379`） | `ReportsHome` | `GET /api/auth/current` | `authRequired=false` 时显示 `auth_required_off` | V http/home；e2e 11 |
| 2 | 我的项目列表与角色标签（:380-391） | `ReportsHome` | `GET /api/projects` | 负责人或成员 | e2e 05、11 |
| 3 | 新建项目、成员搜索、勾选成员（:393-470） | `ReportsHome` 新建表单 | `GET /api/users`、`POST /api/projects` | 已登录用户；ID `doc-<uuid>` | e2e 05（含非环回 HTTP 的 UUID 格式断言） |
| 4 | 空间未开启的说明（:337-345,371-372） | `ProjectSpace` | `GET /api/doc-report-spaces/:p` | 非管理员只读提示 | e2e 13 |
| 5 | 开启空间、保存四项规则（:218-243） | `SpaceSetup` 第 ②④ 步 | `PUT /api/doc-report-spaces/:p`（`enabled`、`rowVersion`、`settings`） | `space.configure` | e2e 05、10；`space_conflict` 用 V |
| 6 | 停用空间（:284） | `SpaceSetup` 危险区 + `afConfirm` | 同上 `enabled:false` | `space.configure` | e2e 13 |
| 7 | 按成员保存分工（:244-271） | `RoleMatrix` 一次保存（串行逐个 PUT，完成后重新读取空间） | `PUT …/roles/:userId`、`GET …/:p` | `space.configure` | e2e 05、10；部分失败用 V 与 e2e 12（拦截第二个 PUT 返回 500） |
| 8 | 清除失效分工（:272-282） | `RoleMatrix` 失效行 | `PUT …/roles/:userId`（`roles:[]`） | `space.configure`，`grant.stale` | e2e 13 |
| 9 | 设置优先显示（缺编写或校审时）（:364-370） | `SetupChecklist` 进度 | 同 4 | `space.configure` | e2e 11 |

### 6.2 报告列表与创建

| # | 旧功能 | 新界面 / 组件 | 接口 | 角色或条件 | 验收 |
|---|---|---|---|---|---|
| 10 | 报告列表与状态徽标（:349-358） | `ProjectSpace` 报告标签 | `GET …/reports` | 空间成员 | e2e 05 |
| 11 | 待我处理（:352） | queue 标签 + 首页汇总 | `GET …/queue`（首页对每个已开启空间的项目并发 ≤4 次调用，失败项目单独显示重试） | 空间成员 | e2e 05、10、11 |
| 12 | 创建报告：标题 ≤300、模板 standard/blank、从正式版新建（同项目任一报告的正式版）、编写人和校审人（:287-327） | `CreateReport` | `POST …/reports`（`title`、`template`、`seedReleaseId`=release `id`、`writers`、`reviewers`） | `space.create`；候选人仅为服务端已保存的未失效分工 | e2e 05、10；跨报告来源 e2e 13 |
| 13 | 以此版本衍生新报告（`review.js:435-437`） | `ReleaseViewer` → `CreateReport`（预填 `seedReleaseId`） | 同上 | `space.create` | e2e 13 |

### 6.3 编写与章节

| # | 旧功能 | 新界面 / 组件 | 接口 | 角色或条件 | 验收 |
|---|---|---|---|---|---|
| 14 | 报告头：状态、编写/校审成员（已离开显示「已离开项目」）、送审版本与轮次（:725-748） | `WriterWorkspace` 头部 | `GET /api/doc-reports/:id` | 成员 | e2e 05 |
| 15 | 标题显示规则（:775-783） | 头部 H2 | 同上 | — | V；e2e 05 |
| 16 | 修改标题（:806-823） | 就地编辑 | `PATCH /api/doc-reports/:id`（`title`、`expectedStateVersion`） | `report.rename` | e2e 13 |
| 17 | 报告成员分工（:824-848） | ⋯ 菜单对话框 | `PATCH`（`writers`、`reviewers`、`expectedStateVersion`） | `report.assign`；`unclaim_required` 提示 | e2e 13 |
| 18 | 章节大纲与切换（先保存）（:625-634） | `SectionOutline` | — | 成员 | e2e 05、08（焦点保持） |
| 19 | 章节标题与正文编辑（:488-497） | 编辑区 | `PUT …/sections/:sid`（`heading`、`body`、`baseVersion`） | `report.edit` | e2e 05、12 |
| 20 | 自动保存、状态文字（:541-613） | `useSectionAutosave` | 同上 | `report.edit` | V reducer；e2e 12 |
| 21 | 输入法组合不保存（:614-623） | 同上 | — | — | V；e2e 12（CDP `Input.imeSetComposition`） |
| 22 | 冲突处理：两种选择（:508-539） | `ConflictResolver` | 同上（`section_conflict` 带 `current`） | — | e2e 12（双会话） |
| 23 | 冻结或权限变化：复制、放弃（:563-602） | 冻结条 + 恢复缓冲区 | — | — | e2e 12（送审后另一会话继续输入） |
| 24 | 手动「保存草稿」（:686） | `Ctrl/⌘+S` 与「⋯ 立即保存」 | 同 19 | `report.edit` | e2e 12 |
| 25 | 添加章节（:651-656） | 大纲「添加章节」 | `POST …/sections`（`afterSectionId`、`baseStructureVersion`） | `report.edit` | e2e 05、13 |
| 26 | 上移、下移（:687-704） | 大纲 ⋯ 与键盘按钮 | `PUT …/structure`（`order`、`baseStructureVersion`） | `report.edit` | e2e 13 |
| 27 | 删除章节（先保存、确认、至少一章）（:705-724） | ⋯ 菜单 + `afConfirm` | `DELETE …/sections/:sid?baseVersion&baseStructureVersion` | `report.edit`，章节数 > 1 | e2e 13 |
| 28 | 预览（可编辑：草稿 Markdown；只读：章节预览）与 lint（:660-673） | 编辑/预览标签 | `POST /api/doc-reports/preview`、`GET …/sections/:sid/preview` | 成员 | e2e 05、08 |
| 29 | 只读查看原文 / 排版切换（:675-681） | 预览标签 | 同上 | 无 `edit` | e2e 05 |
| 30 | 离开拦截：flush、失败退回原地址、`beforeunload`（:856-907） | `useLeaveGuard` + 外壳钩子（4.9.2–4.9.3 四分支、五类入口） | — | — | e2e 12（每个分支独立用例） |

### 6.4 资料、引用与知识库

| # | 旧功能 | 新界面 / 组件 | 接口 | 角色或条件 | 验收 |
|---|---|---|---|---|---|
| 31 | 资料列表：报告资料 / 项目资料、大小（`review.js:257-268`） | `MaterialsPanel`（项目页「资料」标签；工作台「资料」面板带 `reportId`） | `GET …/materials[?reportId]` | 空间成员 | e2e 05、10 |
| 32 | 下载原件、下载提取文本（截断说明）、不支持提取的说明（:269-279） | 同上 | `GET /api/doc-report-materials/:id/content[?format=text]` | 成员 | e2e 13 |
| 33 | 上传共享资料（含 `reportId`）（:298-313） | `FileDropButton`（隐藏输入 + 拖放） | `POST …/materials`（FormData `file`、`reportId`） | `upload`（项目页取 `space.allowedActions`，工作台取 `report.allowedActions`）；`project_quota_exceeded`、`file_too_large` | e2e 05、10 |
| 34 | 移除资料（:280-287） | 行内 ⋯ + `afConfirm` | `DELETE /api/doc-report-materials/:id` | `delete_material` 且（`caps.admin` 或上传者） | e2e 13 |
| 35 | 永久清除文件内容（:288-293） | 同上（危险确认） | `DELETE …?purge=1` | `caps.admin && caps.interactive` | e2e 13 |
| 36 | 正文引用标记 `[[cite:mat_…]]` 的冻结与显示 | 「插入引用」工具从资料列表插入标记；渲染由服务端完成 | 同 28、65 | `edit` | e2e 10（v1/v1.1 来源）、07 |
| 37 | 知识绑定列表：连接器、共享方式、状态、来源（`ai.js:38-56`） | `KnowledgePanel`：项目页「知识」标签（项目级，无 `reportId`）；工作台「知识」面板（报告级，带 `reportId`） | `GET …/knowledge[?reportId]` | 成员 | e2e 06；报告级 e2e 13 |
| 38 | 批准共享（:57-64） | 同上 | `POST /api/doc-report-knowledge/:id/approve`（`rowVersion`） | `space.approve_binding`，状态 `pending_approval` | e2e 13 |
| 39 | 撤销绑定（:65-75） | 同上 + `afConfirm` | `DELETE /api/doc-report-knowledge/:id` | `space.revoke_binding` 且（本人或管理员撤销项目共享） | e2e 13 |
| 40 | 新建绑定：连接器、共享范围、来源范围、指定来源；项目共享强制指定来源（:78-131） | 同上表单（`ReportSelect`）；工作台提交带 `reportId`，项目页提交 `reportId` 为空 | `GET /api/knowledge/connectors`、`…/:id/sources`、`POST …/knowledge` | `bind`（项目页取空间动作，工作台取报告动作）；项目共享需 `settings.allowSharedKnowledge` | e2e 06、13（两级各一次） |

### 6.5 AI 写作与校审

| # | 旧功能 | 新界面 / 组件 | 接口 | 角色或条件 | 验收 |
|---|---|---|---|---|---|
| 41 | 建议列表、状态、错误文案、550ms 轮询（`ai.js:136-188`） | `AIPanel` + `usePolling` | `GET …/ai/suggestions`、`GET /api/doc-report-suggestions/:id` | 成员 | e2e 06 |
| 42 | 生成写作建议：模型、方式（起草/扩写/改写/摘要）、要求、引用知识库、勾选资料（排除不支持）（:270-322） | 同上表单 | `GET /api/assistant/models`、`GET …/materials?reportId`、`POST …/ai/write` | `report.write`；先保存 | e2e 06、10 |
| 43 | 写作建议对比、修改后采纳、写入方式（替换/追加）（:198-224） | 建议卡 | `POST …/suggestions/:id/decide`（`accept`、`finalText`、`baseVersion`、`placement`） | 本人请求、`decide` 且 `write`、`pending`；先保存；`section_conflict` 专用文案 | e2e 06、10 |
| 44 | 生成校审建议：选择校审版本、要求（:323-333） | 同上；下拉选项来自 `revisions` 与 `releases`，**值为 `id`**，显示 `label` | `GET …/revisions`、`POST …/ai/review`（`revisionRef`=版本 `id`、`focus`） | `report.review` | e2e 06（断言请求体 `revisionRef` 等于所选版本的 `id`，且不是 `label`） |
| 45 | 校审建议逐条勾选、修改、创建所选评论（:226-252） | 建议卡 | `decide`（`commentIndexes`、`commentEdits`） | 同 43 的本人规则 | e2e 06 |
| 46 | 放弃建议（可填原因）（:259-268） | 建议卡 | `decide`（`dismiss`、`reason`） | 同上 | e2e 06 |
| 47 | 建议来源列表、校审依据版本链接（:161-166,253-254） | 建议卡；依据链接把 `revisionRef`（`id`）映射为 `label` 后生成 `#/reports/r/<id>/v/<label>`，映射不到时显示原值且不生成链接 | — | — | e2e 06 |
| 48 | AI 关闭与额度类错误（`ai_disabled`、`ai_busy`、`ai_daily_limit_exceeded`、`ai_credentials_required` 等） | `messages.js` | — | — | V |

### 6.6 校审流程与评论

| # | 旧功能 | 新界面 / 组件 | 接口 | 角色或条件 | 验收 |
|---|---|---|---|---|---|
| 49 | 送审（:749-761） | 头部主按钮 | `POST …/actions/submit` | `report.submit`；`empty_submission`、`eligible_reviewer_required` | e2e 05、10 |
| 50 | 撤回送审、认领、交接、继续编写（`review.js:71-79`） | `ReviewPanel` | `withdraw`、`claim`、`unclaim`、`revise` | 同名动作 | e2e 05、10、13 |
| 51 | 校审意见 + 退回编写 / 完成校审（:80-89） | `ReviewPanel` 底部 | `return`、`complete_review`（`summary`） | 同名动作；`return_feedback_required` | e2e 05、10 |
| 52 | 校审人直接修改正文 | 工作台编辑区（认领后服务端给出 `edit`） | 同 19 | `report.edit` | e2e 10 |
| 53 | 显示本轮校审意见（:166） | 工作台横幅 | `openRound.summary` | — | e2e 10 |
| 54 | 评论列表：状态、作者、章节、引用、回复关系（`review.js:176-199`；旧界面作者显示 `#ID`） | `CommentsPanel`（作者优先显示空间成员姓名，缺失时回落 `#ID`） | `GET …/comments` | 成员 | e2e 09、13 |
| 55 | 回复评论（`revisionRef` 用原评论版本或 `draft`）（:200-217） | 同上 | `POST …/comments`（`body`、`parentId`、`sectionId`、`revisionRef`） | `report.comment` | e2e 13 |
| 56 | 标为已解决 / 重新打开（:218-233） | 同上 | `POST /api/doc-report-comments/:id/status`（`status`、`rowVersion`） | `comment_status` 且（`caps.admin`/`assignedWriter`/`assignedReviewer`/作者本人） | e2e 09、13 |
| 57 | 添加章节评论（:237-250） | 同上 | `POST …/comments`（`body`、`sectionId`） | `report.comment` | e2e 09 |
| 58 | 未解决评论数同步到定稿表单（:107-116,182） | `ReviewPanel` 定稿区读取 `CommentsPanel` 计数 | — | — | e2e 09 |

### 6.7 定稿、版本与导出

| # | 旧功能 | 新界面 / 组件 | 接口 | 角色或条件 | 验收 |
|---|---|---|---|---|---|
| 59 | 正式定稿：大 / 小版本、确认、`expectedRevisionId`、`acknowledgeOpenComments`、`expectedOpenComments`；`comment_count_changed` 时清除并禁用确认；成功后刷新 `space.releases`（:92-150；`doc-reports.js:640-647`） | `ReviewPanel` 定稿区 | `POST …/actions/release` | `report.release`；`acknowledgement_required`、`revision_conflict` | e2e 05、09、10；刷新回归 e2e 13 |
| 60 | 开启下一版草稿（来源：本报告最新正式版，或同项目其他报告的正式版）（:152-158） | `ReviewPanel` | `start_draft`（`seedReleaseId`=release `id`，空值表示本报告最新正式版） | `report.start_draft` | e2e 10；跨报告来源 e2e 13 |
| 61 | 归档 / 恢复（:159-165） | ⋯ 菜单 + `afConfirm` | `archive`、`unarchive` | 同名动作 | e2e 13 |
| 62 | 查看最新正式版链接（:167-173） | 头部链接 `#/reports/r/<id>/v/<label>` | — | — | e2e 05 |
| 63 | 版本列表：当前草稿、正式版、送审稿 / 校审修订，每项可打开和下载 MD/HTML（:333-349） | `VersionsPanel`（链接与下载用 `label`） | `GET …/revisions`、`…/revisions/:label/export?format=md\|html` | 成员 | e2e 07、10 |
| 64 | 版本对比：起点默认第二项、终点、并列行、移动章节、一致说明（:350-381） | `VersionsPanel` + `DiffLines`（`from`/`to` 用 `label`） | `GET …/diff?from=<label>&to=<label>` | 成员 | e2e 07、10（「新增行：补测后累计签收 47 份。」） |
| 65 | 版本阅读：标题、正式/过程标签、署名与发布时间（:384-404） | `ReleaseViewer` | `GET …/revisions/:label?render=1` | 成员 | e2e 05、07 |
| 66 | 下载可编辑 Word / 转换器不可用说明（:405-412） | 同上 | `…/export?format=docx` | 正式版 | e2e 07（两个 Word 用例） |
| 67 | 表格滚动区、参考来源与编号聚焦（:440-466） | `SafeHTML` | 同 65 | — | e2e 08 |
| 68 | 从版本页开启下一版草稿（:418-433） | `ReleaseViewer` | `start_draft`（`seedReleaseId=source.id`） | `report.start_draft` | e2e 10 |
| 69 | 正式快照不可变 | 只读渲染，不缓存改写 | 同 65 | — | e2e 10（`toEqual` 前后快照）；G 冻结测试 |

### 6.8 复盘（RSI）与经验治理

| # | 旧功能 | 新界面 / 组件 | 接口 | 角色或条件 | 验收 |
|---|---|---|---|---|---|
| 70 | 正式版复盘：按版本过滤、700ms 轮询、执行中隐藏触发控件（`learnings.js:196-215`） | `RsiPanel`（版本阅读页） | `GET …/rsi-runs` | 成员 | e2e 10 |
| 71 | 选择复盘模型并为该版本生成候选（:216-235） | 同上 | `GET /api/assistant/models`、`POST …/releases/:label/rsi`（`model`） | `report.rsi`；`rsi_active`、`rsi_budget_exceeded` | e2e 10 |
| 72 | 每轮摘要、本轮依据、错误文案（:236-272） | 同上 | — | — | e2e 10 |
| 73 | 完成后刷新经验列表且不重置已打开的表单（:209-212、`keepForms`） | `LearningsPanel` | — | — | V；e2e 10 |
| 74 | 经验列表：种类、状态、范围、版本、正文、理由、依据、停用建议、审批记录、来源报告（含已归档）（:40-90） | `LearningsPanel`：项目页「经验」标签（无 `reportId`）、工作台「经验」面板与版本页（带 `reportId`） | `GET …/learnings?includePlatform=1[&reportId]`、`GET …/reports` | 成员；管理字段需 `learning_decision` | e2e 10；工作台审批与归档来源 e2e 13 |
| 75 | 审批候选：编辑标题、说明、正文、用于；备注；范围 report/project/platform；目标报告；全平台机密确认（:91-187） | 审批对话框（项目页、工作台、版本页均可用） | `POST /api/doc-report-learnings/:id/decide`（`approve`、`rowVersion`、`scope`、`scopeReportId`、`confirmNoConfidentialData`…） | `learning_decision`；全平台需 `approve_platform_learning`；来源已归档时不可编辑 | e2e 10（project，版本页）；e2e 13（platform、report，工作台） |
| 76 | 拒绝候选（:184） | 同上 | `decide`（`reject`） | 同上 | e2e 13 |
| 77 | 已启用版本：另起修订候选、确认停用（:140-147） | 同上 | `decide`（`revise` 带编辑、`retire`） | 同上；`retire` 需确认 | e2e 13 |
| 78 | 治理错误：`learning_conflict`、`confirm_learning_scope`、`confirm_public_learning`、`invalid_learning`、`material_overlap` | `messages.js` | — | — | V |

### 6.9 横向能力

| # | 旧功能 | 新实现 | 验收 |
|---|---|---|---|
| 79 | 全部错误码文案（`doc-reports.js:29-84`） | `messages.js`，中英成对；V 测试断言旧表的每个键都存在 | V |
| 80 | 普通 HTTP 无 `randomUUID` | `ids.js` | V；e2e 05、11、12 在非环回映射下运行 |
| 81 | 主题 | 外壳；报告侧删除自有主题按钮 | e2e 11 |
| 82 | 旧页面地址与书签 | **按负责人更正下线，不迁移**。原有数据通过规范地址访问（4.5）；旧地址返回真实 404，不打开任何报告界面 | e2e 11 |
| 83 | 窄屏与键盘（`viewport-acceptance.md`） | 4.7 | e2e 08（迁移）、11 |

## 7. 必须保持的不变量

1. **数据**：不迁移、不重写、不删除任何报告、章节、版本、评论、资料、绑定、建议、复盘、经验记录。前端不持久化业务数据；恢复缓冲区只在内存中保存当前用户未提交的文字（4.9.4）。
2. **ID**：项目 `doc-<uuid>` 生成规则、报告/章节/版本/资料 ID、版本标签 `rev-N` 与 `vN[.M]` 不变；AI 校审用版本 `id`，阅读、导出、对比用 `label`（与旧实现一致）；所有链接使用服务端 ID 或标签。
3. **接口契约**：请求路径、方法、字段名和含义与第 6 节一致。新代码不得调用旧界面未使用的写接口，只读接口除外，例如 `GET /events` 仅在需要时用于验收。
4. **权限**：按钮显示只依据 `allowedActions` 与 `caps`；服务端拒绝时显示服务端错误码文案，不在前端放宽或收紧规则。
5. **乐观锁**：`expectedStateVersion`、`baseVersion`、`baseStructureVersion`、`rowVersion`（空间、评论、绑定、经验）、`expectedRevisionId`、`expectedOpenComments` 全部原样传递。
6. **幂等**：每次状态动作带 `idempotencyKey`，失败重试沿用同一键（4.8）。
7. **冻结渲染**：正式版与过程版本只显示服务端返回的渲染结果；导出地址不变。
8. **普通 HTTP 与 HTTPS**：非环回普通 HTTP（`isSecureContext=false`）与安全上下文都能完成全部流程；写请求继续满足服务端的 Origin 检查（`requireWriteOrigin`），即同源 fetch。
9. **外壳行为**：不改外壳登录跳转、主题存储、语言切换、项目切换和其他视图的行为。

## 8. 分阶段提交（Codex）

每个提交独立可构建，并通过第 9 节的 G1–G4。在 C7 之前，旧界面保留、左栏仍指向旧页，新视图只能经 `/#/reports` 手动进入（仅开发分支内，不对用户发布）。

| 提交 | 内容 | 完成标准 |
|---|---|---|
| C1 外壳接入 | Vite 第二入口与动态分块空壳；`doc-reports-view.js`；`index.html` 的 section（含静态页头）与脚本；`app.js` 9 行钩子（含 `noSidebarViews`）；`harness-ui.css` 16 处登记；`01-views` 的 `TITLES`；`web/doc_reports_shell_test.go`；`webtest/tests/doc-reports-view.test.mjs`；Dockerfile 断言 | `/#/reports` 显示静态页头与占位；`go test ./web` 全部通过（含 `TestTopbarTitleHiddenWhenViewHasHeading`）；1280 与 390 下网格与第 2 节实测一致 |
| C2 基础层 | `route.js`、`http.js`、`messages.js`、`i18n.js`、`ids.js`、`SafeHTML`、`ReportSelect`、`HarnessSelect` 增量属性及其单测、`useResource`、`useTransition`、`usePolling`、`useLeaveGuard`；4.6 的静态守护测试 | V 覆盖：规范路由往返、旧式哈希不被识别、非 JSON 错误、401 清缓冲并跳转、UUID（无 `randomUUID` 分支）、重试键复用、离开四分支、缓冲区按用户/报告/章节/版本隔离、错误码全集、`toast` 类型 |
| C3 首页、项目与设置 | `ReportsHome`、`ProjectSpace`、`SpaceSetup`、`RoleMatrix`、`CreateReport`、项目级 `MaterialsPanel`/`KnowledgePanel`/`LearningsPanel`；`e2e/lib/harness-select.mjs` | 矩阵 1–13、31–40（项目级）、74；e2e 05 的设置部分改到新地址与新选择方式后通过 |
| C4 编写工作台 | `WriterWorkspace`（六面板保持挂载）、`SectionOutline`、`useSectionAutosave`、`ConflictResolver`、预览、标题、成员分工、工作台资料/知识（报告级）/经验面板、`AIPanel` 写作部分 | 矩阵 14–30、31–40（报告级）、41–43、46–48、74–77（工作台）；reducer 穷举测试；e2e 12 通过 |
| C5 校审与定稿 | `ReviewPanel`、`CommentsPanel`、AI 校审（`revisionRef`=`id`）、定稿与 `space.releases` 刷新、开启下一版、归档 | 矩阵 44–45、49–62；e2e 05、06、09 改到新地址与新选择方式后通过 |
| C6 版本、复盘与经验 | `VersionsPanel`、`DiffLines`、`ReleaseViewer`、`RsiPanel`、衍生报告与跨报告来源 | 矩阵 63–73、75–78；e2e 07、10、13 通过（13 处 `selectOption` 全部改为 `e2e/lib/harness-select.mjs`） |
| C7 切换与删除旧界面 | 左栏改为 `data-view="reports"`（无 `href`）；删除 `web/app/doc-reports.html`、整个 `web/app/doc-reports/` 目录、`webtest/tests/doc-reports.test.mjs`、`web/doc_reports_test.go`，不新增任何跳转文件；e2e 全部改用规范地址；新增 e2e 11；`docs/ai-doc-platform/README.md` 入口说明按 4.5 改写；`design.md` 更新 | 第 9 节全部门槛通过 |
| C8 自检记录 | `docs/ai-doc-platform/frontend-acceptance.md`：命令、结果、截图目录说明、静态与实测区分、未验证项、偏离 | 每个门槛有一行结果，失败如实记录 |

`e2e/lib/doc-reports.mjs` 的账号准备逻辑不变。Go 浏览器测试的启动器 `runReportBrowser` 只允许在测试文件内调整：把非环回主机映射从仅 05 扩展到 05、11、12，并按需增加 TLS 选项（见 G6）。

## 9. 验收门槛

### 9.1 隔离方式（Codex 自检与第 4 阶段验收相同）

`web/native-chat/` 被 `.gitignore` 忽略，`git archive` 不含它，而 `web/embed.go` 以 `all:native-chat` 嵌入。因此必须先在隔离树里构建前端，再运行任何 Go 编译或测试。

```bash
set -euo pipefail
repo=~/Repos/LoopForge
cand=<固定候选提交>
work=$(mktemp -d)
git -C "$repo" archive "$cand" | tar -x -C "$work"
# 依赖：写时复制克隆，不用符号链接，避免 Vite/Vitest 缓存写入主工作树
for d in chatbot e2e webtest; do cp -cR "$repo/$d/node_modules" "$work/$d/node_modules"; done
cd "$work"
export npm_config_offline=true npm_config_audit=false npm_config_fund=false
export GOFLAGS=-mod=readonly GOTOOLCHAIN=local GOSUMDB=off GOTELEMETRY=off
export GOPROXY=off            # 依赖已在模块缓存中；缺失即失败，不联网
export GOCACHE="$work/.gocache" TMPDIR="$work/.tmp"; mkdir -p "$TMPDIR"
unset AGENTFLOW_MYSQL_DSN DOC_REPORT_TEST_MYSQL_DSN AGENTFLOW_E2E_BASE AGENTFLOW_E2E_TOKEN
npm --prefix chatbot run build           # 产出 web/native-chat（含 doc-reports.js）
test -f web/native-chat/index.html && test -f web/native-chat/doc-reports.js
```

- 若本机模块缓存不在默认 `GOMODCACHE`，设置 `GOMODCACHE` 指向已有缓存，并改用 `GOPROXY=file://<缓存>/cache/download`，仍然不联网。若 `-mod=readonly` 因缺少 `go.sum` 条目失败，记录为失败，不改为 `-mod=mod`。
- 不运行 `npm ci`/`npm install`（会联网）；`node_modules` 缺依赖即记录失败。
- 只使用临时 SQLite、合成账号、本机 Chrome 和仓库已有的模型/知识库替身（`syntheticReportAI`、`fakeKB`）；只走环回网络。
- 不拉镜像、不连接真实数据库或服务、不使用真实凭据。
- 结束后检查主工作树 `git -C "$repo" status --short` 与开始时一致。

### 9.2 门槛

| 门槛 | 命令或检查 | 通过条件 |
|---|---|---|
| G0 范围 | `git diff --name-only c485b60..$cand -- internal migrations \| grep -v '_test.go$'` | 空 |
| G0 上游触点 | `git diff --stat c485b60..$cand -- web/app.js web/index.html web/app/harness-ui.css chatbot/vite.config.js chatbot/src/HarnessSelect.jsx e2e/ui/01-views.spec.mjs Dockerfile` | 只含 4.3 所列锚点；`app.js` ≤ 12 行变化，`harness-ui.css` ≤ 20 行变化，`HarnessSelect.jsx` ≤ 10 行变化 |
| G0 删除 | `test ! -e web/app/doc-reports.html && test ! -e web/app/doc-reports` | 通过；没有新增跳转文件 |
| G0 无旧链接（运行时与现行文档） | `git grep -n -e 'doc-reports\.html' -e '/app/doc-reports/' -- web chatbot/src internal cmd e2e/lib e2e/ui ':!web/native-chat' ':!*_test.go' docs/ai-doc-platform/README.md design.md` 的结果，再排除 `e2e/ui/11-report-shell.spec.mjs` 中带 `// retired-url-assertion` 标记的行 | 无结果。扫描包含全部新产品代码（`chatbot/src/doc-reports`、`web/app/doc-reports-view.js`）；只排除带标记的负向断言与 4.5 所列历史验收记录 |
| G0 无旧路由 | `rg -n "'#/r/'\|'#/p/'\|\"#/r/\|\"#/p/\|legacy" chatbot/src/doc-reports web/app/doc-reports-view.js` | 无结果（只生成 `#/reports/...`） |
| G0 规则 | `rg -n "<select\|type=\"date\"\|innerHTML\|hui-tokens\.css\|from \"\.\./api\|RichContent\|agentflow\.theme\|\?inline" chatbot/src/doc-reports` | 无结果；可见 `type="file"` 无结果（隐藏输入只在 `FileDropButton`）；`HarnessSelect` 只在 `ReportSelect.jsx` 中导入 |
| G0 编号 | `rg -n "randomUUID\|Math\.random" chatbot/src/doc-reports` | 只在 `ids.js` 有 `randomUUID` 判断；无 `Math.random` |
| G1 前端单测 | `npm --prefix chatbot test` | 全部通过（含现有 `HarnessSelect` 调用方测试） |
| G1 chatbot 覆盖率 | `npm --prefix chatbot run coverage` | 行覆盖率 ≥ 81%；`src/doc-reports/**` 自身 ≥ 85%，`useSectionAutosave`、`useLeaveGuard`、`useTransition` 分支 100% |
| G1 webtest | `npm --prefix webtest test && npm --prefix webtest run coverage` | 全部通过；行覆盖率不低于 `webtest/coverage-threshold.json`（`doc-reports-view.js` 计入） |
| G1 构建 | 9.1 中的构建与 `test -f` | 通过；入口 + 首次加载的分块 gzip 合计 ≤ 200 KB（记录实际值） |
| G2 外壳 | `go test ./web -count=1` | 通过（含打包守护、`TestTopbarTitleHiddenWhenViewHasHeading`、设计规范、`Hui`、`NoNativeDialogs`、新增 `doc_reports_shell_test.go`） |
| G3 后端未变 | `go test ./internal/repo ./internal/docreport ./internal/httpapi -run 'DocReport' -count=1` | 与基线同样通过 |
| G4 浏览器 | `DOC_REPORT_BROWSER_TEST=1 DOC_REPORT_BROWSER_MYSQL_DSN='' DOC_REPORT_TEST_WORD=1 DOC_REPORT_BROWSER_OUTPUT=$out E2E_CHROMIUM="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" go test ./internal/httpapi -run 'TestDocReport.*Browser' -count=1 -v` | 05–13 全部通过；05、11、12 各有非环回用例，断言 `isSecureContext===false` 与 `typeof crypto.randomUUID==='undefined'` |
| G4 视图名单 | 按仓库已有方式运行 `e2e/ui/01-views.spec.mjs`（本地临时平台） | 通过，`reports` 标题为「业务报告」 |
| G5 Word 不可用 | 同 G4 中的 `TestDocReportLocalWordUnavailableBrowser` | 显示不可用说明，无失效链接 |
| G6 HTTPS（建议） | 测试文件内为 `runReportBrowser` 增加 `DOC_REPORT_BROWSER_TLS=1`：使用 `httptest.NewTLSServer`，并给 Chrome 加 `--ignore-certificate-errors`，运行 05 | `isSecureContext===true`，流程通过；若未实现，在 C8 中标为未验证 |

### 9.3 新增与改造的 e2e 要点

- **选择方式改造（05、06、07、10）**：13 处 `selectOption` 改为 `e2e/lib/harness-select.mjs`。
  - 先用 `getByRole('button', { name: /^对比起点：/ })` 打开下拉，再用 `getByRole('option', { name: 'v1', exact: true })` 选择；不依赖 CSS 类名。
  - 06 中 AI 校审版本的选择额外断言请求体 `revisionRef` 为版本 `id`。
- **11 外壳**：
  - **接入与布局**：
    - 1280×900 与 390×844 下：`#reportsView` 激活，`body.no-sidebar`、`body.view-has-heading` 为真；
    - 顶栏 `.page-context` 隐藏，静态 H1 为「业务报告」；
    - 1280 下网格为 `56px` + 主区，无 304px 侧栏；390 下图标栏可见、主区左边界 56、宽 334、`scrollWidth`=390；
    - 从 `/` 在 390 下点击左栏「业务报告」进入。
  - **样式与 CSP**：
    - `/chatbot/assets/*.css` 的 `<link>` 存在；`button.harness-select` 与 `.harness-select-panel` 圆角 8px；
    - `#reportsView .button.primary` 背景为强调色；
    - 下拉浮层祖先带 `data-i18n-skip`；
    - 全程控制台无错误、无 CSP 违规。
  - **旧地址下线**（相关行带 `// retired-url-assertion`）：
    - 用真实服务器，不拦截路由：`request.get('/app/doc-reports.html')` 与 `/app/doc-reports/doc-reports.js` 均返回 404；
    - 浏览器打开 `/app/doc-reports.html#/r/<已存在报告ID>` 后，页面不含报告标题、编辑区或任何报告按钮，且期间没有发往 `/api/doc-reports/` 或 `/api/doc-report-spaces/` 的请求；
    - 打开外壳 `/#/r/<ID>`、`/#/p/<项目ID>` 时进入外壳默认视图，`#reportsView` 未激活，同样没有报告接口请求。
  - **原有数据经规范地址可达**：用测试准备阶段创建的同一项目、报告和正式版 ID，打开 `/#/reports/p/<id>`、`/#/reports/r/<id>`、`/#/reports/r/<id>/v/v1`，内容与接口返回一致。
  - **登录**：未登录打开规范报告深链 → `/login.html`；登录后 `/`；再次打开同一规范地址可见报告。
  - **主题**：偏好为 `system` 时进出视图后仍为 `system`，深浅色截图各一张。
  - **语言**：英文模式下左栏提示、`#pageTitle`、静态 H1 为「Reports」，报告界面文案为英文；中文报告标题、名为「需求」的资料名保持原样。
  - **键盘与动效**：全键盘完成「打开项目 → 打开报告 → 切换章节 → 切换到『经验』面板 → 回到编辑器继续输入」，编辑器内容不变；`reducedMotion: 'reduce'` 下无过渡。
- **12 编辑**（每个离开分支一个独立用例，用确定性哨兵）：
  - **冲突**：双会话改同一章节 → 冲突对比 → 合并保存，确认后保存，服务端版本号递增一次。
  - **输入法**：组合期间 2 秒内无 `PUT`，结束后 1.5 秒保存。
  - **分支 A**：保存完成后点左栏「需求列表」，无确认框，直接离开。
  - **分支 B**：输入后立即点左栏，`PUT` 正常返回，无确认框，离开后服务端正文为新文字。
  - **分支 C**：`page.route('**/sections/*', route => held.push(route))` 挂起 `PUT` 不放行；点左栏 → 出现「正在保存」确认框；选择「留在此页」后文字仍在、地址未变；之后放行挂起请求，状态变为「已保存」。本用例不断言恢复缓冲区。
  - **分支 D**：`route.abort('internetdisconnected')` 使 `PUT` 失败；点左栏 → 不离开，文字仍在；选择「放弃并离开」后回到报告，出现恢复提示并可恢复。本用例不断言服务端已保存。
  - **后退**：报告 A 有未保存且保存失败的文字时按浏览器后退 → 地址恢复为报告 A。
  - **缓冲区隔离**：同一浏览器换另一用户登录（整页跳转）后打开同一报告，无恢复提示。
  - **冻结**：送审后另一编写会话继续输入 → 冻结条，可复制文字。
  - **角色部分失败**：拦截第二个 `PUT /roles/:userId` 返回 500 → 该行显示失败；「创建报告」的候选人不含该成员。
  - **重试键**：用 `page.route` 先放行请求、再丢弃响应，制造「已提交但客户端失败」；重试送审后服务端只有一次 `submit` 事件（`GET /events`），两次请求的 `idempotencyKey` 相同。
- **13 治理**：
  - 矩阵中标为 e2e 13 的每一行至少一个断言，包括服务端拒绝时的文案，例如非上传者看不到「移除资料」，非交互令牌看不到「永久清除」。
  - 另含：
    - **跨报告来源**：同项目报告 A 发布 v1 后，报告 B 可「从正式版新建」并以 A 的 v1 为来源，B 的 `start_draft` 可选 A 的正式版；请求体 `seedReleaseId` 为 A 的 release `id`。
    - **定稿刷新**：在工作台定稿后不刷新页面，「开启下一版草稿」来源列表立即包含新版本。
    - **报告级知识绑定**：工作台「知识」面板新建绑定，请求带 `reportId`；项目页列表不显示该报告级绑定，或按服务端返回显示其范围。
    - **工作台经验审批**：在工作台「经验」面板批准一条候选，切换到「评论」再切回，未提交的审批表单内容保留。

### 9.4 第 4 阶段（Claude 最终验收）额外检查

1. 逐行复核第 6 节矩阵，每行要么有通过的用例，要么在 C8 中如实标为缺口。存在缺口时不得通过。
2. 抽查服务端动作计数：从服务端访问日志区分测试准备请求（账号、登录）与页面驱动的业务请求。
3. 正式快照、下载文件内容与基线一致：v1 和 v1.1 的 Markdown、HTML、Word 文本。
4. 上游合并演练：在临时副本中把候选合并到 `origin/main` 的本地引用，只允许出现 4.3 所列锚点的冲突，并记录冲突行数。
5. 报告中分别列出「静态检查」（源码、构建产物、扫描）与「实测」（浏览器、Go 测试），不把静态结论写成实测。真实模型、真实知识库、桌面 Microsoft Word 或 WPS 显示、读屏软件、手机 Safari 均不在隔离环境内，一律标为未验证，不得称为通过。
6. 普通 HTTP、原有数据经规范地址访问、三个角色的完整场景必须实测。
7. 无人指导任务脚本（第 4 阶段只能以脚本模拟；真人试用见第 11 节）：

   | 角色 | 任务 | 时限 |
   |---|---|---|
   | 管理员 | 新建项目，加入两名同事，A 编写、B 校审，开启「退回后必须再次校审」 | ≤5 分钟 |
   | 编写人 | 用标准模板建报告，写两章并引用采样记录，送审 | ≤10 分钟 |
   | 校审人 | 找到待处理报告，留一条评论，填写原因退回；修订后完成校审 | ≤8 分钟 |
   | 编写人 | 发布 v1 并下载 Word | ≤3 分钟 |

## 10. 回滚

- 只通过版本控制回滚：交付分支在 C7 之前的任一提交都包含完整旧界面；合并后发现问题时，回退 C7（或整个分支）即可恢复旧页面和旧左栏链接。
- 服务端与数据未变，回滚不需要数据操作。
- 用户界面中不保留「使用旧版界面」入口或开关。最终代码树中没有旧页面、旧目录或跳转文件；旧书签返回 404 属于预期行为，不作为回滚理由。

## 11. 已验证与未验证

| 已验证 | 方式 | 未验证（需 Codex 实现或第 4 阶段确认） |
|---|---|---|
| HEAD `c485b60` 与上游差异 | 静态 | 外壳 i18n 字典在加载器中同步扩展是否在所有页面成立 |
| 依赖版本 React 19.3.1、Vite 6.4.5 | 静态 | `HarnessSelect` 增量属性对现有调用方无影响（需 G1） |
| 旧界面在环回与非环回普通 HTTP 下的完整协作流程（spec 05） | 实测 | `HarnessSelect` 浮层与外壳 `HuiPopover`「同时只开一个浮层」规则的配合 |
| 外壳无侧栏视图在 1280/390 下的网格、图标栏、顶栏行为；有侧栏视图出现 304px 侧栏 | 实测（探针 spec，现有视图） | `#reportsView` 本身的布局（需 e2e 11） |
| 动态分块的组件 CSS 以 `<link>` 加载，外壳 CSP 下无错误；内联 `<style>` 亦被允许 | 实测（探针入口） | `harness-ui.css` 登记后报告按钮的实际外观 |
| `HarnessSelect` 浮层位于 `body`、不在 `data-i18n-skip` 内 | 实测 | `hui-tooltip.js` 对 `title` 的暂存是否与 React 更新冲突（计划要求优先用 `data-tip`） |
| `topbar_title_test.go`、`noSidebarViews`、Harness 名单、`toast` 类型、登录跳转、webtest c8 范围、`01-views` 名单、13 处 `selectOption` | 静态（源码） | 输入法组合在 CDP 模拟与真实中文输入法下的差异 |
| 旧界面全部动作与所用接口（第 6 节逐行来自源码），含 AI 校审用 `id`、阅读与对比用 `label`、跨报告 `seedReleaseId`、定稿后刷新 `space.releases` | 静态 | 真实 HTTPS 反向代理；手机 Safari、触屏软键盘、读屏软件 |
| 服务端 HTML 已转义 | 静态 | 真实业务人员的无人指导试用、真实模型与知识库、桌面 Word/WPS、MySQL 部署 |
| 静态文件缺失时走 NoRoute → `studioFileServer` → `http.FileServer` 404，无应用回落；外壳未登记的哈希回到默认视图 | 静态（`server.go:766-779`、`studio.go`、`restoredView`） | 删除旧页面后的 404 与「不打开报告界面」需由 e2e 11 实测 |

## 12. 范围冲突与决定

| 冲突 | 决定 |
|---|---|
| 「最终不留旧界面」与开发期间需要对照 | 旧界面只在 C1–C6 的开发提交中存在，不对用户发布；C7 删除。回滚靠回退提交 |
| 负责人「旧链接也不要了」与已分发的书签、聊天记录或文档中的旧地址 | 不保留跳转。旧地址返回真实 404；用户需从左栏「业务报告」进入，或使用新的规范地址。数据与标识不受影响。发布说明中应提示这一变化，由 Jian 决定是否发出（本计划不发送任何通知） |
| 「无旧链接」与历史验收记录、负向断言必须写出旧路径 | 历史验收记录作为带日期的证据保持原样；e2e 11 的负向断言以 `// retired-url-assertion` 标记。二者只在 G0 扫描中按名单排除，其他位置一律不得出现旧路径 |
| 「使用现有 React 组件」与外壳原生页面没有 React | 只为报告视图引入 React 嵌入入口（已有 `prompt-editor.js` 先例），不改写外壳和其他页面 |
| Harness 外观只对登记视图生效 | 在 `harness-ui.css` 名单中登记 `#reportsView`（16 处单行插入），这是 `design.md` 规定的登记方式；不另写一套按钮样式 |
| `HarnessSelect` 浮层逃出翻译跳过区、部分文案写死中文 | 给 `HarnessSelect` 增加向后兼容的可选属性（约 6 行），不复制组件 |
| 「复用外壳项目创建」与外壳向导面向代码仓库（`project-wizard.js` 多步含仓库） | 保留报告专用的精简新建项目表单，调用同一 `POST /api/projects`，ID 规则不变；不修改上游向导 |
| 「一次保存分工」与服务端只有逐人接口 | 前端串行调用并逐行展示结果，完成后以服务端为准；不新增后端批量接口 |
| 跨项目「待我处理」与服务端只有按空间的队列 | 首页对用户所在、已开启空间的项目并发调用（≤4 个并发），并显示加载失败的项目；不新增后端接口。左栏待办徽标不在本次范围 |
| 报告深链与外壳登录不保留深链 | 沿用外壳行为（登录后回首页），不新增返回参数，避免开放重定向与全局行为变化；e2e 11 明确验收这一行为 |
| 外壳翻译器改写文本节点与 React 管理 DOM | 根节点与浮层 `data-i18n-skip`，文案显式双语；外壳对话框与提示不拼接用户内容 |
| 外壳原生控件增强与 React 管理 DOM | 树内不出现会被增强的元素（4.1） |
| `chatbot` 与 `webtest` 覆盖率门槛 | 新代码自带测试，不降低任一门槛 |
| 名称「业务报告」与业务领域页「导出报告 → 业务报告-日期.html」相近 | 保留本分支已用的「业务报告」以免改动已验收文档和用户习惯；英文为「Reports」。是否改名由 Jian 决定，改名只涉及文案 |
| 上游 `app.js`、`index.html` 已漂移 | 按函数与选择器锚点改动，并做合并演练（9.4） |

## 13. 请第 2 阶段确认的修订点

1. 4.1 的静态页头加 React 区 H2 的结构是否满足外壳顶栏规则与可访问性（一个 H1）。
2. 附录 A 中两项有证据的异议（窄屏图标栏、内联样式与 CSP）是否接受；若不接受，请给出可复现的反例（视口、视图、CSS 文件与行）。
3. `harness-ui.css` 16 处登记与 `HarnessSelect` 增量属性是否可接受为最小上游改动。
4. 4.9.2 离开四分支与 9.3 的确定性哨兵是否足以覆盖保存挂起、失败与成功三种结果，且不相互依赖。
5. 4.5 与 G0 对历史记录、负向断言的排除名单是否过宽或过窄。

## 14. 给 Codex 的约束

- 从 `c485b60` 开始，在 `ai-doc-platform` 上按 C1–C8 顺序提交；每个提交信息说明对应的矩阵行号。
- 不修改本计划；对计划的偏离写入 `frontend-acceptance.md` 的「偏离」节，并说明原因。
- 不推送、不开合并请求、不部署、不访问真实数据或凭据、不拉取镜像。
- 不改动 `implementation-plan.md`。
- 交付时给出固定候选提交号、自检命令输出摘要和截图目录说明。

## 附录 A　第 2 阶段复核意见处理（Gemini 4 Carbon，CONDITIONAL GO）

| 编号 | 意见要点 | 核实结论 | 处理位置 |
|---|---|---|---|
| P0-1a | `reportsView` 缺静态页头标记，`topbar_title_test.go` 失败、顶栏标题重复 | **成立**。测试要求除 `flow`、`collaboration` 外每个静态视图含 `page-heading` 等标记（`web/topbar_title_test.go`） | 4.1、4.3、5、8 C1、9.2 G2、9.3（11） |
| P0-1b | 桌面 `noSidebarViews` | **成立**。实测未登记视图出现 304px 二级侧栏（第 2 节） | 4.1、4.3、9.3（11） |
| P0-1c | 窄屏优先级与网格：390px 主区可能掉进 56px 列；移动端图标栏隐藏后缺入口 | **部分成立，主体有异议**（见下） | 3、4.7、9.3（11） |
| P0-1d | 多入口动态 import 的 CSS 需确定加载，不能只靠「不兼容的」内联样式 | **加载确定性成立，「内联不兼容」有异议**（见下）。已改为动态分块 + `<link>`，弃用 `?inline` | 1、2、4.1、4.2、4.6、9.2 G0 |
| P0-1e | Harness 按钮样式名单不含 reports | **成立**（`harness-ui.css:80,141,153-235`） | 4.1、4.3、4.6、12 |
| P0-1f | 核实 React/Vite 版本（摘要称 React 18） | **有异议**：React 19.3.1、Vite 6.4.5（见下） | 1、2 |
| P0-2a | §5.2/5.3 与 §6 一致，六个面板 | **成立**。第 1 版原型只画了四个；旧工作台抽屉为六个 | 5.2、5.3、6.4、6.8 |
| P0-2b | 报告级知识绑定、工作台经验审批、切换不卸载编辑器 | **成立** | 5.2、6.4（37、40）、6.8（74、75）、9.3（11、13） |
| P0-2c | AI 校审用 `revision.id`，对比与获取版本用 `label` | **成立**（`ai.js:323-333`、`review.js:336-361,386`） | 3、4.5、4.10、6.5（44、47）、6.7（63–65）、7、9.3 |
| P0-2d | 同项目跨报告 `seedReleaseId`、定稿后刷新 `space.releases` 的显式回归 | **成立**（`review.js:28-33,152-158`、`doc-reports.js:640-647`） | 4.8、5.3、6.2（12）、6.7（59、60）、9.3（13） |
| P0-3a | `git archive` 不含被忽略的 `web/native-chat`；先 Vite 构建再 Go | **成立**（`.gitignore:18`、`embed.go`） | 3、9.1 |
| P0-3b | 依赖缓存、只读标志、webtest 覆盖率 | **成立**；另发现第 1 版符号链接方式会写主工作树被忽略目录，已改为克隆 | 2、9.1、9.2 G1 |
| P0-3c | 无旧链接扫描只针对运行时导航/路由，排除负向断言与必要历史记录；不伪造 404；不排除新产品代码 | **成立**。第 1 版全仓库扫描会与 e2e 11 负向断言自相矛盾 | 4.5、9.2 G0、9.3（11）、12 |
| P1-4 | `HarnessSelect` 浮层逃出 `i18n-skip`；用户数据不被翻译；改造 `selectOption`；`01-views` 注册 | **成立**（实测浮层在 `body`；13 处 `selectOption`；`TITLES` 无 reports） | 3、4.2、4.3、4.6、9.3 |
| P1-5 | 离开守卫覆盖子路由、跨视图、项目切换、后退前进；分支区分；缓冲区隔离与清理；确定性哨兵 | **成立**；项目切换经核实不卸载报告视图，处理为「不构成离开」 | 4.9.2–4.9.4、6.3（30）、9.3（12） |
| P1-6a | `toast` 类型应为 `ok`/`err` | **成立**（`web/app.js:116`） | 3、4.4、4.8 |
| P1-6b | 字典在首次翻译前同步注册「业务报告」 | **成立**，第 1 版已采用同步方式，此版写明时机与验收 | 4.3、4.7、9.3（11） |
| P1-6c | 未登录 / 401 的深链与开放重定向 | **成立**；选择与现有外壳一致（登录后回首页），不新增参数 | 4.8、9.3（11）、12 |
| P1-6d | 角色部分失败后，`CreateReport` 只取服务端已保存分工 | **成立** | 4.8、5.1、6.1（7）、6.2（12）、9.3（12） |
| 总结 | 保留普通 HTTP、原数据、三角色场景；区分静态与实测；真实模型/知识库/桌面 Word WPS 不冒称通过 | **采纳** | 9.4（5、6）、11 |

### A.1 有证据的异议

1. **窄屏「主区掉进 56px 列」「移动端图标栏隐藏后缺入口」**：在 `c485b60` 外壳中未复现。
   - 证据：本机 Chrome 390×844 下，无侧栏视图 `issues`、`approvals` 与有侧栏视图 `evolution` 均测得网格 `56px 334px`，图标栏 `display:flex`（x=0、宽 56），主区 x=56、宽 334，`scrollWidth`=390，左栏 `#railDocReportsEntry` 可见。
   - 原因：`chat-codex.css:200-205` 的 `body .platform-rail{display:flex!important}` 与 `body .app-shell{…56px…}` 优先级高于 `frame.css:16` 的隐藏规则。
   - 风险确实存在：该行为依赖两条 `!important` 的优先级。因此保留为 e2e 11 的回归断言（4.7、9.3），不另写报告专用窄屏外壳样式。
2. **「内联样式不兼容」**：外壳页面实际 CSP 为 `style-src 'self' 'unsafe-inline'`。在该 CSP 下，脚本插入的 `<style>` 实测生效，控制台无违规。
   - 尽管如此，本版接受「确定加载」的要求，改用动态分块 `<link>`（已实测），不再使用 `?inline`。
3. **React 18**：`c485b60:chatbot/package.json` 与已安装包均为 `react`/`react-dom` 19.3.1、`vite` 6.4.5，计划沿用该版本，不降级、不升级。
