# 报告模块：只删旧版软件兼容代码 · 可安全执行的计划（修订 2，已复核）

| 项目 | 内容 |
|---|---|
| 用户指令原文 | 「不考虑旧版本的兼容性，所以旧版本代码都删掉，只留最新的，但是别影响新的版本」 |
| 协调方纠偏（本修订依据） | 只删**旧版软件兼容代码**，不影响最新版。人工参与、评论、修订、归档、知识、经验、单章建议等最新版可用能力不整体标旧。签发重试与收尾、前驱交付门控、同快照重派是已验能力，原样保留。不新增旧格式适配层，旧数据零删除，不改迁移和预检，不动运行实例 |
| 文档性质 | 计划，只改本文件；不改应用代码。第 1 版草稿范围过宽，已由修订 1 整体替换；修订 2 根据 Claude 正式复核（§8）补正 |
| 复核状态 | 用户指示本轮由 Claude 完成方案复核（Antigravity 额度恢复后再用）。修订 1（`1fddfe54…f9a5`）复核结论：有条件通过，须补正 §8 所列 6 项；修订 2 已补正，结论 **GO** |
| 授权 | 用户已要求删除旧链接和旧版专属兼容代码，且不影响新版。切片 A、B 都是获授权的可逆本地清理，**无需再分别审批**；会减少现有功能或含义模糊的 P1、P4 留在范围外，不阻断 |
| 基线 | 已验候选 `/private/tmp/lf-report-settled.F0r2BW`（只读），清单 `FILES.sha256` 摘要 `7206b87e598a073ba2d5024cddd2834ab4d31ff7ff77791528793a62d4e488de`，Git HEAD `720cc706` 加未提交改动。2026-12-02 核对：工作树按该清单逐个比对 4,137 个文件，0 处不一致 |
| 角色 | 计划 Claude；复核 Antigravity Gemini；编写 Codex；验收先 Claude，后 Antigravity |

---

## 0. 结论

1. 经调用链追踪，**能证明「只为兼容旧版软件而存在」的代码只有两处，全部在前端**，分为两个切片（已获授权，Codex 一次实施）：
   - **切片 A**：「服务器没有 AI 流程接口」时的回落分支（旧服务器兼容）；
   - **切片 B**：旧版项目标签链接的别名（旧链接兼容）。
2. 后端（repo、httpapi、engine、docreport）、迁移、预检、数据，本次**都不删除**：没有找到闭合可证的旧版专用实现。
3. 手动流程、评论、归档、历史报告转 AI、知识、经验、单章建议，在最新版界面都有真实入口，**全部保留**（§3）。
4. 有疑点的四项单列在 §4，不在本次范围内，也不阻塞 A、B。
5. 两个切片的改动都很小，删除后最新版的流程、接口、数据都不变；验收仍要求跑完整的最新版回归（§6）。

---

## 1. 判定规则

一段代码只有**同时满足**下面三条，才算「旧版专用兼容代码」，可以纳入删除：

| 条件 | 含义 |
|---|---|
| C1 目的 | 它的存在理由是兼容旧版软件：旧服务器、旧前端、旧链接、旧数据格式 |
| C2 闭合 | 在最新版中，触发它的条件不会出现，或者它读取的东西不会由最新版产生；这一点由当前仓库的代码或构建方式证明，而不是由名字或注释推断 |
| C3 无副作用 | 删除后，最新版任何角色、任何流程的可见行为和数据都不变；只有旧条件下的行为改变，而且改变的方向是「明确报错或找不到」，而不是静默降级 |

**不适用的情形**：
- 名字里带 legacy 或旧，但最新版在用的，例如 `internal/engine/legacy_handoff.go`；
- 同一新版里的 v1 / v1.1 冻结、修订、导出；
- 共享上游模块；
- 安全机制；
- 空库安装需要的旧编号迁移。

---

## 2. 删除切片（已获授权，一次实施）

### 2.1 切片 A：删除「服务器没有 AI 流程接口」时的回落

**证据（当前仓库）**：

| 编号 | 事实 | 位置 |
|---|---|---|
| A-E1 | 接口文档写明，这些回落是为「后端未实现本文接口」而设，并要求上线后已实现的路由不得返回无 `code` 的 404 | `docs/api/doc-report-pipeline.md:27`、`:276`、`:484-492`、`:548-552`、`:567` |
| A-E2 | 前端与后端打进同一个二进制，前端资产随服务端嵌入，不会出现「新前端配旧后端」 | `web/embed.go:5`（`//go:embed … all:native-chat`） |
| A-E3 | 报告全部接口无条件注册，不受开关或构建标签控制 | `internal/httpapi/server.go:576` → `registerDocReportRoutes`（`internal/httpapi/doc_reports.go:26-89`） |
| A-E4 | 报告接口的「不存在或无权」统一返回带 `code:"not_found"` 的 404，不会被识别为「未部署」 | `internal/httpapi/doc_reports.go` 的 `reportError`；判定函数 `chatbot/src/doc-reports/pipeline.js:12-13` |
| A-E5 | 以上回落在同一个二进制里永远不会触发（C2）；触发时用户看到的是静默降级（手动工作台、隐藏设置、转查 `/queue`），违背「不回落成假结果」 | 同上 |

**删除清单（只删以下内容）**：

| 文件 | 删除内容 | 删除后行为 |
|---|---|---|
| `chatbot/src/doc-reports/pipeline.js` | 导出 `isUndeployed`（`:10-13`）；`conversionError` 中 `status === 405 \|\| (status === 404 && !code)` 的「此服务器版本尚未开放历史报告转换」分支（`:178-185`） | 405 或无 `code` 的 404 走通用错误文案 |
| `chatbot/src/doc-reports/Task.jsx` | `ReportPage` 中 `if (isUndeployed(e)) return { manual: true, undeployed: true }`（`:66`）及相关注释（`:57-58` 的「or a server without the pipeline API」）；`isUndeployed` 导入（`:7`） | `GET /pipeline` 出错时显示错误和重试；`{pipeline:null}` 的手动报告**仍进入原工作台**（保留，§3） |
| `chatbot/src/doc-reports/Composer.jsx` | `:22` 的回落、`:53-54` 的 `undeployed` 变量、`:263`、`:274` 中对它的引用、`:304-318` 的「此服务器尚未启用 AI 报告流程」提示、`isUndeployed` 导入（`:5`）。**同时补正** `Readiness`（`:293-303`）：现有的错误分支只是 `role="status"`、`data-tone="idle"` 的一行文字，没有重试，必须改为 `role="alert"`、`data-tone="bad"`，显示错误文案并带「重试」按钮（调用 `ready.retry`，需把 `retry` 传给 `Readiness`）。**不得修改**签发人回退相关的 `:32-33`、`:43`、`:90`、`:250-254`（§4 P1） | 预检失败时明确显示错误和重试；没有预检结果时「交给 AI 开始」保持禁用（`:54`、`:263` 的现有条件 `!!r && r.ready`、`!r`） |
| `chatbot/src/doc-reports/AiConfig.jsx` | `:15` 的回落与 `:21` 的 `loaded.value === null` 隐藏；`isUndeployed` 导入（`:3`）。**同时补正** `:22-23`：现有错误分支只有 `<p role="alert">`，没有重试，改为与 `ui.jsx` 的 `Loading`（`:35-45`，错误文案加「重试」）一致，可以直接 `return <Loading resource={loaded} />` | 读取失败时显示错误和重试，不再静默隐藏 |
| `chatbot/src/doc-reports/Project.jsx` | `Decisions`（`:673` 起）中 `/decisions` 未部署时转查 `/queue` 的 `legacy` 分支（约 `:680-690`），以及渲染 `legacy` 行与空态判断（约 `:695`、`:716-722`）；`isUndeployed` 导入（`:22`） | 「待我决定」只读 `/decisions`。**`/queue` 接口及首页 `loadQueue` 对它的使用保留**（`Project.jsx:25-40` 属于最新版首页） |
| `chatbot/tests/doc-reports-pipeline.test.jsx` | 测试「reports fall back to the hand-written workbench when the pipeline API is absent」（`:987`）与「the composer cannot start on a server without the pipeline」（`:1065`）；`:215-216` 的 `isUndeployed` 断言；`:1038` 的 405 断言；`:1131` 用例中 `/decisions` 未部署转 `/queue` 的部分（`:1142-1143` 起）；`:1313` 用例中「without the API」隐藏部分（`:1347` 起）。不再被引用时删除 `notDeployed`（`:30`） | 改为断言：同样的错误显示错误和重试，不出现手动工作台，不转查 `/queue` |
| `docs/api/doc-report-pipeline.md` | `:27` 的「未部署探测」条目改写为：「已实现的路由不得返回无 `code` 的 404；前端遇到无 `code` 的 404 时按通用错误显示并提供重试，不回落」（**保留**这条约束，只删回落描述）；删除 `:276` 末句、`:548-552` 的「未部署时的回退行为」、`:567` 中「或未部署时」；`:484-492` 表格去掉 404 回退描述，并把过期的「**待实现**」改为现状 | 文档与实现一致 |

**错误码的显示（删除后，复核已核对）**：`http.js` 的 `api()` 对 401 或 `authentication_required` 会跳转登录页；403 `forbidden`、404 `not_found` 显示 `messages.js:11-13` 的文案；无 `code` 的 404 或 405 显示「服务暂时不可用（HTTP n）。请稍后重试。」。四个受影响位置都必须带重试：`ReportPage` 与「待我决定」使用 `Loading`（`ui.jsx:35-45`，已有重试）；`Composer` 预检与 `AiConfig` 按上表补正。

**不在切片 A 内（明确保留）**：
- `{pipeline:null}` 时进入 `Workspace`；
- `ConvertBanner`；
- `/queue` 接口；
- 首页队列；
- `viewFrom` 对签发封套的归一化（属于最新版合同）。

### 2.2 切片 B：删除旧版项目标签链接的别名

**证据（当前仓库）**：

| 编号 | 事实 | 位置 |
|---|---|---|
| B-E1 | 旧版（HEAD `720cc706`）的项目标签是 `queue`、`materials`、`knowledge`、`learnings`、`settings` | `git show 720cc706:chatbot/src/doc-reports/route.js` 第 16–28 行 |
| B-E2 | 最新版把前三个保留为别名，注释写明是为了「Earlier tab names stay valid」 | `chatbot/src/doc-reports/route.js:16-27`、`:43` |
| B-E3 | 最新版自身不生成这些链接：前端 `projectRoute()` 只传 `settings` 或当前标签值；服务端唯一的报告链接是 `#/reports/r/<id>` | `chatbot/src/doc-reports/*.jsx` 中 `projectRoute(` 的 8 处调用；`internal/httpapi/run_control.go:39` |
| B-E4 | `focus` 只由 `materials` / `knowledge` 别名产生，只被 `ProjectContext` 用来滚动定位 | `route.js:43`、`Project.jsx:552`、`Project.jsx:647-654` |

**删除清单**：

| 文件 | 删除内容 | 删除后行为 |
|---|---|---|
| `chatbot/src/doc-reports/route.js` | `projectTabs` 中的 `queue`、`materials`、`knowledge` 三项与注释（`:16-17`、`:24-26`）；`focus` 字段（`:43`）。表结构改为只认自有键：用 `Set` 或 `Object.hasOwn` 判断，**不得**再用普通对象下标（`projectTabs[tail ?? ""]`）。复核实测：现有实现把 `#/reports/p/x/constructor`、`/__proto__`、`/toString`、`/hasOwnProperty`、`/valueOf` 解析成 `{page:"project", id:"x"}` 且没有 `tab`，原因是读到了原型上的属性；改写后这些都必须返回 `null` | 三个旧链接和上述原型键都解析为 `null`，由 `DocReportsApp.jsx:20-24` 显示「找不到此页面」和报告首页；`""`、`decisions`、`context`、`learnings`、`settings` 不变 |
| `chatbot/src/doc-reports/Project.jsx` | `ProjectContext` 的 `focus` 参数与滚动定位副作用（`:647-654`），以及调用处的 `focus={route.focus}`（`:552`）。`id="dr-ctx-materials"`、`id="dr-ctx-knowledge"`（`:663`、`:666`）可以保留，不影响行为 | 无可见变化（只有别名会传 `focus`） |
| `chatbot/tests/doc-reports-pipeline.test.jsx` | 测试「parses task sub-routes and keeps earlier project tab names on this route」（`:112`）中 `:138-149` 的别名断言 | 改为断言：三个旧链接返回 `null`；`constructor`、`__proto__`、`toString`、`hasOwnProperty`、`valueOf` 返回 `null`；`""`、`decisions`、`context`、`learnings`、`settings` 解析出正确的 `tab`；`/tasks` 仍为 `null`。测试名去掉「keeps earlier project tab names」 |
| `docs/api/doc-report-pipeline.md` | `:566` 中「旧 `#/reports/p/<id>/queue\|materials\|knowledge` 仍能解析」一句 | 与实现一致 |

**风险**：用户收藏的旧标签链接会落到「找不到此页面」。这是 C3 允许的方向，属于用户已明确要求的「删旧链接」，已获授权；新版标签不受影响（R10 验证）。

### 2.3 两个切片共同遵守

- 不改 Go、迁移、预检、数据；不改 `chatbot/src` 中切片以外的文件，样式文件也不改。
- 删除后用 `grep -rn "isUndeployed\|undeployed\|notDeployed"` 和 `grep -rn "\"queue\"\|\"materials\"\|\"knowledge\"\|route.focus"` 核对 `chatbot/src`、`chatbot/tests`、`e2e`、`webtest`、`web/app` 都已无残留引用。`/queue` 接口路径和资料、知识面板名称是最新版的正常用法，逐个列出后排除。
- 不新增任何旧格式适配层，也不新增只读视图。

---

## 3. 保留：最新版能力与共享模块（附入口证据）

| 能力 | 处理 | 入口证据 | 说明 |
|---|---|---|---|
| 手动创建与手动流程（送审、认领、校审、退回、发布、开新稿）、手动工作台编辑 | 保留 | 最新版项目页的「手动创建报告」开关 → `CreateReport`（`Project.jsx` 约 `:560-580`）；`{pipeline:null}` 进入 `Workspace`（`Task.jsx:69-80`）；接口 `POST /doc-report-spaces/:pid/reports`、`/actions/{submit…unarchive}`（`doc_reports.go:37`、`:57-59`） | 前一版方案 §13 明确要求保留；属于最新版能力 |
| 评论与讨论 | 保留 | `Review.jsx` 的 `Comments`（经 `Workspace`）；签发预检 `expectedOpenComments`（`doc_report_decisions.go:110`）与 `release()` 计数（`doc_report_transitions.go:193-202`） | 签发合同依赖 |
| 归档与取消归档 | 保留 | 工作台动作；`archived` 状态在资料面板中只读显示（`Panels.jsx:355`、`:412`） | |
| 人工介入编辑、合并 | 保留 | `TaskDraft` 的 `InterveneEditor`（`useEditor`）；`needs_merge` 门禁 | `caps.edit` 未下发属于已知缺口，见 §4 P5，不在本次处理 |
| 历史 / 手工报告转 AI（`POST /doc-reports/:id/pipeline`、`ConvertBanner`、`convertPipeline`） | 保留 | 最新版手动创建的报告同样以 `{pipeline:null}` 出现并可转换（`Task.jsx:69-74`、`doc_report_convert.go`） | 不满足 C2：它服务最新版自己产生的手动报告。用户只允许「旧手工报告转 AI 的适配器可纳入删除」，经核对没有只服务旧报告的独立部分；405 / 404 回落分支已放入切片 A |
| 知识绑定（报告级） | 保留 | 项目上下文中的 `Knowledge` 面板（`Panels.jsx:112` 起，经 `Project`）；接口 `/knowledge`、`/doc-report-knowledge/*` | 新版上下文对知识绑定返回 `422 knowledge_unavailable`（`doc_report_context.go:27-28`），但面板与接口在最新版可用，不纳入 |
| 项目经验与发布复盘（RSI） | 保留 | `#/reports/p/<pid>/learnings` 标签（`route.js:22`）、`Learnings` 面板；版本页 `Retrospective`（`Versions.jsx:172` 起） | 最新版可达 |
| 单章 AI 建议 | 保留 | `Suggestions`（经 `Workspace`、`Versions` 的 `ModelChoice`）；接口 `/ai/*`、`/doc-report-suggestions/*` | 最新版手动报告可达 |
| 签发收尾与重试（自动对账、`retry-signoff`、`signoffRecovery`） | 保留并补验 | `doc_report_signoff.go`、`engine/report_run.go`、`TaskDecision.jsx` 的 `useSignoffClock` | 已验能力（7206b87e），原样保留 |
| 前驱交付门控、同快照重派（`CompleteReportDelivery`、`recoverDispatchIssue`、`refreshContext` 门控） | 保留并补验 | `doc_report_delivery.go`、`doc_report_dispatch.go:43-47`、`doc_report_ingest.go` 的 `reportIssueDelivered` | 已验能力；见 §4 P3 |
| v1 / v1.1 冻结、修订、对比、三格式导出、引用 | 保留 | `release`、`seed`、`startDraftFromRelease`、`freeze`、`docreport/{version,export,markdown,word}.go` | 同版本内的版本概念 |
| 详情读取（含前次 P1 的 `mergeBaseline` 修复） | 保留 | `doc_reports.go` 约 `:604` | 已验修复 |
| 引擎守卫、写入来源校验、测试中继隔离、幂等回执 | 保留 | `report_run_managed`（`engine/report_run.go`、`httpapi/dispatch.go`、`doc_report_derived.go`）；`relay_test_adapter` 构建标签 | 安全机制 |
| 迁移 `001–056`、预检脚本、`report_test_seed.go`、`opentest.go` | 保留，**不改** | `migrations/`、`docs/ai-doc-platform/database-preflight*.sql` | 空库安装与运维 |
| 已纳入与未纳入 Git 的旧版文档 | 保留，**不删** | `docs/ai-doc-platform/*` | 文档不是兼容代码；见 §4 P4 |

---

## 4. 待进一步判断（不阻塞切片 A、B）

| 编号 | 疑点 | 现有证据 | 为什么暂不删 | 解除条件 |
|---|---|---|---|---|
| P1 | `Composer` 在项目还没有签发人时，退回列出校审人供选择（`Composer.jsx:32-33`、`:43`、`:90`、`:250-254`）；接口文档称其为「没有 signer 时回退为显示 reviewer 资格者」（`doc-report-pipeline.md:486`） | 最新版服务端创建任务时要求签发人具备 `signer` 资格（`doc_report_tasks.go` 的 `newPipelineTask`，`w.granted(id, "signer")`）；选中没有签发资格的校审人会被 422 拒绝 | 这既是旧服务器兼容，又影响最新版没有签发人的项目的提示与选择，属于混用；删除会改变最新版界面 | 用户决定：删除回退，改为「没有可选签发人，请管理员授予」（与 `Convert.jsx:256-262` 的做法一致）；或保留现状 |
| P2 | 签发对账中对旧格式记录的放行：`record.ReleaseID == ""` 时跳过校验（`doc_report_signoff.go` 的 `signoffWork`），以及 `RevisionConflict == nil` 时按错误文本判断能否重试 | 最新版签发事件总是写入 `releaseId` 等字段（`doc_report_decisions.go:193-195`），控制结果总是写入 `revisionConflict`（`doc_report_decisions.go` 的 `RecordReportControlResult`） | 涉及已验的收尾恢复机制；删除会改变旧记录的恢复行为。协调方要求不借机改变恢复机制 | 证明部署库中不存在这类旧记录（只读查询，由运维在副本库执行），且复核同意后，再单列切片 |
| P3 | `recoverDispatchIssue`：恢复修复前的旧代码留下的 C2 派发失败 | 新代码在 C2 预约时会重新打开工作项（`reopenReportIssue`），迟到回调按运行 ID 与快照 ID 隔离（`doc_report_delivery.go` 的 `CompleteReportDelivery`）。从代码推断最新版不会再产生「工作项已交付闭环」的派发失败，但尚未证明 | 这是已验能力「同快照重派」的一部分；协调方要求先原样保留和补验 | 不在本计划处理 |
| P4 | 旧版里程碑验收文档（`m1-4-acceptance.md`、`frontend-acceptance.md`、`viewport-acceptance.md`、`word-export-acceptance.md`、`archived-learning-acceptance.md`、`water-pilot/`）；未纳入 Git 的 `implementation-plan.md`、`frontend-implementation-plan.md` | 内容是旧版的验收记录与计划 | 不是兼容代码；未纳入 Git 的文件删除后无法恢复 | 用户另行决定是否整理文档；未纳入 Git 的文件只能移到用户指定的仓库外位置，**不得永久删除** |
| P5 | 已知的最新版缺口：`caps.edit` 后端从不下发，「介入编辑」按钮不出现；流程期间章节 `PUT` 返回 403；手机端状态卡片在「进度」标签中 | 前几轮验收记录 | 不是旧版代码 | 单独立项，不得借本次删除改变 |

---

## 5. 不变量（任何切片都不得违反）

1. **数据**：零删除、零改写。不新增迁移，不改 `migrations/` 和预检脚本，不运行任何 `DELETE` / `DROP` / `UPDATE`，不加启动自愈逻辑。
2. **环境**：不连接、不重启、不读写 18090 / 18092 的实例与数据库；不推送、不部署、不开付费额度；不改冻结候选 `/private/tmp/lf-report-settled.F0r2BW`。
3. **代码**：切片以外的文件不动；不新增旧格式适配层；不改变最新版任何接口的请求或响应。
4. **浏览器**：不使用日常 Chrome 及其配置目录。

---

## 6. 执行与验收

### 6.1 隔离工作快照与新 SHA（Codex）

1. 新建 `/private/tmp/lf-report-legacy-compat.<随机>`，用 `cp -cR` 从当前工作树取得基线，先按 `7206b87e…` 清单逐个核对，必须 0 处不一致；原工作树的 `git status` 前后不变。
2. 在快照中实施切片 A 与切片 B（均已获授权），每个切片单独记录改动文件。
3. 用与 `/private/tmp/lf-report-settled.F0r2BW/freeze.py` 相同的方法冻结，得到**新清单摘要**，再从 `build/` 离线构建普通与测试中继两个二进制，记录两者的 SHA-256。
4. 交付 `delta.json`：相对 `7206b87e` 的每个改动文件、它的新旧摘要，以及对应本文 §2 的哪一行。预期**只有** §2 列出的前端、测试和接口文档文件，没有任何 Go、迁移或数据文件。
5. Claude 与 Antigravity 只对这一个新摘要验收；任何后续改动都必须重新冻结、换摘要。

### 6.2 自动化门禁（Codex 交付前通过；Claude 独立重跑）

| 门禁 | 要求 |
|---|---|
| 残留引用 | §2.3 的 `grep` 检查，结果为空或只剩逐条说明的合法用法 |
| 前端 | `npx vitest run` 全部通过（基线 70 个文件、664 个用例，减去删除的用例、加上替换的用例，数量写入证据）；`vite build` 产物清单及摘要写入证据；`go test ./web/...`、`webtest` 通过 |
| Go（证明后端未受影响） | 普通构建和 `relay_test_adapter` 构建下 `go vet` 与报告相关 `go test`（`./internal/repo`、`./internal/httpapi`、`./internal/engine`、`./internal/docreport`）通过；`TestReportRelayNativeDispatch` 分进程重复 40 次，0 失败；`TestReportSignoffSettlement`、`TestReportMergeRedraftToSignoff`、`TestReportDetailRevisionRound`、`TestHistoricalReportPipelineConversion` 各重复 3 次 |
| 已知不稳定项 | 通用引擎用例 `TestEnsureRunBrowserRestoresReclaimedWorkspaceWithStaleRun`（Docker 沙箱镜像）照实记录结果，不得记为通过 |

### 6.3 最新版真实浏览器回归（必须保留，串行执行）

- **环境**：
  - 测试宿主或测试中继二进制只监听 `127.0.0.1` 的随机高位端口（**不得**使用 18090 / 18092），Chrome 以 `--host-resolver-rules="MAP report-compat.test 127.0.0.1"` 访问 `http://report-compat.test:<port>`，`isSecureContext=false`；
  - 隔离 SQLite 临时库、合成账户与合成资料；
  - AI 由本地测试中继适配器模拟（`isolated-acceptance` 部署档、项目白名单、≥32 字节令牌），不调用真实模型。
- **Chrome 单实例与清理**：
  - Playwright `channel:"chrome"`。使用 Playwright 自建的临时配置（`chromium.launch`），或显式新建的临时 `--user-data-dir`（`launchPersistentContext`），二选一；**禁止**指向日常 Chrome 配置目录；
  - 同一时刻只有一个浏览器进程，场景逐个执行（`--workers=1`，外层脚本串行调用）；
  - `finally` 中关闭浏览器，外层脚本用 `trap` 结束本次启动的进程树并删除临时配置目录；
  - 每个场景前后用 `pgrep -fl "playwright_chromiumdev_profile\|<显式临时目录>"` 记录进程，结束后必须为空，结果写入证据；
  - 用 `ps` 核对没有使用日常配置的 Chrome 进程被启动或关闭（脚本只能结束自己记录的进程号）。
- **可复用的现成驱动（只读复制，不改原件）**：
  - R4、R5、R6：Codex 的时序注入脚本 `/private/tmp/lf-report-settled.F0r2BW/{chrome-setup.py,chrome-both.zsh,chrome-run.zsh,chrome.cjs}`（覆盖层只修改 Go 测试副本，切片 A、B 不触及其锚点），以及 Claude 上轮加入角色、计时、幂等检查的驱动 `/private/tmp/claude-501/-Users-liujian--claude-spares-spare-RqWzsr/c60d9d9c-648f-4e2b-a64e-3559b67d6332/scratchpad/settled/h/zz-chrome.cjs`（该临时目录可能被清理，Codex 使用前先复制到自己的快照）；
  - R7、R8：`/private/tmp/claude-501/-Users-liujian--claude-spares-spare-RqWzsr/c60d9d9c-648f-4e2b-a64e-3559b67d6332/scratchpad/edit-read/src/e2e/ui/zz-p1.spec.mjs` 与 `…/internal/httpapi/zz_p1_test.go`（场景 A / B / C / D，配合 `runReportSpec`；每个场景单独一个进程，以避开内存 SQLite 在长进程中丢失的测试宿主问题）。

| # | 场景 | 必须断言 |
|---|---|---|
| R1 | 角色界面 | 编写人、签发人、读者（390 宽）、项目外用户各自登录；读者没有写按钮；项目外用户对详情、修订、导出、流程全部 404 |
| R2 | 新报告 → 模拟 AI → 校审退回 | 编写人从项目页交代目标、选资料和签发人；测试中继收到的请求包输入 SHA 与清单一致；校审 `rework` 后成稿重做，意见可见并标记已解决 |
| R3 | 签发 v1 | 只有签发人看到「签发 v1」；作者与读者调用签发接口返回 403 |
| R4 | 签发收尾与重试 | 自动对账（同一 decisionEventId 先失败后成功、只有一个正式版）；人工入口（真实等待两分钟，签发人不刷新页面即出现「重试收尾」，作者与读者不可见、调用返回 403，项目外 404，双击只发一个请求，不调用 `actions/sign`，重复调用无害） |
| R5 | 前驱交付门控与同快照重派 | 交付未完成时没有「更新上下文」，完成后出现；旧失败状态由「重新派发」恢复，快照不变、只产生一个 run，读者调用 403，陈旧请求 409 |
| R6 | 两版与冻结导出 | C2 修订后签发 v1.1；v1 与 v1.1 的 md / html / docx 都可下载；v1 的快照与 Markdown 字节在 v1.1 前后一致；版本对比正确 |
| R7 | 详情 404 回归 | 「基于最新人工稿重做」等待期间、取消后、失败后，三个合法角色新开和刷新均为 200，项目外 404，人工文字与章节 ID 保留 |
| R8 | 手动报告与转 AI（证明 §3 未受影响） | 「手动创建报告」→ 送审 → 认领 → 校审完成 → 发布 v1；随后用「交给 AI 继续修订」转换，报告 ID、章节、原 v1 字节都不变 |
| R9 | 切片 A 专项 | 浏览器中：任务页、编写面板、设置中的 AI 流程区块、「待我决定」与基线行为一致（不伪造未部署）。单元测试中：对 `GET /pipeline`、`/ai-readiness`、`/ai-config`、`/decisions` 分别返回无 `code` 的 404 和 403 `forbidden`，每处都显示错误文案和可用的「重试」，点击重试会重新请求；不出现手动工作台，不请求 `/queue`，不隐藏设置；`conversionError({status:405})` 得到 `kind:"other"` |
| R10 | 切片 B 专项 | 在已登录的报告页中分别打开 `#/reports/p/<pid>/queue`、`/materials`、`/knowledge`、`/constructor`：显示「找不到此页面」和报告首页（首页照常读取项目列表，这是预期行为），**不**挂载该项目的项目页，**不**请求 `/api/doc-report-spaces/<pid>/decisions`、`/materials`、`/knowledge`、`/learnings`、`/ai-config`；随后打开 `/decisions`、`/context`、`/learnings`、`/settings` 都显示对应标签内容 |
| R11 | 空库迁移 | 见 §6.4。SQLite 空库由测试宿主的 AutoMigrate 建立，用于 R1–R10；MySQL 空库按 §6.4 的固定步骤执行 |

### 6.4 MySQL 空库门禁（固定步骤）

依据：
- `docs/deployment.md:34`：不要对新库盲目重放全部历史迁移；
- `internal/repo/repo.go:250-253`：正式运行只认 `AGENTFLOW_MYSQL_DSN`；
- `internal/repo/models.go:889`：`generic_templates` 由 AutoMigrate 在首次启动时建立；
- `docs/ai-doc-platform/operator-notes.md:20`、`:24`：空库先按序准备 050–054；055 / 056 用 `utf8mb4` 读入，并用 `database-preflight-056.sql` 复核。

因此**不**采用「依序执行 001–056」。步骤如下：

1. 用本机已有镜像启动一次性容器：`docker run --pull=never --rm -d --name lf-compat-mysql-<随机> -p 127.0.0.1:<随机端口>:3306 -e MYSQL_ROOT_PASSWORD=<本次生成> mysql:8.0`。镜像不存在时记为「受阻」，不得拉取。容器名、端口与 18090 / 18092 无关。
2. **M1 报告结构门禁**：建空库 `docreport_compat_m1`（`utf8mb4`），以 `DOC_REPORT_TEST_MYSQL_DSN` 运行 `go test ./internal/repo -run '^TestDocReportMySQL$' -count=1 -v`。该用例在空库执行 050–055，确认增量 AutoMigrate 不改报告表 DDL，并跑并发与配额检查。
3. **M2 新版空库安装**：建空库 `docreport_compat_m2`。
   - 按 `operator-notes.md:20` 用 `mysql --default-character-set=utf8mb4` 依次执行 050–055；
   - 以 `AGENTFLOW_MYSQL_DSN` 启动新构建的测试中继二进制（隔离验收配置，监听 `127.0.0.1` 随机端口）一次，待健康检查通过后停止，由 AutoMigrate 建立其余表，包括 `generic_templates`；
   - 再执行 `migrations/seed/*.sql`、`001_run_obs_generated_columns.sql`，然后执行 056；
   - 运行 `database-preflight-056.sql`，必须得到 `PIPELINE_SCHEMA_AND_TEMPLATE_MATCH`；
   - 再次启动，用合成账户经 HTTP 接口完成一次「建 AI 任务 → 测试中继答复整理一步 → 读取 `/pipeline` 与 `/decisions`」，服务端日志不得出现 SQL 错误。
4. 结束后 `docker stop` 该容器（`--rm` 自动删除），证据中记录容器名、镜像 ID、两个库的建表数与预检结果。
5. **已知文档歧义（不在本次修改范围）**：`operator-notes.md:24` 写「在启动应用前」执行 055 / 056，但在真正的空库上，056 依赖的 `generic_templates` 在首次启动前并不存在。M2 采用「056 在首次启动之后」的顺序并照实记录；若按原文顺序执行失败，作为运维文档问题另行报告，不算门禁失败。

### 6.5 证据与汇报

- 每个场景都输出事实文件（JSON）、截图、服务端日志与浏览器清理记录。
- 汇报时区分三类：自己实测的、只核对他人证据的、未验证的。
- 未验证项照实列出：真实模型、知识库、Word / WPS 桌面端、部署、HTTPS、输入法、读屏、真人试用、多实例 MySQL 并发。

---

## 7. 执行顺序

1. 方案复核已由 Claude 完成（§8），结论 GO。Antigravity 额度恢复后可补做复核，届时结论如有不同另行处理。
2. **Codex 立即实施切片 A 与切片 B**（两者一起），范围严格限于 §2 的表格。§4 的 P1–P5 不实施。
3. Codex 按 §6.1–6.4 在隔离快照实施、冻结新摘要并自测。
4. Claude 对新摘要做正式实现验收（独立重跑 §6.2–6.4 的关键项）；Antigravity 额度恢复后独立二验。
5. 全程只在隔离快照和临时目录中操作；原工作树在验收通过、经用户同意后才同步。不推送、不部署。

---

## 8. 方案复核记录（Claude，修订 1 → 修订 2）

复核对象：修订 1，SHA-256 `1fddfe54a7cdd0f2d9c400dc33a6eca6517fd00216abe163c96d030be466f9a5`。方法：直接读取当前工作树源码与调用关系（工作树与 `7206b87e…` 清单逐个一致），并在本机用 Node 实际调用现有 `parseRoute`。

| # | 发现 | 证据 | 处理 |
|---|---|---|---|
| 1 | 删除回落后，编写面板的预检失败只显示一行状态文字，没有重试 | `Composer.jsx:293-303`（`role="status"`、`data-tone="idle"`，无按钮） | §2.1 增加补正要求 |
| 2 | 删除回落后，AI 流程设置读取失败只显示文字，没有重试 | `AiConfig.jsx:22-23` | §2.1 增加补正要求 |
| 3 | 修订 1 要删的 `:27` 后半句，恰是「已实现路由不得返回无 code 的 404」约束 | `docs/api/doc-report-pipeline.md:27` | 改为保留约束、只删回落描述 |
| 4 | 现有路由表用普通对象下标，原型键被误判为项目页 | 本机实测 `parseRoute("#/reports/p/x/constructor")` 等返回 `{page:"project",id:"x"}` | 切片 B 改为只认自有键，并加测试 |
| 5 | 修订 1 的 R10 写「不发出报告接口请求」，但找不到页面时会渲染首页，首页本来就读取项目和队列 | `DocReportsApp.jsx:20-24`；`Project.jsx:25-40` | R10 改为断言不挂载、不请求该项目各标签的接口 |
| 6 | 修订 1 的 R11 写「依序执行 001–056」，与部署文档冲突；`generic_templates` 需首次启动才存在 | `docs/deployment.md:34`；`models.go:889`；`operator-notes.md:20-24` | 新增 §6.4 固定步骤，记录文档歧义 |

**复核确认无误的部分**：
- **切片 A 的旧服务器条件在本版不会出现**：前端嵌入同一二进制（`web/embed.go:5`），报告路由无条件注册（`server.go:576`），无权或不存在返回带 `code` 的 404（`reportError`）。
- **其他调用方**：`chatbot/src` 与 `web/app` 中除计划列出的五个文件外，没有 `isUndeployed` 或 `undeployed`。
- **切片 B 的别名只来自旧版**：别名见 HEAD `route.js:16-28`；最新版不生成这些链接（8 处 `projectRoute(` 调用，服务端只生成 `#/reports/r/<id>`）。现有浏览器用例 `11-report-shell` 只断言 `/app/doc-reports*` 和 `#/r/`、`#/p/` 不可达，不依赖别名。
- **手动流程、转 AI、评论、归档、知识、经验、单章建议**：在最新版都有真实入口（`Project.jsx` 的「手动创建报告」、`Task.jsx:69-80` 的 `{pipeline:null}` 分支）。这些入口服务本版自己创建的数据，计划正确地全部保留。
- **缺签发人时的回退（P1）**：服务端要求签发资格（`newPipelineTask` 的 `w.granted`）。计划把它留在范围外，并在 §2.1 明确不得修改。
- **签发收尾、前驱交付、同快照重派**：原样保留，并在 R4、R5 中补验。
- **后端、迁移、预检、数据**：切片均不涉及。

**结论：GO。** Codex 可按修订 2 立即实施切片 A + B。
