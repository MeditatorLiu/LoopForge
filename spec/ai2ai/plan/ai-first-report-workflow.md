# AI 为主、人类辅助的报告协作工作流：实施方案（修订 2）

| 项 | 内容 |
|---|---|
| 状态 | **只是计划，尚未开发。** 第 1 版（805 行，SHA-256 `70cc7173…71c6`）经 Gemini 4 Carbon High 校核，结论 CONDITIONAL GO（5 个 P0、6 个 P1、P2 若干）。本版逐项修订，须再交 Gemini 复核，通过并经用户确认后才能开始前端开发 |
| 代码基线 | 分支 `ai-doc-platform`，固定提交 `720cc706ee8a80165d6a52dbd0e3f1492a5c57c5`。文中所有源码行号都以它为准，都已在该提交上核实 |
| 文档性质 | 全新方案，与 `docs/ai-doc-platform/` 下的旧前端文档无关 |
| 分工（本轮已确认的例外） | 先由 **Claude** 设计并实现 React/Harness 前端，交付接口说明 `docs/api/doc-report-pipeline.md`；再由 **Codex** 依据前端代码和接口说明实现后端与集成，并在 Chrome 上做实机测试；随后 Claude 验收并修改，Antigravity 独立验收 |
| 测试中的 AI | 目前没有可连接的真实 AI API。产品写好真实提供方的接入契约。近部署端到端验收时，由 dot 通过**隔离、明确标注的测试中继适配器**扮演写作 AI 和校审 AI。真实模型的接入与质量、真实知识库均列为**未验** |
| 本轮约束 | 只改这一份计划文件。不改代码、设置或现有服务，不碰试用实例；不提交、推送、部署；不用真实资料或密钥，不用付费 API；只做防御设计和正常行为验证 |

---

## 0. 校核意见逐项处理

每一项都对照 `720cc706` 源码核实过。本表列出核实结论和本版的修改位置。

| 编号 | 校核意见（摘要） | 源码核实 | 处理 | 位置 |
|---|---|---|---|---|
| P0-1 | 签发和人工校审要由报告服务统一把守；通用审批不能代签；要能证明拒绝有效 | **成立。** 引擎的批准、退回、重试、通过、继续可以从 5 个表面触发：run HTTP 接口（`runs.go:349-400`，Main Bot 的 `runs_*` 工具经 `LocalInvoker` 走同一处）、IM 卡片按钮（`bot_interactions.go:277-287`，`push_card.go:84`）、房间（`room_runs.go:393-401`）、节点问答（`bot_node_answer.go:219`）、进化任务（`evolution_jobs.go:786`）。只守一个 handler 拦不住 | 在**引擎方法入口**统一守卫报告 run 的全部控制动作；只有报告服务在校验之后持授权调用。每个表面都有负向测试 | §6.1、§7.3、§15.1 |
| P0-2 | 报告的 Issue、Run、产物、工作区、日志要继承报告的保密与审计；平台管理员特权不能混用，后台动作要有用户身份；只纳入已批准、启用、项目共享的知识绑定 | **成立。** `requireProjectReader` 对平台管理员直接放行（`project_write_access.go:115-118`），而报告只允许应急只读（`doc_reports.go:110-113`）。角色级知识开关会挂载负责人的**个人**连接器（`assets.go:172-187`）；绑定的可用条件是 `sharing=project`、`status=active`、`approvedBy≠0`（`doc_report_knowledge.go:66,134-163`） | 报告 run 及其附属资源一律按报告读规则（含应急只读审计），通用写入口一律拒绝；后台动作记录归属人；知识在**服务端按绑定检索后写入快照**，并把 run 级 `KnowledgeRefs` 设为非空的空列表，排斥个人知识 | §4.1、§7、§6.4 |
| P0-3 | 所有原生 Agent 节点都写合规的 GateResult，测试中继也一样；organize 等人决定前必须先保存产物，继续前要校验 | **成立，而且比意见更严重。** 所有 agent 节点都必须调用 `submit_gate_result`（`node_execute.go:801-803,1009-1047`）。选 `human` 时节点直接进入等待并返回（`:1211-1227`），**不校验也不保存产物**；产物只在成功路径保存（`:1258-1288`）。`Approve` 只把节点标为成功，记一条 decision（`run_ops.go:168-182`），下游拿不到 source-index。返工时只把 `reason` 传给目标节点（`node_outcome.go:113`、`run_ops.go:341`），findings 不会传过去 | 报告模板中的 agent 节点**只用 pass、rework、fail**，从不用 human；缺资料改由**确定性脚本节点 `gaps_check`** 判断，产物先保存、后停下；校审 findings 从已持久化的 `NodeRun.GateResult` 交给下一次成稿；中继也写同一个 gate 文件，用同一个校验器 | §3.2、§3.4、§5.3 |
| P0-4 | 派发要带种子快照；固定节点与角色执行器的优先级、relay-test 准入和本机执行；测试环境要正向匹配、多重启用，不能因生产标记为空而启用 | **成立。** 执行器优先级是 角色 > 节点 > 负责人默认 > codebuddy（`node_execute.go:204-211`、`sop_executors.go:227-231,317-324`），而且角色是**执行时从存储实时读取**的（`assets.go:350-375`）。派发走目录里的模板（`dispatch.go:247`）。引擎已有 `startWorkflowDefinitionSeeded`（`run_start.go:95-100`）。仓库里**没有**环境或部署档位变量，第 1 版写的「`AGENTFLOW_ENV` 不是 production」在变量为空时就会放行 | 冻结定义加种子派发；报告 run 的执行器**只取快照里的固定值**；中继用构建标签加 5 个正向条件；中继只在本机执行，派发前就校验 | §3.3、§5.2、§5.3 |
| P0-5 | 迁移按 MySQL 8 一次性部署规范，配 preflight；测试种子只放 OpenTest；SQLite 只覆盖语义，不要声称同一 SQL 能跨库重复执行 | **成立。** 现有迁移都是一次性 MySQL 8 DDL，没有 `IF NOT EXISTS`（如 `migrations/054_doc_report_rsi.sql`）；已有只读 preflight（`docs/ai-doc-platform/database-preflight.sql`）；测试默认数据的唯一入口是 `repo.OpenTest`（`opentest.go:72`，见 AGENTS.md） | 第 1 版「MySQL 和 SQLite 都能重复执行」**删除**；改为 055/056 两个一次性脚本加 preflight 前置检查，测试种子只进 OpenTest | §6.5 |
| P1-1 | 补齐章节结构版本、已挂评论、禁止自签、历史报告首次转 AI 时的派发参数 | 成立。`StructureVersion` 与 `baseStructureVersion`（`doc_report_sections.go:45,106`），评论按 `sectionId` 和 `quote` 挂载（`doc_report_review_models.go:27-44`），签发已有 `ExpectedOpenComments`，自审开关是 `AllowSelfReview` | 回写时校验结构版本；评论随章节迁移规则；禁止自签；定义转换接口的参数 | §6.3、§9.2、§12.1 |
| P1-2 | 不给普通成员宽泛写权限，按报告分工和具体动作授权 | 成立。报告已有空间角色、报告参与人和管理员三层权限（`doc_reports.go:237`、`policy.go`） | 改为按动作的权限矩阵；只读成员和未分工成员都只能读 | §7 |
| P1-3 | SSE 游标按 runId 区分；重连先同步快照再按序补增量；不能把新一轮 run 的低 revision 丢掉 | 成立。第 1 版用 `runRevision` 做全局单调比较，开新 run 后会丢事件 | 游标改为 `(reportEventId, runId, runRevision)`；重连先下发完整 pipeline 快照 | §12.4 |
| P1-4 | 中继的输入和产物用精确白名单和路径安全边界；`cite_check` 只做确定性的结构和引用核对，内容问题交给 AI 校审 | 成立。第 1 版的 `cite_check` 混入了「数字句必须带引用」这类内容判断 | 中继按路径白名单收发，`cite_check` 只查结构和引用 | §3.2、§5.3 |
| P1-5 | 切成两段可联调的纵向切片；mock 构建入口严格隔离；Claude 先做前端和接口说明，Codex 再做后端 | 成立 | 切片 A：新建 → C1 → 整稿 → 人签发 V1。切片 B：增强功能。顺序串行。mock 用独立入口加构建守卫 | §14 |
| P1-6 | 390px 宽度下壳层 56px，净宽 334px；沿用共用主题和导航；易读性和主操作可见要有可自动断言的门槛，再加人工审美检查 | 成立。上一阶段在 390px 宽度实测图标栏 x=56、主区宽 334、无横向滚动。第 1 版草图写「图标栏收起」，与实际不符 | 草图改正，加入可自动断言的门槛表 | §11.3、§11.6 |
| P2 | 预检显示凭据属于谁；保留只含合成资料的中继回放证据，供两轮复验；任务创建失败时不能留下孤儿对象 | 成立 | 全部纳入 | §5.1、§15.2、§6.3 |
| §16 | 区分本轮已确认、无需真人决定的安全默认、以及以后上线真实模型或知识库时才需决定的事项 | — | 重写为三类，第三类不阻塞隔离开发 | §16 |

**没有不同意见。** 有两处比意见更严或做法不同，说明如下：

- **P0-3**：我没有采用「organize 等人时先保存产物」的修法，而是让报告模板**完全不使用 agent 的 human 终态**。原因是引擎在 human 分支不保存产物，要改它就得动通用的引擎行为，影响研发 LOOP。改成「agent 先成功提交，再由确定性脚本节点决定是否停下」，只用现有语义就能保证产物先落库（§3.2）。
- **P0-4**：除了正向的环境变量条件，还要求一个**构建标签**。默认镜像根本不包含中继代码，这比只靠运行时开关更稳。

---

## 1. 用户原话、判定标准与现状差距

> 「这个系统和 Loop Forge 一样是 AI 为主，人类为辅助，尽量沿用 Loop Forge 的工作流，AI 和人类团队一起协同完成报告写作，同时共享项目上下文。」

### 1.1 判定标准（全部满足才算完成）

1. 用户在 LoopForge 现有入口交代一次目标和资料，AI 总控就自行完成资料整理、提纲、成稿、依据与缺项校审、修订，不需要人逐章点击 AI。
2. 人只做少量决定。默认门禁只有「缺资料」（AI 判定缺关键资料时才出现）和「签发」两个；「提纲确认」「人工校审」由项目开启。人可以介入编辑。**签发只由人在报告页完成，任何 AI 或通用路径都不能签发。**
3. 沿用 LoopForge 原生能力：需求、LOOP、角色与执行器、门禁、退回与重跑、run、产物、日志、工作区、成员权限、Main Bot、「待我确认」。**不另起一套通用编排。**
4. 同一项目中**有报告读权限**的人看到同一份进度、上下文快照和待决事项；不同项目之间隔离；报告的保密与审计覆盖它派生出的需求、run、产物和日志。
5. 报告页负责整稿、修订差异、校审意见、签发和导出。已有报告、资料、引用、冻结版本、导出和 ID 都继续可用；旧独立页和旧链接继续 404。
6. 没有 AI、缺资料、失败、超时、重试都有可见的提示，**不回落成假结果**。

### 1.2 当前报告实现的差距

| 事实 | 源码 |
|---|---|
| 状态机为 drafting → in_review → reviewed / returned → released；另有 start_draft、archive | `internal/docreport/state.go:5-27` |
| 状态迁移只接受交互式会话（浏览器登录），Bearer 不行 | `internal/httpapi/doc_reports.go:101-108`；`internal/repo/doc_reports.go:281-296`；`doc_report_transitions.go:56` |
| AI 只能对单个章节给建议，由人采纳；模型调用走服务端 `runAssistantCLI`，不经过 LOOP | `internal/httpapi/doc_report_ai.go:56-164` |
| 章节写入来源只有 `human` | `internal/repo/doc_report_sections.go:34,66` |
| 版本冻结（`NextReleaseVersion`，由 `Bump` 决定大版本或小版本）、导出、引用标记 `[[cite:<id>_<n>]]`（按 1500 个字符分片） | `doc_report_transitions.go:189-212`；`doc_report_ai.go:124-142`；`docreport/ai.go:155` |

结论：现在推进报告的是人，AI 只是辅助，与「AI 为主」正好相反。

### 1.3 可复用的原生能力（已核实）

| 能力 | 源码 | 用法 |
|---|---|---|
| 节点类型 agent / script / approval，产物契约 | `domain/workflow.go:39-101` | 直接复用 |
| agent 终态 pass / rework / fail / human 及校验器 | `gatemcp/server.go:23-58`；`engine/gate_submit.go:44-105` | 复用（模板只用前三种） |
| 返工、返工用尽、自动退回 | `engine/node_outcome.go:54-125` | 直接复用 |
| 脚本节点失败后人工「通过」、重试、退回 | `engine/run_ops.go:145-216`；`docs/api/orchestration.md:216-275` | 只经报告服务调用 |
| 归档输入放到 `.agentflow/inputs/`，可传到远端 | `engine/artifacts.go:26-66`；`legacy_handoff.go:111-160`；`node_outputs.go:313` | 照此新增「报告上下文」输入 |
| 带种子的启动 | `engine/run_start.go:95-100` | 报告派发用它 |
| 本地需求、task、run 的关联与派发 | `httpapi/issues.go:330-353`；`dispatch.go:17-40,247` | 扩展一个「冻结定义」参数 |
| 读守卫和写守卫 | `httpapi/project_write_access.go:115-215` | 报告 run 改用报告的读写规则 |
| run 级知识引用优先并排他 | `engine/assets.go:172-187`；`node_execute.go:898-926` | 设为非空的空列表 |
| run 的 SSE、日志、遥测 | `httpapi/stream.go:46`；`docs/api/orchestration.md:130-205` | 聚合到报告实时流 |
| Main Bot 平台工具登记 | `application/operations.go:17-114`；`httpapi/assistant_mcp.go:96-258` | 新增报告工具 |
| 报告事件游标 | `repo/doc_report_history.go:139-146` | 聚合实时流使用 |

---

## 2. 方案选择：以 LOOP 为唯一主编排

| 方案 | 结论 | 理由 |
|---|---|---|
| **A. LOOP 为唯一主编排（选定）** | 采用 | 一份报告任务 = 一条本地需求 + 一个 run。门禁、返工、重试、日志、执行器、「待我确认」都沿用现有能力。需要新增的只有：报告上下文输入、报告 run 的控制守卫、执行器固定、成稿回写 |
| B. 在报告模块里扩写多步流水线 | 否决 | 等于再造一套编排，返工、门禁、日志、执行机器都要重写 |
| C. 只用 Main Bot 对话工作区 | 否决 | 没有固定节点、快照和门禁，多人看到的进度会不一致 |

Main Bot 只作入口和助手，不承担编排。现有的单章 AI 建议降为「介入编辑」里的辅助工具（§13）。

---

## 3. 流程、模板与派发

### 3.1 用户视角

```
入口（产生同一组对象）
 ├─ 业务报告 › 项目 › 「新报告任务」输入框
 └─ Main Bot 项目会话：写入类工具，默认生成草稿，由用户确认后执行
        ▼
报告服务在一个事务里：建本地需求 + 建报告 + 建 pipeline + 冻结上下文快照 C1 + 冻结 LOOP 定义与执行器
        │  预检不通过 → 保存为「等待 AI 接入」，显示阻塞原因，不派发
        ▼  提交成功后派发（带种子）
organize → gaps_check → outline → [outline_gate] → draft → cite_check → review ⇄ draft(修订) → [human_review] → signoff
        ▼
签发人在报告页「签发 V1」 → 冻结版本 → 报告服务凭授权批准 signoff → 需求完成
        ▼
补资料 → 有新变化 → 显式更新为 C2 → 选择重跑起点 → … → V1.1
```

### 3.2 LOOP 模板 `report-ai-first`

| 节点 | 类型 | 写入（产物契约，全部必需） | 终态与路由 |
|---|---|---|---|
| `organize` | agent（资料整理） | `report/source-index.json`、`report/gaps.json` | **只用 pass 或 fail**。缺资料不是 human，而是写进 `gaps.json` 后照常 pass，保证产物落库 |
| `gaps_check` | script（模板自带的 python） | 无（标准输出写摘要） | `gaps.json` 里有 `blocking:true` 的项时退出码为 3；`onFailure=fail`。这时 run 停下，pipeline 显示「缺资料决定」（§8） |
| `outline` | agent | `report/outline.json` | pass 或 fail |
| `outline_gate` | approval，`reportGate=outline`（**默认不启用**） | — | 只经报告服务处理 |
| `draft` | agent（撰写；返工时就是「修订」） | `report/draft.json`、`report/draft.md` | pass 或 fail。`maxAttempts=2`，`maxReworks=2` |
| `cite_check` | script | `report/cite-check.json` | `onFailure=reject`，`rejectTo=draft` |
| `review` | agent（独立校审：换会话，按配置换执行器） | `report/review.json`（只在 pass 时保存） | **pass 或 rework**（`rejectTo=draft`）；无法完成时用 fail。findings 写进 GateResult（§3.4） |
| `human_review` | approval，`reportGate=human_review`（**默认不启用**） | — | 只经报告服务处理 |
| `signoff` | approval，`reportGate=signoff` | — | 只经报告服务处理 |

`cite_check` **只做确定性检查**，不做内容判断：
- `draft.json` 符合 schema；
- `contextSnapshotId` 与当前快照一致；
- 每个 `[[cite:x]]` 都能在 `source-index.json` 里找到；
- 章节的 key 唯一，标题和正文不为空；
- `〔待补：…〕` 标记的语法正确；
- 代码块里的引用标记不计入。

数字是否重复计数、事实是否准确、有没有遗漏，**全部交给 AI 校审**（§3.4）。

**agent 节点为何不用 human**：引擎在 human 分支既不校验也不保存产物（`node_execute.go:1211-1227`），而批准只会补一条 decision（`run_ops.go:168-182`）。如果模型违反提示词仍然提交了 human，报告服务把它显示为「该步骤未产出可用结果，需要重新运行」，**只给重试，不给继续**；引擎守卫也会拒绝通用的批准（§6.1）。

**多 Agent 分工**：每个节点只写自己契约里的文件；`review` 只读成稿。第一刀只用单个 draft 节点写全部章节；分章并行属于后续工作。

### 3.3 带种子的派发与执行器固定

1. **冻结定义。** 报告服务先从目录里读出 `report-ai-first`（通用模板，角色内嵌在模板中，`assets.go:354-361`），再按项目的「AI 流程配置」生成本次的定义：裁掉未启用的可选门禁，标注 `reportGate`，填好 `rejectTo`。这份定义**只存进 run 快照**，不写回目录。它的 sha256 记在 pipeline 上。
2. **种子。** 新增引擎导出方法 `StartReportRun(ctx, def, input, repositories, ec, seed)`，内部调用 `startWorkflowDefinitionSeeded`。种子写入三项：`WorkflowSnapshot.ReportContext`（快照 ID、清单 sha256、`reportId`）、`ReportContext.Executors`（每个 agent 节点的执行器 ID、模型、思考强度）、`ExecutionContext.KnowledgeRefs = &[]KnowledgeRef{}`。
3. **task 关联。** `dispatchIssue` 增加可选参数 `Seed *reportSeed`。有这个参数时改调 `StartReportRun`，task、需求和 run 照常关联（`dispatch.go:40-247`）。
4. **执行器优先级（只对报告 run 生效）。** `workflowNodeExecutor` 遇到 `ReportContext != nil` 时，**只取** `ReportContext.Executors[nodeID]`，忽略实时读取的角色执行器、节点执行器和负责人默认值。取不到时报 `executor_unpinned`，节点失败。这样即使中途有人改了角色，重试也不会换执行器。
5. **执行位置固定。** `ExecutionContext.ExecutionMode` 与执行机器在派发时冻结（沿用 `ExecutionPinned`）。如果写作或校审固定为 `relay-test`，派发前就要求执行模式为平台本机（云池本机或 Docker 沙箱），否则返回 `relay_requires_platform_execution`，不建 run。
6. **负责人。** `ResponsibleUserID` 是发起任务的人，必须是报告的编写人或管理员。重跑时，如果此人已不在项目或已失去编写权限，返回 `responsible_user_invalid`，由管理员在报告页改派后再重跑。

### 3.4 产物与 GateResult 契约（前端、后端、AI 共用）

`report/draft.json`：

```json
{"schema":"loopforge.report.draft/v1","contextSnapshotId":"ctx_…","baseRevisionId":"rev_…","baseStructureVersion":3,
 "title":"澄湾河段 11 月监测月报",
 "sections":[{"key":"s1","sectionId":"sec_…（已有章节必填；新章节留空）","heading":"一、监测概况",
   "body":"本月三个断面共采集 45 份[[cite:mat_a_1]]……","gaps":["下游断面签收时间待补"]}],
 "removedSectionIds":[],"notes":"依 F2、F3 修订"}
```

**review 的 GateResult**（权威结论，持久化在 `NodeRun.GateResult` 中）：

- `decision` 取 `pass` 或 `rework`；
- `reason` 写总体结论；
- `actionRequired` 写返工要点；
- `findings[]` 最多 50 条，每条的 `severity` 取 `blocker`、`major` 或 `minor`；
- `title` 的格式为 `[F2][s1] 首批采集与签收重复计数`；
- `evidence` 是一个 JSON 字符串（不超过 4000 字节），例如 `{"quote":"共采集 90 份","sources":[{"id":"mat_b_1","excerpt":"首批签收 45 份，与采集的是同一批"}],"suggestion":"改为 45 份并分列"}`。

后端解析 `evidence` 供界面显示；解析失败就原样显示，不影响流程。

**findings 如何传给修订：** 返工时引擎只把 `reason` 传给下游（`node_outcome.go:113`）。因此由报告上下文适配器（§6.2）把 `review` 节点最近一次的 GateResult 放到 `.agentflow/inputs/report-context/<C>/review-feedback/attempt-<n>.json`，供 `draft` 的下一次尝试读取。来源是已持久化的 run 状态，可复现、可审计。

`source-index.json` 记录快照中每个可引用片段的 ID（`<materialId>_<n>`，与现有的 1500 字符分片一致）、标题、sha256 和摘要。

---

## 4. 共享项目上下文

### 4.1 来源与授权

| 来源 | 进入快照的条件 | 授权 |
|---|---|---|
| 目标、范围、读者、期限（本地需求加 pipeline 的结构化字段） | 总是 | 报告读者 |
| 需求的澄清结论 | 有就带上 | 同上 |
| 资料（现有 `doc_report_materials`，限本项目，或本报告的报告级资料） | 创建任务时勾选，或显式更新时加入；`TextStatus` 不支持的资料拒绝并提示 | 同上 |
| 知识库（可选） | **只限** `sharing=project`、`status=active`、`approvedBy≠0`、`mode=allowlist` 的报告绑定，且绑定人仍是项目成员（`doc_report_knowledge.go:66,150`）。**排除**个人绑定、待批准的绑定、已暂停或已撤销的绑定 | 由报告服务**在服务端按绑定检索**，把片段写入快照；节点运行时**不挂载任何知识连接器**（run 级 `KnowledgeRefs` 设为非空的空列表，排斥角色级个人知识，见 `assets.go:172-187`） |
| 术语与模板 | 资料的新用途标记 `purpose=glossary` 或 `template`，项目级 | 报告读者 |
| 已有决定 | 报告事件中的门禁决定和人工补充说明 | 同上 |
| 上轮产物 | 当前最新修订、上一正式版（修订轮次时）、本 run 已保存的上游产物，以及 review 的 GateResult | 同上 |

**不进入上下文**：其他项目的任何对象、个人对话、个人知识、凭据。组装只在本项目范围内取数，返回前核对项目归属。

### 4.2 可复现快照

- 新表 `doc_report_context_snapshots` 记录：ID、报告 ID、项目 ID、序号、清单 JSON、清单 sha256、创建人、原因、时间。正文按内容寻址存入现有的 `doc_report_blobs`。
- 清单中的每一项记录来源类型、来源 ID、版本或 sha256、字节数，以及授权依据（绑定 ID、批准人、批准时间）。
- 节点执行前，引擎把快照放到 `.agentflow/inputs/report-context/<snapshotId>/`（`manifest.json`、`brief.md`、`materials/`、`knowledge/`、`glossary.md`、`decisions.md`、`base/`、`handoff/`、`review-feedback/`），并在提示词里加一节说明。远端执行时同样走 `RunnerInputFile`。
- 上限：单个文件不超过 1 MiB（`artifacts.go:21`）；整个快照默认不超过 8 MiB 和 200 项，项目可调。超出时返回 `context_too_large` 并列出最大的几项，**不截断**。

### 4.3 显式变更

运行期间新增或删除资料、做出新决定，都**不改变**正在使用的快照。报告页显示「有 N 项新变化」。有权限的人点击「更新上下文」后：

- 必须选择从哪个节点重跑；
- 带 `baseSnapshotId` 提交，版本不一致返回 409；
- 只能在 run 处于等待、暂停或失败时操作，运行中要先暂停。

旧快照永久保留。每个修订和版本都记录它基于哪个快照。

---

## 5. AI 执行器接入契约与测试中继

### 5.1 真实提供方契约（产品能力）

真实模型通过 LoopForge 已有的内置执行器接入：codex、claude-code、codebuddy 和各 Agent CLI。凭据用任务负责人自己的；在项目的执行机器或云池上运行。每个 agent 节点的一次尝试就是一次「AI 请求」：

| 部分 | 契约 |
|---|---|
| 标识与会话 | `runId`、`nodeId`、`attempt`、`executionGeneration`；会话 ID 供 resume 使用（`ResumeSessionID`） |
| 输入 | 节点任务书，加上 `.agentflow/inputs/` 下的快照和上游产物，全部能按清单里的 sha256 复核 |
| 输出 | 契约中的文件（§3.4 的 schema），再加 `submit_gate_result`（同一个校验器，`gate_submit.go:44-79`） |
| 超时与重试 | 节点超时默认 30 分钟；`maxAttempts`；人工重试由报告服务代理（工作区需要恢复时异步完成） |
| 幂等 | 回写报告时以产物 ID 和 sha256 为幂等键，同一次尝试只回写一次 |
| 错误分类 | 预检阻塞、运行失败、内容判断三类，错误码见 §12.6 |
| 可观测 | run 事件、遥测、日志、产物、用量 |

**预检** `GET …/ai-readiness` 返回：

- `ready`；
- 写作和校审各自的执行器、模型和**凭据主体**（「使用 张三 的 codex 凭据，执行机器 runner-01」）；
- `blockers[]`。

预检只显示凭据属于谁、是否就绪，**绝不返回或显示凭据内容**。当前环境没有真实 API，所以正式环境显示 B1「尚未接入可用的 AI 执行器」，这是正确行为。

### 5.2 写作与校审的独立性

项目分别配置写作执行器和校审执行器，派发时冻结（§3.3）。两者相同时界面提示「独立性较弱」。无论是否相同，`review` 都开新会话，输入里不含成稿的会话记录。

### 5.3 测试中继适配器（只在隔离验收环境启用）

**目的**：在没有真实 API 时，让真实的后端、编排、权限、门禁、回写和前端都按真实路径运行。dot 读到的请求与上下文和真实执行器**完全相同**，并按阶段回交提纲、带证据的整稿、校审意见和修订。

**启用条件（必须全部满足，任一不满足就不存在）：**

1. 以构建标签 `relay_test_adapter` 编译。默认镜像和 `Dockerfile` 都不带这个标签，代码不进入产物。
2. `AGENTFLOW_DEPLOYMENT_PROFILE` 严格等于 `isolated-acceptance`。变量为空或取其他值都视为不满足。
3. `AGENTFLOW_TEST_AI_RELAY` 严格等于 `enabled`。
4. `AGENTFLOW_TEST_AI_RELAY_TOKEN` 至少 32 字节。
5. `AGENTFLOW_TEST_AI_RELAY_PROJECTS` 不为空，且只列出允许使用的项目 ID。

启用后，启动日志打一条醒目警告，健康检查接口带上 `testRelay:true`。

**不满足条件时的表现：**
- 执行器目录里没有 `relay-test`；
- `/api/test-ai-relay/*` 不注册，访问为 404；
- 派发时如果固定了 `relay-test`，返回 `executor_unavailable`。

**准入规则：**
- 只有白名单项目可以在 AI 流程配置里选择 `relay-test`；
- 派发时再校验一次，执行时第三次校验；
- 只支持平台本机执行（§3.3 第 5 条）。

**执行方式：**
- provider 实现一个扩展接口 `workspaceBuiltin`，能拿到工作区路径和 `InvocationOptions`（含 `GateResultPath`）。
- 执行步骤：生成请求信封 → 存入 `test_ai_relay_requests` → 等待回复或超时 → 校验 → 写入契约文件 → 写入 gate 文件 → 返回摘要。
- 之后由引擎用**同一个** `readGateResultFrom` 和产物校验流程处理，和真实执行器没有区别。

**请求信封：**

```json
{"requestId","runId","nodeId","attempt","generation","sessionId","contextSnapshotId","contextManifestSha256",
 "role","prompt","inputs":[{"path","sha256","bytes"}],
 "contract":[{"path","schema","required"}],"gate":{"required":true,"allowedDecisions":["pass","rework","fail"]},
 "deadline","idempotencyKey"}
```

**输入白名单：** `GET …/inputs?path=` 只能读信封 `inputs[]` 中**逐字列出**的路径。这些路径都在 `.agentflow/inputs/report-context/<C>/` 或本节点的上游产物输入目录之下。拒绝 `..`、绝对路径、符号链接和其他文件。

**回复：** `POST …/{id}/response`，请求体为 `{idempotencyKey, files:[{path,content}], gate:{decision,reason,actionRequired?,summary?,findings?}}`。
- `files[].path` 必须**逐字等于**某个 `contract[].path`；只允许 UTF-8 文本，单个文件不超过 1 MiB，总量不超过 4 MiB，必须符合 schema。
- 服务端先写到临时文件再原子改名，不跟随符号链接，不能写到契约之外的位置。
- `gate` 由服务端写到 `GateResultPath`，决定取值必须在 `allowedDecisions` 之内。

**错误演练：** `POST …/{id}/fail`，请求体 `{code,message}`，用来模拟提供方报错。

**校验规则：**

| 情况 | 结果 |
|---|---|
| 幂等键重复 | 返回首次结果 |
| 旧尝试的迟到回复 | 409 `relay_request_superseded` |
| 缺少必需文件或 schema 不符 | 422，节点不完成，dot 可以重新提交，超时后节点失败 |
| 超过 `deadline`（默认 20 分钟） | 节点按超时失败 |

**标注，不冒充模型：**
- 执行器的显示名固定为「测试中继（非模型）」，provider 为 `relay-test`；
- run 遥测、产物元数据、修订的 `provenance`、版本元数据都带上这个标记；
- 报告页和版本页显示琥珀色横幅；
- 用量记为 0。

**回放证据：** 每次请求和回复（只含合成资料）保存为 `test_ai_relay_requests` 的行，另外可以导出为 JSONL，供 Claude 和 Antigravity 两轮复验时比对。

**隔离：**
- 令牌只能访问白名单项目；
- 中继接口不进 `PublicOperations`；
- `testRelayHandlers` 和 `TestRelayRepo` 是新的领域（符合 AGENTS.md），实现时同步更新 AGENTS.md 中的领域清单。

`mock` 执行器维持现状，只供内部单元测试使用，不参与本方案的任何验收。

---

## 6. 后端改动清单（Codex 依据接口说明实现）

### 6.1 引擎：报告 run 的控制守卫（P0-1）

- **引擎方法入口统一检查**：在 `Approve`、`Reject`、`Retry`、`RetryContext`、`Pass`、`DeclineRetry`、`Pause`、`ResumePaused`、`ResumePausedContext`、`Cancel`、`RefreshRunSOP`、`StartWorkspaceRestore`、`HandleWorkspaceTerminal`、`HandlePreparedWorkspaceTerminal` 的入口处（`run_ops.go:145` 等），以及 `runWriteGuard` 覆盖的工作区接管、释放和文件写入接口（`project_write_access.go:146-167`），如果 run 的 `WorkflowSnapshot.ReportContext != nil`，并且调用方没有携带报告授权，就返回 `ErrReportRunManaged`，HTTP 层映射为 409 `report_run_managed`。
- **检查放在多实例转发之前**，转发后的实例会再检查一次。
- **报告授权**：类型为 `engine.ReportGrant{reportId, actorId, gate, nodeId, attempt, decisionId}`。只有 `DocReportsRepo` 在决定事务通过校验之后才会构造它，并通过 `ctx` 传入。架构测试会列出所有构造它的位置，只允许出现在报告服务中。
- **测试覆盖的表面**（各写一条负向测试）：run HTTP 接口；Main Bot 的 `runs_approve`、`runs_reject`、`runs_retry`、`runs_pass`、`runs_pause`、`runs_resume`、`runs_cancel`、`runs_refresh_sop`；IM 卡片的 approve、retry、reject、pass、resume、decline；房间的批准与退回；节点问答的重试。
- **卡片与列表**：报告 run 的 IM 卡片和房间消息**不生成操作按钮**，只附报告页链接；「待我确认」页对报告 run 只显示卡片和「去报告页处理」。

### 6.2 引擎：报告上下文输入

新增 `domain.ReportContextRef`（只存在于 run 快照中，与 `GroupSOPHandoff` 同构），以及 `reportContextInputs(run, node)`。后者挂在本机的 `materializeInputs` 和远端的输入文件列表上，内容包括：

- 快照文件；
- 最近一次 review 的 GateResult（§3.4）；
- 人工修改交接（§9.2）；
- 在提示词中追加「报告上下文」一节。

### 6.3 报告服务（`docReportsHandlers` 与 `DocReportsRepo`，同一领域）

1. **建任务，不留孤儿对象。** 在一个事务里依次完成：
   - 带幂等键校验；
   - 建本地需求（标签「报告」）；
   - 建报告和参与人；
   - 建 pipeline（`status=ready`）；
   - 建快照 C1；
   - 冻结定义。

   任何一步失败都整体回滚。事务提交后再派发；派发失败时把 pipeline 标为 `dispatch_failed` 并记下原因，界面可以重试。这不是孤儿：需求、报告、pipeline 三者完整，并互相引用。同一个幂等键重放时返回同一组对象。
2. **回写成稿。** 触发方式有两种：订阅引擎更新的后台对账，以及读取时按需对账。回写步骤：
   - 以产物 ID 和 sha256 做幂等；
   - 校验 schema、`contextSnapshotId`、`baseRevisionId` 和 `baseStructureVersion`；
   - 在报告事务里写章节，`last_edit_source` 记为 `ai_loop`；
   - 结构有变化时（增、删、排序）把 `StructureVersion` 加一；
   - 生成一条 `ai_draft` 修订，`provenance` 写明执行器、run、节点、尝试和快照；
   - 记录事件，操作人记为「系统（代 run 负责人 X）」，并附 run 与节点信息。

   **评论迁移**：被 AI 移除的章节上的未关闭评论保留原 `sectionId`，界面标「所在章节已移除」，并照常计入签发时的未关闭评论数。

   基准版本不一致时**不覆盖**，转入 `needs_merge`（§9.2）。
3. **门禁决定。** 统一入口 `POST …/pipeline/decide`。处理顺序：
   - 先校验：报告状态、run 正停在哪个节点及第几次尝试、`expectedRunRevision`、调用人对这个具体动作的权限（§7）、项目一致；
   - `human_review` 和签发还要校验禁止自审；
   - 通过后写决定记录（报告事件 + 人工校审行），再持授权调用引擎；
   - 引擎调用失败时，决定记录标为失败并给出原因，界面可重试。
4. **签发。** 入口 `POST …/actions/sign`，只接受交互式会话，并校验写入来源。
   - **前置条件**：
     - pipeline 状态为 `awaiting_signoff`；
     - run 停在 signoff 的这一次尝试；
     - `expectedDraftRevisionId` 等于最新修订；
     - `expectedStateVersion`、`expectedStructureVersion` 一致；
     - `expectedOpenComments` 与实际一致；
     - 调用人是本报告指定的签发人或报告管理员；
     - 调用人**不是**任务发起人，也不是 run 负责人，除非 `AllowSelfReview` 开启。
   - **动作**：
     - 新增迁移 `sign`（只允许 drafting → released，并必须满足以上条件），在同一事务内沿用 `release` 的冻结逻辑（Bump 取 major 或 minor）；
     - 版本元数据写入签发人、说明、run 链接和校审摘要；
     - 提交后持授权批准 signoff。
   - **批准失败的处理**：pipeline 标为 `signed_pending_run`，由后台以签发人身份和同一个决定 ID 重试，不会重复签发。
5. **历史报告转为 AI 流程**：`POST /api/doc-reports/:id/pipeline`，参数见 §12.1。
   - 允许的状态：drafting（没有进行中的送审轮次）或 released（在同一事务里先 `start_draft`）。
   - in_review、reviewed、returned 返回 409 `manual_review_in_progress`；archived 返回 409。
   - 以当前最新修订作为 `base`；原参与人保留原角色；资料由用户勾选。
6. **Main Bot 工具**：
   - `doc_report_tasks_start`：写入类，属于高风险的「启动」，默认生成草稿由用户确认；
   - `doc_report_pipeline_get`：只读；
   - `doc_report_pipeline_decide`：写入类，**不接受** signoff、human_review、needs_merge 的通过；
   - `doc_report_context_refresh`：写入类。

   这些工具都以当前发言人的身份校验 §7 的权限。签发不提供任何工具。
7. **聚合实时流**：见 §12.4。

### 6.4 报告派生资源的读写规则（P0-2）

- **判定**：run 的快照中有 `ReportContext`，或需求 ID 出现在 `doc_report_pipelines.issue_id` 中，就属于报告派生资源。
- **读**：适用于需求详情、需求的 runs、run 详情、SSE、日志、遥测、产物、工作区树和文件读取。规则与报告相同：
  - 项目成员可读；
  - 非成员的平台管理员只有在开启 `AGENTFLOW_DOC_REPORTS_ADMIN_READ` 时才能应急只读，而且每次读取都写一条 `break_glass_read` 报告事件；
  - 其他人返回 404。
- **列表**：跨项目的列表和统计（需求列表、运行记录、研发效能等）对没有报告读权限的平台管理员**隐藏**报告派生资源的标题和内容，只计数。
- **写**：需求的保存、删除、派发、重开、澄清、评论，以及 run 的所有控制和工作区写入，一律返回 409 `report_run_managed`，提示到报告页操作。
- **后台动作**：每个后台动作都记录归属人。回写记「系统（代 run 负责人）」；签发后的批准对账记签发人；不存在无主的写入。

### 6.5 数据与迁移（P0-5）

| 脚本 | 内容 | 规范 |
|---|---|---|
| `055_doc_report_ai_pipeline.sql` | 新建 `doc_report_pipelines` 和 `doc_report_context_snapshots`；`doc_report_revisions` 加 `provenance_json`；`doc_report_releases` 加 `pipeline_run_id` 和 `signoff_note`；`doc_report_materials` 加 `purpose` | MySQL 8，InnoDB，utf8mb4，**一次性执行**，不带 `IF NOT EXISTS`；**只加表加列，不改历史行** |
| `056_report_ai_first_template.sql` | 在 `generic_templates` 中插入 `report-ai-first` 及其内嵌的 5 个角色 | 一次性执行；preflight 确认该 ID 尚不存在 |
| `test_ai_relay_requests` | **不放进** 055 和 056；隔离环境另附 `docs/…/relay-acceptance.sql` 手动执行，或交给 AutoMigrate 只在启用时补建 | 正式环境不会出现这张表 |

- **preflight**：实现时另写一份只读脚本（不改动现有 preflight 文件，以新版本号发布）。它检查：目标库是 MySQL 8、055 引入的对象都不存在、054 已执行完、056 的模板 ID 不存在，并输出结构哈希；执行完迁移后再跑一次，确认哈希符合预期。部署说明写明「先 preflight，再执行，再复核」。
- **SQLite**：只用来通过 AutoMigrate 覆盖**语义**（状态机、权限、幂等、回写）。**不声称** 055 和 056 能在 SQLite 上执行，也不声称可以重复执行。MySQL 的真实执行沿用 `doc_reports_mysql_test.go` 的模式：本机 Docker 中的临时库，库名前缀固定。
- **测试种子**：模板与角色的测试数据只放在 `internal/repo/opentest.go` 的 `OpenTest` 中。生产代码不引用它。不新增 `ensureXxx` 或 `seedXxx` 之类的启动函数。

---

## 7. 权限（P1-2）

### 7.1 身份

- **报告读者**：项目成员，含 viewer。
- **报告编写人**：本报告的 writer 参与人。
- **报告校审人**：本报告的 reviewer 参与人，用于人工校审门禁。
- **报告签发人**：本报告新增的 signer 参与人（`doc_report_participants.role='signer'`）。
- **报告管理员**：项目 Owner。
- **空间编写角色**：允许新建报告。

### 7.2 动作矩阵

| 动作 | 读者（未分工） | 编写人 | 校审人 | 签发人 | 管理员 | Main Bot（代发言人） | 中继令牌 |
|---|---|---|---|---|---|---|---|
| 查看进度、上下文、整稿、差异、日志 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓（只读） | ✗ |
| 新建任务并开跑 | 需空间编写角色 | — | — | — | ✓ | 起草，由用户确认 | ✗ |
| 更新上下文；缺资料、提纲决定；重试；暂停；继续 | ✗ | ✓ | ✗ | ✗ | ✓ | 起草，由用户确认（不含门禁的通过） | ✗ |
| 退回到指定节点 | ✗ | ✓ | ✓（在人工校审门禁） | ✓（在签发门禁） | ✓ | ✗ | ✗ |
| 人工校审门禁 | ✗ | ✗ | ✓（不得是发起人） | ✗ | ✓ | ✗ | ✗ |
| needs_merge 决定、介入编辑 | ✗ | ✓ | ✗ | ✗ | ✓ | ✗ | ✗ |
| **签发** | ✗ | ✗ | ✗ | ✓（仅交互式；不得是发起人或负责人） | ✓（同左） | **✗** | **✗** |
| 取消任务（需二次确认） | ✗ | 仅发起人 | ✗ | ✗ | ✓ | ✗ | ✗ |
| AI 流程配置、改派负责人或签发人 | ✗ | ✗ | ✗ | ✗ | ✓（交互式） | ✗ | ✗ |
| 回复中继请求 | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✓（仅白名单项目，仅隔离环境） |

### 7.3 统一校验

每个写动作都在报告服务的同一个事务内一次校验完：

- 项目一致；
- 报告和 pipeline 的状态；
- run 停留的节点和尝试次数；
- 预期版本；
- 角色；
- 禁止自审；
- 交互式会话（签发和配置）。

校验通过后写审计事件（谁、做了什么、门禁、节点、尝试、原状态、新状态、理由），再调用引擎。引擎侧的守卫（§6.1）保证其他入口进不来。

---

## 8. 状态

| pipeline 状态 | 条件 | 允许的动作（权限见 §7） |
|---|---|---|
| `ready` | 已建好但尚未派发 | 开跑 |
| `blocked_no_ai` | 预检不通过 | 重新检查 |
| `dispatch_failed` | 派发出错 | 重试派发 |
| `running` | 当前节点是 agent 或 script，正在执行 | 暂停、取消 |
| `awaiting_gaps` | `gaps_check` 以退出码 3 失败 | 补资料（更新上下文后重试 organize）；继续并标注缺项（先校验 organize 最近一次尝试已保存 `source-index.json` 和 `gaps.json`，且快照一致，再持授权「通过」`gaps_check`；校验不过就只能重新运行 organize）；取消 |
| `awaiting_outline` / `awaiting_human_review` | 停在对应的 approval 节点 | 通过；退回到某节点 |
| `needs_rerun` | agent 违规提交了 human，或失败后达到重试上限 | 重新运行本节点（可附说明）；退回；取消 |
| `needs_merge` | 回写时基准版本冲突 | 让 AI 基于最新稿重做；逐章选择 |
| `awaiting_signoff` | 停在 signoff，且回写已完成 | 签发；退回到某节点 |
| `paused` | 已暂停 | 继续 |
| `failed` | 节点失败或超时 | 重试；退回；取消 |
| `signed_pending_run` | 已签发，批准尚在对账 | 无（自动处理；超过 2 分钟后可手动重试） |
| `released` | 已签发 | 开启修订（`start_draft` 加新 run） |
| `cancelled` | 已取消 | 无 |

报告本身的 `state` 沿用原有取值：AI 流程中的报告在签发前是 drafting，签发后是 released。

---

## 9. 并发、写冲突与交接

### 9.1 谁在什么时候写

- AI 运行期间，正文对人**只读**，可以评论；想改就先暂停。
- 处于门禁、暂停或失败时，编写人可以介入编辑，沿用 `useEditor`、章节 `baseVersion`、`baseStructureVersion` 的规则。
- 回写在报告事务中进行；同一时刻到达的编辑会收到 409 并提示刷新。

### 9.2 人工修改与 AI 修订的交接

在门禁期间做的人工修改会生成 `edit` 修订。点「继续」或「退回」时，报告服务生成新快照：

- `base/` 换成最新修订；
- 写入 `handoff/human-edits.md`（逐章差异、修改人、时间）。

提示词要求 AI 保留人工修改，确有证据冲突时在 `notes` 里说明，不要擅自改回。

回写时如果发现基准已过期，进入 `needs_merge`，有两个选择：

- **让 AI 基于最新稿重做**：生成新快照，重试 draft；
- **逐章选择**：生成人工修订后继续。

不提供整稿覆盖。

### 9.3 多人同时决定

所有决定都带 `expectedRunRevision` 和幂等键。后到的一方收到 409 `decision_conflict`，返回体里带最新状态和先决者的信息。

---

## 10. 异常时的可见行为

| 情况 | 表现 |
|---|---|
| 没有可用 AI | B1 阻塞卡片：写明原因、凭据主体、谁能修、设置链接；按钮为「重新检查」；**不提供任何模拟结果** |
| 资料为空或缺资料 | 创建时返回 422 `materials_required`（项目可关闭此检查）；运行中出现 `awaiting_gaps` 卡片，列出缺什么、为什么需要 |
| 失败或超时 | 显示红色卡片：原因、用时、日志链接、重试（可附说明）、退回 |
| 工作区需要恢复 | 显示恢复进度；完成后自动续交原来的请求，只续交一次 |
| 校审返工次数用尽 | 进入 `needs_rerun` 或人工决定 |
| 回写不合规 | `failed`，`blocked_code=ingest_invalid`，列出出错字段 |
| 签发后批准失败 | S1「已签发，流程正在收尾」，到时可手动重试 |
| 实时流断开 | 顶部提示后重连（§12.4） |

---

## 11. 前端设计（Claude）

### 11.1 原则

- 沿用 `design.md` 的令牌（`--hui-*`）、Harness 图标、HarnessSelect、SlidingTabs、`afConfirm`、`toast`、浅色 / 深色 / 跟随系统三种主题、外壳静态 H1 和图标栏。**不另立视觉体系，也不只是换皮。**
- 主视图要回答四个问题：AI 在做什么？我要决定什么？稿子和改动是什么？依据是什么？
- 一屏只有一个主操作。状态色只表达真实状态。

### 11.2 导航与路由

```
外壳图标栏「业务报告」 #/reports
 └─ 报告首页：我的待决（仅限我有权的报告）、项目列表
     └─ 项目 #/reports/p/<pid>[/tasks|decisions|context|learnings|settings]
         └─ 报告任务 #/reports/r/<rid>[/changes[/<from>..<to>]|/review|/context|/s/<sid>|/v/<label>]
```

- 现有规范路由只新增子路径。
- 旧的项目标签值（`queue`、`materials`、`knowledge`）在新的路由解析里映射为 `decisions` 和 `context`。这是同一路由内部的兼容，不属于恢复旧链接。
- `/app/doc-reports.html`、`#/r/`、`#/p/` 继续 404 或不响应。

### 11.3 页面草图

**桌面 1280（浅色；深色只换令牌，布局相同）**

```
┌──┬──────────────────────────────────────────────────────────────────────────────────┐
│▣ │ 业务报告                                                                           │
│▤ ├──────────────────────────────────────────────────────────────────────────────────┤
│◎ │ 演练项目 › 澄湾河段 11 月监测月报            ● AI 正在校审（第 2 轮）  ⏸ 暂停  ⋯ │
│▥ │ 目标：给调度科的月度监测结论…  截止 12-05 · 签发人 王工 · 写作 codex / 校审 claude │
│  ├────────────────────┬──────────────────────────────────────┬─────────────────────┤
│  │ 项目上下文  快照 C2 │ 整稿 | 修订差异 | 校审意见(3)        │ AI 进度              │
│  │ ▸ 目标与范围        │ 一、监测概况                  ✎介入  │ ✓ 资料整理  2m      │
│  │ ▸ 资料 4            │ 本月三个断面共采集 45 份¹，首批签收  │ ✓ 缺项检查          │
│  │ ▸ 知识（已批准）1   │ 45 份²……                            │ ✓ 提纲      1m      │
│  │ ▸ 术语与模板 2      │ 〔待补：下游签收时间〕               │ ✓ 成稿 #2   6m      │
│  │ ▸ 决定 3            │ 二、交叉复核 ……                      │ ✓ 引用核对          │
│  │ ⚠ 1 项新变化        │                                      │ ● 独立校审 #2 …     │
│  │   [更新上下文…]     │ 来源 ¹采样记录#1 ²交接记录#1         │ ○ 签发              │
│  │                     │                                      │ 待你决定（0）       │
│  └────────────────────┴──────────────────────────────────────┴─────────────────────┘
```

**项目页**

```
[报告任务] 待我决定(2)  项目上下文  经验  设置
┌ 要 AI 写什么报告？目标、读者、范围… ───────────────────────────────────────────┐
│ 📎资料 3 ▾  模板 ▾  截止 ▾  签发人 ▾   AI：张三的 codex · 校审 claude ✓可用  [交给 AI 开始 ▶] │
└───────────────────────────────────────────────────────────────────────────────┘
任务列表：标题 · 状态徽章 · 当前节点 · 更新时间
```

**手机 390（56px 图标栏保留，净宽 334px）**

```
┌──┬────────────────────────┐
│▣ │ 澄湾河段 11 月监测月报 │
│▤ │ ● AI 正在校审 #2   ⋯   │
│◎ │ ┌ 待你决定 · 缺资料 ┐ │ ← 有决定时置顶
│▥ │ │ 下游签收时间缺失  │ │
│  │ │ [补资料][继续标注]│ │
│  │ └──────────────────┘ │
│  │ [整稿][差异][意见][进度][上下文] │ ← SlidingTabs，可横向滚动
│  │ 一、监测概况           │
│  │ 本月…共采集 45 份¹     │
│  ├────────────────────────┤
│  │ [签发 V1]（固定底栏）  │ ← 仅签发人在待签发时显示
└──┴────────────────────────┘
```

- 内容区左右边距各 16px，不出现整页横向滚动；表格放在可横向滚动的区域内。
- 测试中继横幅使用琥珀色浅底加强边框，浅色和深色主题下都要清晰。

### 11.4 组件

| 组件 | 职责 | 复用的现有能力 |
|---|---|---|
| `TaskComposer` | 一次交代目标和资料，开跑前做预检 | 资料上传、HarnessSelect |
| `ContextRail` | 上下文与快照：新变化提示、更新上下文对话框 | — |
| `PipelineTimeline` | AI 进度时间线 | `SopRunPanel.runStatus` 的状态映射 |
| `DecisionCard` | 待决定卡片，共 7 类：缺资料、提纲、人工校审、需重跑、需合并、签发、失败 | 「待我确认」卡片规格 |
| `DraftReader` | 整稿阅读 | `SafeHTML` |
| `RevisionDiff` | 修订差异 | 现有 diff 接口 |
| `ReviewFindings` | 校审意见与证据 | — |
| `InterveneEditor` | 人工介入编辑 | `useEditor` |
| `RelayBanner` | 测试中继标注横幅 | — |
| `useReportLive` | 实时更新：SSE、轮询兜底、按 run 分别维护游标 | — |

### 11.5 页面状态

| 状态 | 表现 |
|---|---|
| L1 首屏加载 | 骨架屏；超过 10 秒提示并可重试 |
| L2 局部刷新 | 只在受影响的区块内刷新 |
| B1 没有可用 AI | 见 §10 |
| B2 缺资料 | 见 §10 |
| R1 AI 正在写 | 正文只读，提示可评论或先暂停 |
| D1–D7 待人决定 | 对应 7 类决定卡片 |
| F1 失败或超时 | 见 §10 |
| F2 工作区恢复中 | 显示恢复进度 |
| S1 已签发、正在收尾 | 见 §10 |
| S2 已发布 | 正常阅读 |
| X1 实时流断开 | 顶部提示并重连 |
| X2 无权限或不存在 | 显示「找不到此页面」，不透露报告是否存在 |
| X3 手动模式的历史报告 | 正常阅读，提供转为 AI 流程的入口 |
| M1 测试中继 | 显示 `RelayBanner` |

### 11.6 可自动断言的门槛（P1-6），再加人工审美检查

| 项目 | 门槛 | 怎么断言 |
|---|---|---|
| 外壳 | 390 宽度下图标栏 `x=0、w=56`，主区 `x=56、w=334`；`scrollWidth ≤ clientWidth`；1280 宽度下三栏都可见 | Playwright 读取包围盒 |
| 正文易读 | 正文字号：桌面 ≥ 15px，手机 ≥ 16px；行高 ≥ 1.6；桌面正文栏宽 ≤ 760px，约每行 40 个汉字；段落间距 ≥ 0.6em | `getComputedStyle` |
| 主操作可见 | 在 1280×800 和 390×844 两种视口下，首屏不滚动就能完整看到当前主操作（签发按钮、待决卡片的主按钮、开跑按钮） | 元素包围盒落在视口内 |
| 触控 | 手机上的可点区域 ≥ 44×44px | 包围盒 |
| 对比度 | 浅色和深色主题下，正文、状态徽章、中继横幅的文字对比度 ≥ 4.5:1 | 由计算样式算出 |
| 主题 | 只使用 `--hui-*` 令牌（构建守卫扫描，禁止硬编码色值）；「跟随系统」进出报告视图后保持不变 | 单元测试与浏览器断言 |
| 键盘 | 主路径（开跑、决定、签发、退回）都能只用键盘完成，焦点始终可见 | Playwright |
| 语言 | 英文模式下界面上没有中文（报告正文和资料名称除外） | 扫描 DOM 文本 |
| 人工检查 | 1280 和 390 两种宽度、浅色和深色两种主题，共 4 张截图。由 Claude 和 Antigravity 按同一张清单检查层级、留白、对齐、状态色是否克制，以及与 Harness 其他页面是否一致 | 截图加清单 |

可访问性：时间线使用 `role=list`；决定卡片使用 `role=region` 并设置 `aria-labelledby`；实时状态使用 `aria-live=polite`。

---

## 12. 接口说明（Claude 交付 `docs/api/doc-report-pipeline.md`，Codex 据此实现）

### 12.1 端点

| 方法与路径 | 用途 | 权限 | 主要错误 |
|---|---|---|---|
| `GET /api/doc-report-spaces/:pid/ai-readiness` | 预检 AI 可用性 | 报告读者 | — |
| `GET` 与 `PUT /api/doc-report-spaces/:pid/ai-config` | 执行器、门禁、签发人、上下文上限 | 读：报告读者；写：管理员（交互式） | 409 `row_version_conflict` |
| `POST /api/doc-report-spaces/:pid/tasks` | 新建任务，`start:true` 时立即开跑 | 空间编写角色或管理员 | 422 `materials_required` 或 `context_too_large`；200 且附 `blockers` |
| `POST /api/doc-reports/:id/pipeline` | 历史报告转为 AI 流程 | 编写人或管理员 | 409 `manual_review_in_progress`、`state_conflict` |
| `GET /api/doc-reports/:id/pipeline` | 读取 pipeline 视图 | 报告读者 | 404 |
| `POST …/pipeline/start` | 开跑或重新派发 | 编写人或管理员 | 409 `ai_unavailable`、`invalid_state`、`responsible_user_invalid` |
| `POST …/pipeline/decide` | 门禁决定（签发除外） | 按门禁（§7） | 409 `decision_conflict`；403 `self_review_forbidden` |
| `POST …/pipeline/retry`、`pause`、`resume`、`cancel` | 控制 run | 按 §7 | 202（工作区恢复中）；409 |
| `POST …/pipeline/context` | 更新上下文，并给出重跑起点 | 编写人或管理员 | 409 `snapshot_conflict`、`run_active` |
| `GET …/context-snapshots[/:sid]` | 读取快照 | 报告读者 | 404 |
| `POST …/actions/sign` | 签发 | 签发人或管理员，交互式 | 409 `not_awaiting_signoff`、`draft_changed`、`state_conflict`、`structure_conflict`、`open_comments_changed`；403 `self_signoff_forbidden` |
| `GET …/live` | 聚合 SSE | 报告读者 | 404 |
| 原有报告接口 | 不变 | 不变 | 不变 |
| `/api/test-ai-relay/*` | 测试中继（§5.3） | 中继令牌 | 默认 404 |

**转换参数**：

```json
{"goal","scope","audience","deadline","materialIds":[],"signerIds":[],"baseRevisionId","seedReleaseId?",
 "expectedStateVersion","expectedStructureVersion","idempotencyKey"}
```

**签发参数**：

```json
{"expectedDraftRevisionId","expectedStateVersion","expectedStructureVersion","expectedOpenComments",
 "expectedRunRevision","bump":"major|minor","note","idempotencyKey"}
```

所有写请求都带 `idempotencyKey`（UUIDv4；`crypto.randomUUID` 不可用时用 `ids.js` 的兜底实现）以及对应的预期版本。

### 12.2 `GET /pipeline`（摘要）

```json
{"pipeline":{"reportId","status","rowVersion","runId","runRevision","issueId","definitionSha256",
   "contextSnapshot":{"id","seq","sha256"},"pendingContextChanges":[…],
   "executors":{"writer":{"executorId","label","credentialSubject":"张三","runner":"runner-01","isTestRelay":false},"reviewer":{…}},
   "blockers":[]},
 "nodes":[{"id","name","kind","status","attempt","reworkCount","startedAt","endedAt","summary","gateDecision"}],
 "decision":{"gate","nodeId","attempt","allowed":[…],"returnTargets":[…],"draftRevisionId","structureVersion","openComments","reviewSummary"},
 "caps":{"sign","decideGaps","decideOutline","decideHumanReview","merge","edit","refreshContext","retry","cancel","configure"}}
```

`caps` 由服务端按 §7 计算。前端只看它决定显示哪些按钮，**不在本地推算权限**。

### 12.3 错误体

格式为 `{"code","error","current"?}`。409 尽量附带最新对象。前端把错误码映射成中英文文案，不直接显示后端的原文。

### 12.4 实时流与重连（P1-3）

- **事件**：
  - `snapshot`：完整的 pipeline 视图，连接建立后总是先发；
  - `pipeline`：pipeline 视图有变化时发送；
  - `run`：run 增量；
  - `report_event`：报告事件；
  - `relay`：仅隔离环境；
  - 心跳每 15 秒一次。
- **事件 ID**：`<reportEventId>:<runId>:<runRevision>`。
- **重连**：客户端带 `?after=<reportEventId>&runId=<id>&runRevision=<n>`，也接受 `Last-Event-ID`。服务端**先发 `snapshot`**，再按 `reportEventId` 补报告事件。对 run 的处理：若 runId 与 pipeline 当前 run 相同，从 `runRevision` 之后补发；不同（已开了新 run）就直接以 snapshot 为基准，从新 run 的开头发送。
- **客户端丢弃规则**：按 `(runId, runRevision)` 分别判断。**只有同一个 runId 下更小的 revision 才丢弃。** 切换到新的 runId 时重置游标，不会因为新 run 的 revision 较小而丢掉它。pipeline 视图按 `rowVersion` 丢弃过时的版本。
- **兜底**：连续失败 3 次后，改为每 5 秒轮询 `GET /pipeline` 和 `GET /events?after=`。

### 12.5 并发

- pipeline 的 `row_version`；
- 报告原有的锁（`lockProjectInTx`、`stateVersion`、`structureVersion`、章节 `baseVersion`）；
- 引擎的 `expected`；
- 签发事务在提交后再批准，可对账。

### 12.6 错误码

`ai_unavailable`、`executor_unavailable`、`executor_unpinned`、`credential_missing`、`runner_offline`、`ai_disabled`、`materials_required`、`text_unsupported`、`context_too_large`、`snapshot_conflict`、`run_active`、`decision_conflict`、`self_review_forbidden`、`self_signoff_forbidden`、`report_run_managed`、`not_awaiting_signoff`、`draft_changed`、`structure_conflict`、`open_comments_changed`、`state_conflict`、`manual_review_in_progress`、`responsible_user_invalid`、`ingest_invalid`、`needs_merge`、`dispatch_failed`、`node_timeout`、`relay_request_superseded`、`relay_requires_platform_execution`、`forbidden`、`not_found`。

### 12.7 mock 的边界

- 前端开发时的 fixture 放在 `chatbot/src/doc-reports/dev-fixtures/`，只能通过一个**独立的 Vite 入口** `doc-reports-fixtures.html` 加载，并且只在 `vite --mode fixtures` 下启用。正式入口 `doc-reports.js` 不 import 它。
- 构建守卫测试检查 `web/native-chat` 产物中不含 fixture 标识符。
- fixture **不能作为任何验收证据**。

---

## 13. 兼容与历史数据

1. **已有的手动流程报告**：可以阅读、下载和比较版本。原有的送审、认领、退回、发布操作保留在 ⋯ 菜单的「手动流程」中。也可以转为 AI 流程（§6.3 第 5 条）。
2. **已冻结的版本、导出和引用**：字节不变。验收时用 `c485b60` 生成的历史库逐字节对照。
3. **单章 AI 建议**：接口保留；主界面去掉入口，只在「介入编辑」中保留。是否彻底下线属于未来决定。
4. **旧链接**：继续 404，并且不发出任何报告请求；现有的第 11 号浏览器用例继续守护这一点。

---

## 14. 实施顺序与切片（P1-5）

```
本方案经 Gemini 复核并由用户确认
→ ① Claude：前端（切片 A 的全部界面，加上切片 B 的状态与组件）+ docs/api/doc-report-pipeline.md
→ ② Codex：后端与集成，先做切片 A，联调通过后再做切片 B
→ ③ Codex：Chrome 近部署实测（§15.2）
→ ④ Claude：验收并修改
→ ⑤ Antigravity：独立验收
```

每一步都要在上一步得到 GO 或有条件 GO 之后才开始。

| 切片 | 范围 | 完成标准 |
|---|---|---|
| **A（首段，必须端到端联通）** | 项目页新建任务（加预检）→ 快照 C1 → organize、gaps_check、outline、draft、cite_check、review（含 1 轮返工）→ 回写整稿 → 人在报告页签发 V1 → 导出。引擎守卫、执行器固定、报告派生资源的读写规则、测试中继、迁移 055 和 056、聚合 SSE | 只用 dot 加中继，按 §15.2 的第 1–7、9 步全部跑通，所有负向测试通过 |
| **B（增强）** | 更新上下文与 V1.1、`awaiting_gaps` 决定、提纲和人工校审门禁、needs_merge、历史报告转换、Main Bot 工具、退回到指定节点、异常演练 | §15.2 全部步骤通过 |

前端在第 ① 步就把 B 的界面状态一并完成（只用 fixture 自测）。B 的后端完成前，这些界面由 `caps` 控制不显示。

---

## 15. 验收

### 15.1 自动化（每次提交都要跑）

**Go：**
- pipeline 状态机；
- 快照可复现：输入相同，sha256 相同；
- 跨项目隔离；
- 回写的幂等、冲突和结构版本；
- 评论迁移；
- 禁止自审与自签；
- **引擎守卫逐个表面拒绝**（§6.1 列出的每一个）；
- 报告授权的构造点只在报告服务（架构测试）；
- 报告派生资源的读写，含平台管理员应急只读和审计；
- 只纳入已批准的项目共享知识，个人知识不挂载；
- 执行器固定：运行中修改角色执行器后重试，执行器不变；
- 中继：5 个启用条件逐一缺失时都不可用，环境变量为空时也不可用；路径白名单；超时；迟到回复；
- MySQL 临时库执行 055 和 056 并比对 preflight 哈希。

**前端：**
- 路由；
- `useReportLive`：跨 runId 不丢事件、重连时先收 snapshot；
- 每个页面状态；
- `caps` 到按钮的映射；
- §11.6 的门槛（单元测试与浏览器测试）；
- fixture 不进构建产物。

**浏览器：**
- 05–13 号用例保持通过；
- 新增第 14 号 AI 流程用例：回归时用中继，由脚本按阶段回复。

### 15.2 Chrome 近部署端到端（Codex 执行，dot 扮演 AI）

**环境：**
- 用带 `relay_test_adapter` 标签的构建；
- 满足 5 个启用条件；
- 开启鉴权；
- 普通 HTTP，主机名不是 localhost（例如映射到本机的 `loopforge-report.test`，此时 `isSecureContext=false`）；
- 合成数据库。

**账户**：发起人兼编写人、签发人、校审人、只读成员各一个，外加一个未加入项目的账户，以及一个未加入项目、开启应急只读的平台管理员。

**资料**：只用 `docs/ai-doc-platform/water-pilot/` 下的合成文件。

**步骤：**

1. 发起人在项目页一次性交代目标并勾选采样记录、交接记录、编校约定，点击开跑。预检显示「测试中继（非模型）」和凭据主体。
2. 中继收到 organize 请求，信封中的快照清单和 sha256 与 `GET context-snapshots` 一致。dot 回交 source-index 和 gaps（非阻塞），以及 pass。
3. dot 回交提纲，接着回交带引用的整稿，首轮**有意写成 90 份**。`cite_check` 真实运行并通过（它不判断数字）。
4. dot 以独立校审身份提交 rework，findings 的 evidence 引用交接记录中的「同一批，45 份」。`draft` 的下一次尝试在 `review-feedback/` 里读到这条 finding。dot 回交 45 份的修订稿，校审 pass。
5. 回写生成 `ai_draft` 修订，报告页显示整稿、差异（#1 → #2，标注依据 F2）和意见。四个会话看到的进度一致。只读成员没有任何操作按钮。未加入项目的账户看到 404。应急管理员能只读，并生成 `break_glass_read` 事件。
6. **拒绝验证**：以下操作都被拒绝，并显示 `report_run_managed` 或相应错误：在「待我确认」上批准签发；Main Bot 调用 `runs_approve`；IM 卡片（测试频道）；房间批准；用 Bearer 调用签发；发起人自己签发。
7. 签发人在报告页签发 V1，下载 Markdown、HTML、Word，内容正确，V1 中不含 47。
8. 上传补测交接单，显示「1 项新变化」，更新为 C2，从 draft 重跑。dot 回交 47 份的稿件。签发人「退回到 draft」并附说明。dot 再交一次。签发 V1.1。V1 的冻结字节不变。
9. **异常**：
   - 中继关闭时显示 B1；
   - dot 调用 `fail`，或请求超时，出现 F1，重试后恢复；
   - 回交不合 schema 时返回 422；
   - 迟到回复返回 409；
   - 两个会话同时决定，后到者收到 409；
   - 断网后重连，进度补齐；开了新 run 后事件不丢；
   - AI 运行中编辑被拒绝；
   - 缺资料场景：gaps 写成 blocking，出现 `awaiting_gaps`，选择「继续并标注」前，会校验 organize 的产物；
   - 运行中修改角色执行器，重试时执行器不变。
10. **历史对照**：用 `c485b60` 生成的旧库打开旧报告和旧版本，内容与导出逐字节一致；旧链接 404 且不发报告请求。
11. **视觉**：在 1280 和 390 两种宽度、浅色和深色两种主题下截图；§11.6 的自动门槛全部通过。

**证据**：命令、日志、截图、HAR（去掉 Cookie）、中继请求与回复的 JSONL（只含合成资料），供 Claude 和 Antigravity 两轮复验。

**未验，任何报告都不得写成通过**：
- 真实模型的接入与输出质量；
- 真实知识库；
- 正式部署（反向代理和 HTTPS）；
- 桌面 Word 或 WPS；
- 真实中文输入法；
- 读屏软件；
- 真人在无指导下使用。

### 15.3 Claude 验收与 Antigravity 独立验收

- **Claude**：用固定提交的 git 归档，在隔离缓存中独立构建；复跑 §15.1 和 §15.2 的关键步骤，用中继 JSONL 复验；核对实现与接口说明是否一致；前端问题由 Claude 修改，后端问题交回 Codex。
- **Antigravity**：独立验收，给出 GO、有条件 GO 或 NO GO。

---

## 16. 决策分类

### 16.1 本轮已确认（不再讨论）

1. 分工例外：Claude 先做前端和接口说明，Codex 再做后端和集成。验收顺序按本文。
2. 当前没有真实 AI API。验收时由 dot 通过隔离中继扮演写作 AI 和校审 AI；真实模型和真实知识库列为未验，不需要任何真实凭据。
3. 不用真实资料、密钥或付费 API；不恢复旧链接。

### 16.2 安全默认（无需真人决定，按此开发，可在配置里调整）

| 项 | 默认 |
|---|---|
| 门禁 | 只有缺资料和签发；提纲确认和人工校审关闭 |
| 自审与自签 | 禁止（沿用 `AllowSelfReview=false`） |
| 知识 | 只用已批准、启用、项目共享的绑定，在服务端检索；个人知识一律不挂载 |
| 报告派生资源 | 读写都按报告规则；平台管理员只能应急只读，并留审计 |
| 测试中继 | 代码可以合进主线，但默认构建不包含，正式环境不可用 |
| 快照 | 永久保留；run 工作区按平台现有策略回收 |
| 单章 AI 建议 | 接口保留，主界面去掉入口 |
| LOOP 用量 | 计入报告空间现有的 `AIDailyTokenLimit`；超出时预检阻塞（中继用量为 0） |

### 16.3 未来事项：接入真实模型或知识库之前再决定（不阻塞本轮隔离开发）

1. 真实提供方选哪家；写作与校审是否必须用不同的提供方。
2. 数据外发策略：哪些项目或密级允许把资料作为提示词发给模型。建议加项目级外发开关，默认关闭，并纳入预检。
3. 知识库进入 AI 上下文时，除现有的批准流程外是否还要单独授权。
4. 单章 AI 建议是否彻底下线。

---

## 17. 风险与缓解

| 风险 | 缓解 |
|---|---|
| 通过其他入口签发或控制报告 run | 引擎入口统一守卫；报告授权只在报告服务内构造；逐个表面写负向测试；卡片不显示操作按钮 |
| 平台管理员越权读取或混用权限 | 报告派生资源改用报告读规则；应急只读有审计；跨项目列表隐藏 |
| 产物丢失后流程继续往下走 | 不使用 agent 的 human 终态；缺资料由脚本门禁处理；继续前校验产物 |
| 执行器在运行中漂移 | 快照固定执行器，并在派发和执行两处校验 |
| 中继泄漏到正式环境 | 构建标签加 5 个正向条件；默认 404；预检中有标注；启动时告警 |
| 回写与人工修改互相覆盖 | AI 运行时正文只读；同时校验修订基准和结构版本；冲突转 needs_merge；不提供整稿覆盖 |
| 迁移在线上出错 | 先 preflight，执行后复核；MySQL 临时库演练；脚本只加不改 |
| 只换了皮而信息架构没变 | §11 的四个问题、自动门槛、人工审美清单 |
| 与上游合并冲突 | 引擎改动集中在守卫、输入和执行器三处；验收时做合并演练 |

---

## 附录 A：源码证据索引（`720cc706`）

| 主题 | 位置 |
|---|---|
| 引擎控制方法与调用方 | `internal/engine/run_ops.go:145-216,276`；`internal/httpapi/runs.go:234-400`；`bot_interactions.go:255-290`；`room_runs.go:380-405`；`bot_node_answer.go:219`；`evolution_jobs.go:786`；`internal/botinteraction/push_card.go:84` |
| agent 终态与产物保存顺序 | `internal/engine/node_execute.go:736-810,1000-1075,1076-1130,1200-1290`；`gate_submit.go:25-130` |
| 返工反馈只传 reason | `internal/engine/node_outcome.go:54-125`；`run_ops.go:341` |
| 执行器优先级 | `internal/engine/node_execute.go:204-230`；`sop_executors.go:227-345`；`assets.go:350-375`；`internal/repo/catalog.go:410-425` |
| 种子启动与派发 | `internal/engine/run_start.go:40-140`；`internal/httpapi/dispatch.go:17-40,247` |
| 输入交接 | `internal/engine/artifacts.go:21-66`；`legacy_handoff.go:111-160`；`node_outputs.go:301-313` |
| 知识优先级与绑定 | `internal/engine/assets.go:165-200`；`node_execute.go:895-930`；`internal/repo/doc_report_ai_models.go:28-47`；`doc_report_knowledge.go:60-170`；`doc_report_ai.go:105-142` |
| 读写守卫与管理员放行 | `internal/httpapi/project_write_access.go:115-215`；`doc_reports.go:84-140` |
| 报告状态、动作与签发相关 | `internal/docreport/state.go`；`policy.go`；`internal/repo/doc_reports.go:200-300`；`doc_report_transitions.go:50-212`；`doc_report_sections.go:34-106`；`doc_report_review_models.go:27-44` |
| 迁移与测试数据 | `migrations/054_doc_report_rsi.sql`；`docs/ai-doc-platform/database-preflight.sql`；`internal/repo/opentest.go:72`；AGENTS.md「迁移与 seed」 |
| 提供方 | `internal/runtime/provider.go:48-165`；`provider_mock.go`；`runner.go:25-70,195-225` |
| 前端约定与 390 宽度实测 | `design.md`；上一阶段探针：图标栏 x=56，主区 w=334，scrollWidth=390 |
