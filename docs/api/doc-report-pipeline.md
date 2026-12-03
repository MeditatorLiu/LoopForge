# AI 报告流程接口说明（前端 → 后端交接）

> 状态：前后端报告流程已实现。
> 依据：`spec/ai2ai/plan/ai-first-report-workflow.md`（修订 2，SHA-256 `0148dced…f417`，Gemini GO）。
> 前端代码：`chatbot/src/doc-reports/`（`pipeline.js`、`useReportLive.js`、`Task.jsx`、`TaskDecision.jsx`、`TaskTimeline.jsx`、`TaskDraft.jsx`、`TaskChanges.jsx`、`TaskFindings.jsx`、`TaskContext.jsx`、`Composer.jsx`、`AiConfig.jsx`、`task.css`），测试在 `chatbot/tests/doc-reports-pipeline.test.jsx`、`doc-reports-fixture-isolation.test.js`。
> 本文是 Codex 实现后端与集成的唯一契约；前端只读取这里写明的字段。字段改名或语义变化必须先改本文，再改两端。

**AI 内容的来源。** 前端**从不生成、补写或伪造 AI 内容**。提纲、整稿、校审意见、修订都只来自后端回写的报告修订和 run 的 GateResult。

- **真实提供方**：内置执行器（codex、claude-code、codebuddy、Agent CLI），在负责人的执行机器或云池上运行。
- **当前验收**：没有可连接的真实 API。验收时由 **dot** 经**隔离测试中继**（§9）读取同一请求与上下文，再回交产物。中继只在隔离环境启用；默认构建里不存在。
- **前端开发样例**：`chatbot/src/doc-reports/dev-fixtures/` 下的样例只供前端开发自查，只能经 `doc-reports-fixtures.html` 这个独立入口加载，**不进生产构建，不作为任何验收证据**（§12）。

---

## 1. 约定

- 路径都以 `/api` 开头。请求和响应都是 UTF-8 JSON，SSE 除外。时间格式为 RFC 3339 UTC。
- 认证沿用报告空间现有规则（`docs/api/doc-reports.md`）：浏览器登录会话，写请求必须同源。下列标注为「交互式」的动作拒绝 Bearer 令牌。
- 所有写请求都带：
  - `idempotencyKey`：UUIDv4，同一意图重试时沿用同一个值；
  - 对应的预期版本号。

  服务端在 24 小时内对同一 `(actor, idempotencyKey)` 重放首次响应（沿用 `doc_report_idempotency`）。请求体不同但键相同时返回 409 `idempotency_mismatch`。
- 错误体：`{"code":"…","error":"中文说明","current":{…可选的最新对象}}`。409 时尽量附上 `current`（最新的 PipelineView 或报告），前端据此原地刷新。前端按 `code` 显示自己的中英文文案（`chatbot/src/doc-reports/messages.js`），不直接显示 `error`。
- 404 一律表示「不存在或无权访问」，不区分两者。
- 已实现的路由不得返回无 `code` 的 404。读取流程、预检、AI 设置或待决定事项失败时，前端显示对应错误并提供重试。

---

## 2. 身份、角色与 caps

### 2.1 角色来源

| 层级 | 位置 | 取值 | 说明 |
|---|---|---|---|
| 项目成员 | `GET /doc-report-spaces/:pid` 的 `members[]` | — | 报告读者（含只读成员） |
| 空间角色（资格） | `GET /doc-report-spaces/:pid` 的 `roles[]`：`{projectId,userId,role,grantedBy,grantedAt,stale}` | `writer`、`reviewer`、**`signer`（新增）** | 决定谁可以被指派为某份报告的对应角色；`PUT /doc-report-spaces/:pid/roles/:uid` 的 `{"roles":["writer","signer"]}` 接受 `signer` |
| 报告参与人 | `GET /doc-reports/:id` 的 `participants[]`：`{reportId,userId,role,addedBy,addedAt}` | `writer`、`reviewer`、**`signer`（新增）** | 本报告的实际分工 |
| 报告管理员 | 项目 Owner（`caps.admin`） | — | 配置与兜底 |
| 发起人 | `pipeline.initiator` | — | 新建任务的人；禁止自审和自签 |
| 负责人 | `pipeline.responsible` | — | run 的凭据主体；默认等于发起人 |

`GET /doc-reports/:id` 的 `caps` 新增 `assignedSigner`。`GET /doc-report-spaces/:pid` 的 `caps` 新增 `signerRole`。

### 2.2 PipelineView.caps（由服务端计算，前端只按它显示按钮）

| cap | 为 true 的条件（服务端判定） |
|---|---|
| `view` | 报告读者 |
| `start` | 编写人或管理员，且 `status ∈ {ready, blocked_no_ai, dispatch_failed}` |
| `pause` / `resume` | 编写人或管理员，且 run 处于运行中或已暂停 |
| `cancel` | 发起人或管理员，且流程未结束 |
| `retry` | 编写人或管理员，且 `status ∈ {failed, needs_rerun}` |
| `refreshContext` | 编写人或管理员，且 run 处于等待、暂停或失败 |
| `decideGaps` / `decideOutline` | 编写人或管理员，且当前停在对应门禁 |
| `decideHumanReview` | 本报告的校审人（**不是**发起人或负责人，除非开启 `allowSelfReview`）或管理员 |
| `edit` | 交互会话中的已分工编写人或项目管理员，项目未归档，报告处于 drafting，且流程处于 paused、failed、needs_rerun、awaiting_gaps、awaiting_outline、needs_merge 之一，且 `pipeline.writing=false` |
| `merge` | 具有上述编辑权限且当前门禁为 needs_merge |
| `returnTo` | 当前门禁允许退回，且调用人有该门禁的决定权 |
| `sign` | 交互式会话，本报告签发人或管理员，不是发起人或负责人（除非开启 `allowSelfReview`），`status=awaiting_signoff` |
| `configure` | 管理员，交互式 |
| `convert` | 尚无 pipeline，且编写人或管理员，且报告处于 drafting（无进行中的送审）或 released |

章节编辑仅开放 `PUT /sections/:sid`，字段为 `heading`、`body` 和 `baseVersion`。章节增删和排序由 AI 流程管理。保存成功后记录操作人、时间和章节。过期版本返回 409 `section_conflict`。ready、dispatch_failed、signed_pending_run 或 `pipeline.writing=true` 时，编写请求返回 409 `report_run_managed`。签发人、校审人、读者及非交互身份无编辑权限（403），普通项目外用户不可见（404）。

`pipeline.writing` 由服务端计算。running、dispatching 或存在执行中、排队中的节点时为 true。仅在 needs_merge 下，已成功的 draft 和 cite_check 对应的下游 review 可以保留 running 而等待合并，其他 running 或 queued 节点仍然锁稿。原生 review 在调用执行器前核对成稿基准，遇到过期稿停下来等待。两种合并决定都会重新运行 draft，正文随即锁定。最后一次自动返工交回过期稿时，撰写人仍可确认合并，自动返工额度继续按原上限计算。

awaiting_human_review 和 awaiting_signoff 期间锁定正文，确保校审和签发所看到的文本就是获准的文本。如需修改，请先退回。

### 2.3 各状态下的可见动作（前端已实现的映射）

| `pipeline.status` | 主操作（实心） | 次操作 | 还需要的 cap |
|---|---|---|---|
| `ready` | 开始 | 取消 | `start` |
| `blocked_no_ai` | 重新检查 | 取消 | `start`；界面列出 `blockers[]` |
| `dispatch_failed` | 重新派发 | 取消 | `start` |
| `running` | — | 暂停、取消 | `pause` |
| `paused` | 继续 | 介入编辑、更新上下文、取消 | `resume` |
| `awaiting_gaps` | 补资料（打开更新上下文） | 按现有资料继续并标注缺项、取消 | `decideGaps` |
| `awaiting_outline` | 通过提纲 | 退回到… | `decideOutline` |
| `awaiting_human_review` | 校审通过 | 退回到… | `decideHumanReview` |
| `needs_rerun` | 重新运行本步骤（可附说明） | 退回到…、取消 | `retry` |
| `needs_merge` | 让 AI 基于最新稿重做 | 逐章选择 | `merge` |
| `failed` | 重试本步骤（可附说明） | 退回到…、取消 | `retry` |
| `awaiting_signoff` | **签发 V{n}** | 退回到… | `sign` / `returnTo` |
| `signed_pending_run` | —（显示「已签发，流程收尾中」） | 超过 2 分钟后显示「重试收尾」 | `sign` |
| `released` | 开启修订 | 下载 | `start` |
| `cancelled` | — | — | — |

---

## 3. 状态定义

### 3.1 `pipeline.status`

| 状态 | 进入条件 | 离开条件 |
|---|---|---|
| `ready` | 任务已建好但未派发（`start:false`） | 开跑 → `running`；预检不过 → `blocked_no_ai` |
| `blocked_no_ai` | 预检出现 blocker | 重新检查通过并开跑 |
| `dispatch_failed` | 派发出错（事务已提交） | 重新派发 |
| `running` | run 正在执行 agent 或 script 节点 | 见下文各状态 |
| `awaiting_gaps` | `gaps_check` 退出码为 3 | 补资料（更新上下文并重跑 organize），或继续（服务端先校验 organize 的产物和快照，再持授权通过 `gaps_check`） |
| `awaiting_outline` / `awaiting_human_review` / `awaiting_signoff` | run 停在 `reportGate=outline`、`human_review`、`signoff` 的 approval 节点；`awaiting_signoff` 还要求整稿已回写 | 决定或签发 |
| `needs_rerun` | agent 违规提交了 human，或返工用尽 | 重跑、退回或取消 |
| `needs_merge` | 回写时 `baseRevisionId` 或 `baseStructureVersion` 已过期 | 由 merge 决定 |
| `paused` | run 已暂停 | 继续 |
| `failed` | 节点失败或超时（`node_timeout`） | 重试、退回或取消 |
| `signed_pending_run` | 版本已冻结，批准 signoff 节点尚在对账 | 对账成功 → `released` |
| `released` | 已签发 | 开启修订 → `running`（新 run） |
| `cancelled` | 已取消 | 终态 |

### 3.2 `nodes[].status`

取值：`pending`、`queued`、`running`、`succeeded`、`failed`、`waiting_approval`、`paused`、`cancelled`、`skipped`。前端的图标、颜色和文案映射见 `pipeline.js` 的 `nodeStatusMeta`。

### 3.3 报告本身的 `report.state`

沿用原取值。AI 流程中的报告在签发前是 `drafting`，签发后是 `released`。

---

## 4. 接口

### 4.1 预检：`GET /doc-report-spaces/:pid/ai-readiness`

报告读者可调用。即使不 ready 也返回 200。

```json
{
  "ready": false,
  "checkedAt": "2026-12-02T08:00:00Z",
  "requireMaterials": true,
  "executors": {
    "writer": {"executorId":"codex","label":"Codex","model":"","isTestRelay":false,"ready":false,
               "credentialSubject":{"userId":11,"name":"林工"},"runner":{"id":"runner-01","name":"runner-01","online":false}},
    "reviewer": {"executorId":"claude-code","label":"Claude Code","model":"","isTestRelay":false,"ready":false,
               "credentialSubject":{"userId":11,"name":"林工"},"runner":null}
  },
  "budget": {"dailyTokenLimit": 200000, "usedToday": 0},
  "blockers": [
    {"code":"runner_offline","role":"writer","message":"写作执行机器 runner-01 离线","ownerRole":"responsible","fixHref":"#/settings/runners"},
    {"code":"credential_missing","role":"reviewer","message":"负责人尚未保存 Claude Code 凭据","ownerRole":"responsible","fixHref":"#/settings/profile"}
  ]
}
```

- **只显示凭据属于谁，绝不返回凭据内容。**
- `blockers[].code` 取值：`ai_disabled`、`executor_unavailable`、`credential_missing`、`runner_offline`、`relay_requires_platform_execution`、`budget_exhausted`、`responsible_user_invalid`。
- 测试中继启用并被选中时，`isTestRelay:true`，`label` 固定为「测试中继（非模型）」。

### 4.2 AI 流程配置：`GET` / `PUT /doc-report-spaces/:pid/ai-config`

读：报告读者。写：管理员，交互式。

```json
{"rowVersion":3,
 "writerExecutor":{"executorId":"codex","model":"","effort":""},
 "reviewerExecutor":{"executorId":"claude-code","model":"","effort":""},
 "gates":{"outline":false,"humanReview":false},
 "requireMaterials":true,
 "contextLimits":{"maxBytes":8388608,"maxItems":200},
 "availableExecutors":[{"executorId":"codex","label":"Codex","isTestRelay":false}]}
```

`PUT` 请求体同上（不含 `availableExecutors`），带 `rowVersion`。冲突时返回 409 `row_version_conflict`。

### 4.3 新建任务：`POST /doc-report-spaces/:pid/tasks`

空间编写角色或管理员可调用。请求：

```json
{"title":"澄湾河段 11 月监测月报","goal":"给调度科的月度监测结论，分列采集数与签收数","scope":"三个断面；不含水质评价","audience":"调度科",
 "deadline":"2026-12-05","template":"standard",
 "materialIds":["mat_a","mat_b"],"knowledgeBindingIds":[],
 "writerIds":[11],"reviewerIds":[],"signerIds":[13],
 "start":true,"origin":{"kind":"report_page"},"idempotencyKey":"0f3c…"}
```

- 成功返回 201，响应为 `{"report":{…DocReport},"issue":{"id":"issue-…","number":42},"pipeline":PipelineView,"blockers":[]}`。
- `start:true` 但预检不通过时：同样返回 201，`pipeline.status="blocked_no_ai"`，`blockers` 不为空，**不派发**。
- 校验错误：
  - 422 `materials_required`、`text_unsupported`、`context_too_large`（`current.largest[]` 列出最大的几项）；
  - 422 `participants_required`、`invalid_participant`（签发人必须拥有 `signer` 资格，且不能是发起人，除非开启 `allowSelfReview`；违反时返回 `self_signoff_forbidden`）。
- 需求、报告、pipeline 和快照 C1 在一个事务里完成，**不留孤儿对象**。派发失败返回 201，`status=dispatch_failed`。

### 4.4 历史报告转为 AI 流程：`POST /doc-reports/:id/pipeline`

编写人或管理员可调用。

```json
{"goal":"…","scope":"…","audience":"…","deadline":"…","materialIds":[],"signerIds":[13],
 "baseRevisionId":"rev_…","seedReleaseId":"",
 "expectedStateVersion":7,"expectedStructureVersion":3,"start":true,"idempotencyKey":"…"}
```

- 成功返回 201 PipelineView。
- 报告处于 in_review、reviewed、returned 时返回 409 `manual_review_in_progress`；版本号不一致返回 409 `state_conflict` 或 `structure_conflict`。

### 4.5 读取：`GET /doc-reports/:id/pipeline`

报告读者可调用。有 pipeline 时返回 **PipelineView**（§5）。没有 pipeline 时返回 200：

```json
{"pipeline":null,"conversion":{"allowed":true,"reason":""},"caps":{"convert":true,"view":true}}
```

### 4.6 控制

都返回 200 和最新的 PipelineView。

| 路径 | 请求体 | 说明 |
|---|---|---|
| `POST /doc-reports/:id/pipeline/start` | `{expectedRowVersion, idempotencyKey}` | 开跑、重新检查后开跑、重新派发、开启修订（released 时会先执行 `start_draft`）。可能返回 409 `ai_unavailable`（附 `current.blockers`）、`invalid_state`、`responsible_user_invalid` |
| `POST …/pipeline/pause` | `{expectedRunRevision, idempotencyKey}` | |
| `POST …/pipeline/resume` | `{expectedRunRevision, note?, idempotencyKey}` | |
| `POST …/pipeline/cancel` | `{expectedRunRevision, reason, idempotencyKey}` | 前端已先用 `afConfirm` 二次确认 |
| `POST …/pipeline/retry` | `{nodeId, note?, expectedRunRevision, expectedAttempt, idempotencyKey}` | 支持请求头 `Prefer: respond-async`：需要恢复工作区时返回 202 `{"workspaceRestore":{"status":"restoring","startedAt":"…"},"retryAfterMs":1000}`，前端轮询 `GET …/pipeline` 直到出现新的 attempt |
| `POST …/pipeline/decide` | 见 §4.7 | |
| `POST …/pipeline/context` | 见 §4.8 | |

### 4.7 门禁决定：`POST /doc-reports/:id/pipeline/decide`

```json
{"decisionId":"dec_…","gate":"gaps","action":"continue","targetNodeId":"","note":"下游签收时间暂缺，按现有资料标注",
 "sections":[],"expectedRunRevision":412,"expectedRowVersion":7,"idempotencyKey":"…"}
```

`decisionId` 取自 `PipelineView.decision.id`。各门禁允许的 `action`：

| gate | action |
|---|---|
| `gaps` | `continue`、`cancel`（补资料走 §4.8 的 `rerunFrom:"organize"`） |
| `outline` | `approve`、`return`（需要 `targetNodeId`） |
| `human_review` | `approve`、`return` |
| `signoff` | 只有 `return`（签发走 §4.9） |
| `needs_rerun` / `failed` | 后端实际 `allowed` 为 `["retry"]`。前端**不走 decide**，改调 §4.6 的 `POST …/pipeline/retry`，请求体为 `{nodeId: decision.nodeId, expectedAttempt: decision.attempt, note, expectedRunRevision, idempotencyKey}`（联调修正）。`allowed` 里同时出现 `return` 或 `cancel` 时，前端再显示对应按钮 |
| `needs_merge` | `merge_ai`、`merge_choose`（附 `sections:[{"sectionId":"sec_…","keep":"current"\|"ai"}]`） |

继续、通过提纲、退回、恢复、重试和合并时，有人工修改就先冻结 `kind=edit` 修订。修订出现在历史和差异视图中。下一次运行输入包含 `handoff/draft-after-human-<修订序号>.json` 和逐章记录修改前后内容、修改人与时间的 `handoff/human-edits.md`。原始上下文快照保持冻结。AI 必须保留人工修改，有证据冲突则在 notes 中说明。成稿已成功过时，从成稿或更早步骤重跑并重新校审，通过后才能签发。

`merge_choose` 仅限当前 needs_merge 门禁的编写人或管理员。请求必须对 `decision.merge.sections` 的每个 sectionId 恰好选择一次 current 或 ai，遗漏、重复、多余或非法选项返回 422 `invalid_merge_sections`。选择一侧不存在的章节表示省略该章，至少保留一章。所选稿冻结为人工修订，随后重新成稿与校审。

- 错误：
  - 409 `decision_conflict`：已有人先做了决定，`current` 带最新视图，`current.decision` 可能为 null，并附上先决者 `current.lastDecision={actor,action,at}`；
  - 403 `self_review_forbidden`；
  - 422 `gaps_artifacts_missing`：organize 的产物不全，只能重跑。
- **签发门禁的通过和人工校审的通过不接受 Bearer**，也不会出现在 Main Bot 工具中。

### 4.8 更新上下文：`POST /doc-reports/:id/pipeline/context`

```json
{"baseSnapshotId":"ctx_2","add":[{"kind":"material","id":"mat_c"}],"remove":[],"rerunFrom":"draft","note":"补测交接单",
 "expectedRunRevision":420,"idempotencyKey":"…"}
```

- 成功返回 200 PipelineView，`contextSnapshot.seq` 加一。
- 错误：409 `snapshot_conflict`、`run_active`（运行中，需先暂停）；422 `context_too_large`。
- `rerunFrom` 取值：`organize`、`outline`、`draft`。

### 4.9 签发：`POST /doc-reports/:id/actions/sign`（交互式）

```json
{"expectedDraftRevisionId":"rev_…","expectedStateVersion":9,"expectedStructureVersion":3,"expectedOpenComments":0,
 "expectedRunRevision":433,"bump":"major","note":"已核对首批与补测数量","idempotencyKey":"…"}
```

- 成功返回 200：`{"pipeline":PipelineView,"release":{…docReportRelease},"report":{…}}`。
- 错误：
  - 409 `not_awaiting_signoff`、`draft_changed`、`state_conflict`、`structure_conflict`、`open_comments_changed`（`current.openComments`）；
  - 403 `self_signoff_forbidden`、`forbidden`。
- 版本冻结后，若批准 signoff 节点失败，返回 200，`pipeline.status="signed_pending_run"`。
- **回复形状与其他控制不同（联调确认）：** 签发回复是封套 `{pipeline: PipelineView, release, report, decisionEventId}`，`pipeline` 字段本身就是完整的 PipelineView；幂等重放返回同一份已存 JSON。start、pause、resume、cancel、retry、decide、context 则直接返回 PipelineView。
- **前端的统一处理（`pipeline.js#viewFrom`）：**
  - 所有写操作的回复、409 的 `current`、SSE 帧、轮询结果，都先归一化成 PipelineView。
  - 归一化接受两种形状：裸视图，或上述封套。条件是 `pipeline.reportId` 非空、等于当前路由的报告 ID、且带有 `nodes` 数组。
  - 不满足条件的 2xx 回复不渲染，改为重新读取 `GET …/pipeline`：读取成功则提示「返回内容不完整，已重新读取」；读取失败则保留原状态，并提示「已提交但无法读取最新状态，请刷新，不要重复操作」。不会显示虚构的成功结果。
  - 整稿、差异等请求始终使用路由里的报告 ID。

### 4.10 快照：`GET /doc-reports/:id/context-snapshots`、`/context-snapshots/:sid`

- 列表：`[{id,seq,sha256,createdAt,createdBy:{userId,name},reason,itemCount,bytes}]`。
- 详情：在列表字段之外再加 `items[]`（见 §5 的 `contextSnapshot.items`），每项带 `contentHref`（指向资料或知识片段的只读链接）。

### 4.11 待我决定：`GET /doc-report-spaces/:pid/decisions`

返回 `[{reportId,title,status,gate,nodeName,since,caps:{sign,decide}}]`，只列当前用户有权决定的项。项目「待我决定」使用此接口。首页队列继续使用 `/queue`。

### 4.12 原有接口的增量字段

| 接口 | 增量 |
|---|---|
| `GET /doc-report-spaces/:pid/reports` | 每行增加 `pipeline: {status, gate, currentNodeId, currentNodeName, updatedAt, isTestRelay} \| null` |
| `GET /doc-reports/:id` | `participants[].role` 可以是 `signer`；`caps.assignedSigner` |
| `GET /doc-report-spaces/:pid` | `roles[].role` 可以是 `signer`；`caps.signerRole` |
| `GET /doc-reports/:id/revisions` | 每个 revision 增加 `provenance: {aiProvider, executorId, executorLabel, isTestRelay, runId, nodeId, attempt, contextSnapshotId} \| null` 和 `authorName`；`kind` 可以是 `ai_draft`；每个 release 增加 `releasedByName` |
| `GET /doc-reports/:id/revisions/:ref`（版本） | 正式版增加 `pipelineRunId`、`signoffNote`、`provenance` 汇总（是否含测试中继内容） |
| `GET /doc-reports/:id/diff?from=rev-1&to=rev-2` | 不变；前端用它做「修订差异」 |
| `GET /doc-reports/:id/revisions/draft?render=1` | 不变；前端用它渲染「整稿」 |

---

## 5. PipelineView（真实形状示例，合成数据）

```json
{
  "pipeline": {
    "reportId": "doc_7c1e", "projectId": "doc-river", "projectName": "澄湾河段演练项目", "issueId": "issue-1764662400", "issueNumber": 42,
    "status": "awaiting_signoff", "statusSince": "2026-12-02T08:41:10Z", "rowVersion": 9,
    "runId": "run_9f2a", "runRevision": 433, "runStatus": "waiting",
    "goal": {"goal": "给调度科的月度监测结论，分列采集数与签收数", "scope": "三个断面；不含水质评价", "audience": "调度科", "deadline": "2026-12-05"},
    "initiator": {"userId": 11, "name": "林工"}, "responsible": {"userId": 11, "name": "林工"},
    "signers": [{"userId": 13, "name": "王工"}],
    "definition": {"workflowId": "report-ai-first", "sha256": "4be1…", "gates": {"outline": false, "humanReview": false}},
    "contextSnapshot": {"id": "ctx_2", "seq": 2, "sha256": "9a0c…", "createdAt": "2026-12-02T08:02:00Z",
      "createdBy": {"userId": 11, "name": "林工"}, "itemCount": 6, "bytes": 18234,
      "items": [
        {"kind": "brief", "id": "brief", "title": "目标与范围", "sha256": "…", "bytes": 312},
        {"kind": "material", "id": "mat_a", "title": "采样记录.txt", "sha256": "…", "bytes": 2210, "authorization": {"source": "project_material"}},
        {"kind": "material", "id": "mat_b", "title": "交接记录.txt", "sha256": "…", "bytes": 1980, "authorization": {"source": "project_material"}},
        {"kind": "glossary", "id": "mat_g", "title": "编校约定.txt", "sha256": "…", "bytes": 860},
        {"kind": "knowledge", "id": "kb_bind_1:chunk_3", "title": "演练编校资料 · 第 3 段", "sha256": "…", "bytes": 1500,
          "authorization": {"bindingId": "kb_bind_1", "approvedBy": {"userId": 12, "name": "宋工"}, "approvedAt": "2026-12-01T03:00:00Z"}},
        {"kind": "decision", "id": "evt_88", "title": "按现有资料继续，标注下游签收时间待补", "sha256": "…", "bytes": 96}
      ]},
    "pendingContextChanges": [{"kind": "material_added", "id": "mat_c", "title": "补测交接单.txt", "at": "2026-12-02T08:50:00Z", "by": {"userId": 11, "name": "林工"}}],
    "executors": {
      "writer":   {"executorId": "relay-test", "label": "测试中继（非模型）", "isTestRelay": true, "credentialSubject": null, "runner": null},
      "reviewer": {"executorId": "relay-test", "label": "测试中继（非模型）", "isTestRelay": true, "credentialSubject": null, "runner": null}},
    "blockers": [], "blockedCode": "",
    "origin": {"kind": "main_bot", "conversationId": "conv_31", "conversationTitle": "11 月月报"},
    "draft": {"revisionId": "rev_5", "label": "rev-5", "kind": "ai_draft", "attempt": 2, "ingestedAt": "2026-12-02T08:40:58Z",
      "structureVersion": 3, "stateVersion": 9, "contextSnapshotId": "ctx_2", "contextSnapshotSeq": 2},
    "latestReleaseLabel": "",
    "usage": {"tokens": 0},
    "startedAt": "2026-12-02T08:02:05Z", "updatedAt": "2026-12-02T08:41:10Z"
  },
  "nodes": [
    {"id": "organize", "name": "资料整理", "kind": "agent", "status": "succeeded", "attempt": 1, "maxAttempts": 2, "reworkCount": 0, "maxReworks": 0,
     "startedAt": "…", "endedAt": "…", "durationMs": 128000, "summary": "整理 3 份资料，1 项非阻塞缺项",
     "gateDecision": {"decision": "pass", "reason": "…"}, "executor": {"label": "测试中继（非模型）", "isTestRelay": true}, "activity": "", "error": null},
    {"id": "gaps_check", "name": "缺项检查", "kind": "script", "status": "succeeded", "attempt": 1},
    {"id": "outline", "name": "提纲", "kind": "agent", "status": "succeeded", "attempt": 1},
    {"id": "draft", "name": "成稿", "kind": "agent", "status": "succeeded", "attempt": 2, "reworkCount": 1, "maxReworks": 2, "summary": "依 F2 修订：首批 45 份"},
    {"id": "cite_check", "name": "引用核对", "kind": "script", "status": "succeeded", "attempt": 2},
    {"id": "review", "name": "独立校审", "kind": "agent", "status": "succeeded", "attempt": 2,
     "gateDecision": {"decision": "pass", "reason": "数量与来源一致"}},
    {"id": "signoff", "name": "签发", "kind": "approval", "status": "waiting_approval", "attempt": 1}
  ],
  "decision": {
    "id": "dec_signoff_1", "gate": "signoff", "nodeId": "signoff", "attempt": 1, "since": "2026-12-02T08:41:10Z",
    "reason": "整稿已通过独立校审", "actionRequired": "", "gaps": [],
    "allowed": ["sign", "return"],
    "returnTargets": [{"nodeId": "organize", "name": "资料整理"}, {"nodeId": "outline", "name": "提纲"}, {"nodeId": "draft", "name": "成稿"}],
    "draftRevisionId": "rev_5", "draftLabel": "rev-5", "structureVersion": 3, "stateVersion": 9, "openComments": 0,
    "nextReleaseLabel": {"major": "v1", "minor": "v0.1"},
    "reviewSummary": {"decision": "pass", "rounds": 2, "findings": {"blocker": 0, "major": 1, "minor": 1}, "open": 0},
    "merge": null, "error": null
  },
  "findings": [
    {"id": "F2", "round": 1, "attempt": 1, "severity": "major", "sectionKey": "s1", "sectionId": "sec_a", "heading": "一、监测概况",
     "quote": "共采集 90 份", "problem": "首批采集与签收是同一批，重复计数",
     "evidence": [{"source": "mat_b_1", "title": "交接记录.txt", "excerpt": "首批签收 45 份，与采集的是同一批"}],
     "suggestion": "改为 45 份并分列采集数与签收数", "status": "resolved", "resolvedIn": "rev-5", "raw": null}
  ],
  "lastDecision": {"actor": {"userId": 11, "name": "林工"}, "gate": "gaps", "action": "continue", "at": "2026-12-02T08:05:00Z"},
  "caps": {"view": true, "start": false, "pause": false, "resume": false, "cancel": false, "retry": false, "refreshContext": false,
           "decideGaps": false, "decideOutline": false, "decideHumanReview": false, "merge": false, "edit": false,
           "returnTo": true, "sign": true, "configure": false, "convert": false},
  "relay": {"enabled": true}
}
```

**整稿来源 `pipeline.draft`**（联调修正，后端已实现）：
- `contextSnapshotId` 和 `contextSnapshotSeq` 是**这份整稿自己**冻结时所用的上下文。它们取自该修订的 `provenance.contextSnapshotId`；回写时后端已校验它等于产物中的 `contextSnapshotId`。
- 只有 AI 稿才有这两个字段。人工修订、历史稿等缺少来源的修订，两个字段都**不返回**。
- 前端「基于上下文 C{n}」只读这两个字段，**绝不**用 `pipeline.contextSnapshot`（当前上下文）代替。字段缺失时不显示任何上下文。
- 两者不同时（例如 C2 已开始、新稿尚未交回），前端提示「此稿基于 C1；当前上下文为 C2，AI 交回新稿后会替换」。
- `kind` 取值：`ai_draft`、`reviewer_edit`、`submission`；未知取值不显示类型。`attempt` 缺失时只写「AI 稿」，不猜第几稿。
- 可选字段 `executorLabel` 和 `isTestRelay` 有值时才显示执行器；目前后端不返回，前端也不拿当前写作执行器代替。

**字段补充**：
- `pipeline.projectName` 用于面包屑；
- `pipeline.latestReleaseLabel` 是最近一次正式版的标签（无则为空），签发卡片据此默认选择大版本或小版本；
- `nodes[].id` 取模板固定 ID（`organize`、`gaps_check`、`outline`、`outline_gate`、`draft`、`cite_check`、`review`、`human_review`、`signoff`），前端按 ID 给出中英文名，未知 ID 才显示 `name`；
- `executors.*.isTestRelay=true` 时，前端一律显示「测试中继（非模型）/ Test relay (not a model)」，不使用 `label`。

**`findings`** 由服务端从 review 节点各次尝试的 GateResult 解析得到：

- `title` 形如 `[F2][s1] …`，解析出 `id` 和 `sectionKey`；
- `evidence` 是 JSON 字符串，解析出 `quote`、`sources`、`suggestion`。

解析失败时 `raw` 放原始的 `title` 和 `evidence`，其余字段为空；前端原样显示，不影响流程。`status` 由服务端判定：后续修订已不再包含该引文，或校审 pass 时列为已解决，即为 `resolved`。

**`decision.merge`**（仅 `needs_merge`）：`{"sections":[{"sectionId","heading","current":"…","ai":"…"}],"baseRevisionId","currentRevisionId"}`。

**`decision.gaps`**（仅 `gaps`）：`[{"item":"下游断面签收时间","why":"结论需注明签收时点","blocking":true}]`。

---

## 6. 实时流：`GET /doc-reports/:id/live`（SSE）

报告读者可调用，`Content-Type: text/event-stream`，不压缩。

- **查询参数**：`after=<reportEventId>&runId=<id>&runRevision=<n>`。也接受 `Last-Event-ID`；查询参数优先。
- **事件**：

  | event | data | 发送时机 |
  |---|---|---|
  | `snapshot` | 完整的 PipelineView | **每次连接建立后先发** |
  | `pipeline` | 完整的 PipelineView | pipeline、节点或决定有变化时 |
  | `run` | `{"runId","runRevision","nodes":[…变化的节点],"activity":"…"}` | run 增量 |
  | `report_event` | `{"id","action","actor":{…},"at","subjectId"}` | 报告事件（回写、决定、签发、break_glass_read 等） |
  | `relay` | `{"requestId","nodeId","attempt","status":"issued\|responded\|expired"}` | 只在中继启用时发送 |
  | `: heartbeat` | — | 每 15 秒 |

- **事件 id**：`<reportEventId>:<runId>:<runRevision>`。
- **服务端重连语义**：
  1. 先发 `snapshot`。
  2. 按 `reportEventId > after` 补发 `report_event`。
  3. 请求里的 `runId` 等于 pipeline 当前 run 时，按 `runRevision >` 补发 `run`；不等于时（已开新 run），不补旧 run，直接以 snapshot 为准。
- **客户端规则**（`useReportLive.js` 已实现）：
  - 游标按 `runId` 分开记；**只有同一 runId 下 revision 更小的数据才丢弃**。runId 变化时游标重置，新 run 的低 revision 不会被丢。
  - PipelineView 按 `(runId, runRevision, rowVersion)` 判断新旧；snapshot 总是覆盖。
  - 断线后按 1、2、5、10 秒退避重连。连续失败 3 次后改为每 5 秒轮询 `GET …/pipeline` 和 `GET …/events?after=`，同时每 30 秒试一次 SSE 恢复。
  - 界面状态 `live | reconnecting | polling`，在顶部提示。

---

## 7. 错误码（前端已有文案）

| code | HTTP | 含义 |
|---|---|---|
| `ai_unavailable` | 409 | 预检不通过，附 `current.blockers` |
| `ai_disabled` / `executor_unavailable` / `executor_unpinned` / `credential_missing` / `runner_offline` / `budget_exhausted` | 409 / 422 | 见 §4.1 |
| `materials_required` / `text_unsupported` / `context_too_large` | 422 | 建任务或更新上下文时 |
| `snapshot_conflict` / `run_active` | 409 | 更新上下文时 |
| `decision_conflict` | 409 | 有人已先决定 |
| `self_review_forbidden` / `self_signoff_forbidden` | 403 | 禁止自审、自签 |
| `report_run_managed` | 409 | 用通用入口（run 接口、IM、房间、Main Bot `runs_*`）操作报告 run |
| `not_awaiting_signoff` / `draft_changed` / `state_conflict` / `structure_conflict` / `open_comments_changed` | 409 | 签发前置条件 |
| `manual_review_in_progress` | 409 | 转换时 |
| `responsible_user_invalid` | 409 | 负责人已失去权限 |
| `gaps_artifacts_missing` | 422 | 缺资料「继续」前校验失败 |
| `ingest_invalid` / `needs_merge` / `dispatch_failed` / `node_timeout` | —（放在 `pipeline.blockedCode` 或节点的 `error.code`） | 状态说明 |
| `relay_request_superseded` / `relay_requires_platform_execution` | 409 | 中继 |
| `idempotency_mismatch` / `row_version_conflict` | 409 | 通用 |
| `forbidden` / `not_found` | 403 / 404 | 通用 |

---

## 8. 并发与幂等

- 前端为每个**意图**生成一次 `idempotencyKey`，意图由 `[reportId, 动作, 门禁或节点, 预期版本, 参数]` 决定（`pipeline.js#intentKey`）。网络失败后重试沿用同一个键；成功后丢弃。
- 预期版本：
  - pipeline 用 `rowVersion`；
  - run 用 `runRevision`；
  - 节点用 `attempt`；
  - 报告用 `stateVersion` 和 `structureVersion`；
  - 章节用 `baseVersion`（介入编辑沿用 `useEditor`）。
- 收到 409 时，前端用 `current` 替换视图，并提示「×× 已于 hh:mm 选择 ××」或「状态已变化，已刷新」。**不自动重放写请求。**

---

## 9. 测试中继（只在隔离环境，供 dot 扮演 AI）

**启用条件**：以构建标签 `relay_test_adapter` 构建，并同时满足：

- `AGENTFLOW_DEPLOYMENT_PROFILE=isolated-acceptance`；
- `AGENTFLOW_TEST_AI_RELAY=enabled`；
- `AGENTFLOW_TEST_AI_RELAY_TOKEN` 至少 32 字节；
- `AGENTFLOW_TEST_AI_RELAY_PROJECTS` 非空。

不满足时，路由不注册（返回 404），执行器不出现在目录中。

令牌放在请求头 `Authorization: Relay <token>`（不是用户 Cookie，也不进 `PublicOperations`）。

| 方法与路径 | 说明 |
|---|---|
| `GET /test-ai-relay/requests?status=pending&projectId=` | 返回 `[{requestId,runId,nodeId,attempt,role,deadline,createdAt}]` |
| `GET /test-ai-relay/requests/:id` | 返回完整信封：`{requestId,runId,nodeId,attempt,generation,sessionId,contextSnapshotId,contextManifestSha256,role,prompt,inputs:[{path,sha256,bytes}],contract:[{path,schema,required}],gate:{required:true,allowedDecisions:["pass","rework","fail"]},deadline,idempotencyKey}` |
| `GET /test-ai-relay/requests/:id/inputs?path=` | 只接受信封 `inputs[].path` 中逐字列出的路径 |
| `POST /test-ai-relay/requests/:id/response` | `{idempotencyKey, files:[{path,content}], gate:{decision,reason,actionRequired?,summary?,findings?}}`。`path` 必须逐字等于某个 `contract[].path`；只允许 UTF-8；单个文件不超过 1 MiB，总量不超过 4 MiB；必须符合 schema。错误：422（schema）、409 `relay_request_superseded` |
| `POST /test-ai-relay/requests/:id/fail` | `{code,message}`，用于演练提供方报错 |

- **验收中的分工**：中继请求由 dot 读取并回交。Codex 可以按阶段协调 dot，但**不得在浏览器里手填正文代替回交**。
- **前端在中继模式下的表现**：报告页和版本页显示琥珀横幅「本稿由测试中继生成，不是真实模型结果」；节点和执行器标签显示「测试中继（非模型）」；用量显示 0。前端**不调用**中继接口。

---

## 10. 接线清单（前端调用点 → 后端实现 → 当前状态）

| 前端位置 | 接口 | 后端状态 |
|---|---|---|
| `Composer.jsx` 预检 | `GET /doc-report-spaces/:pid/ai-readiness` | 已实现；预检失败显示错误和重试 |
| `Composer.jsx` 开跑 | `POST /doc-report-spaces/:pid/tasks` | 已实现 |
| `Composer.jsx` 签发人选择 | `GET /doc-report-spaces/:pid` 的 `roles[]`（`signer`） | 已实现（`signer` 角色）；没有 signer 时回退为显示 reviewer 资格者，并标注「需管理员授予签发资格」 |
| `Project.jsx` 任务列表 | `GET /reports` 的 `pipeline` 字段 | 已实现；缺失时按手工报告显示 |
| `Project.jsx` 待我决定 | `GET /decisions` | 已实现；读取失败显示错误和重试 |
| `Project.jsx` 设置 › AI 流程 | `GET` / `PUT /ai-config` | 已实现；读取失败显示错误和重试 |
| `Task.jsx` 主视图 | `GET /doc-reports/:id/pipeline` | 已实现；`{pipeline:null}` 进入手工工作台 |
| `useReportLive.js` | `GET /doc-reports/:id/live` | 已实现；失败时自动轮询 `GET /pipeline` |
| `TaskDecision.jsx` | `POST …/pipeline/decide`、`/retry`、`/pause`、`/resume`、`/cancel`、`/start` | 已实现 |
| `TaskDecision.jsx` 签发 | `POST …/actions/sign` | **待实现** |
| `TaskContext.jsx` | `POST …/pipeline/context`、`GET /context-snapshots` | **待实现** |
| `TaskDraft.jsx` 整稿 | `GET /revisions/draft?render=1` | **已有** |
| `TaskChanges.jsx` 差异 | `GET /revisions`（需 `provenance`）、`GET /diff` | diff **已有**；`provenance` **待实现**（缺失时不显示来源标签） |
| `TaskFindings.jsx` | `PipelineView.findings` | **待实现** |
| 介入编辑 | 原 `PUT /sections/:sid`（`useEditor`） | 服务端在 AI 运行时拒绝（409 `report_run_managed`） |
| 版本页、下载 | 原 `/revisions/:ref`、`/export` | **已有**；`provenance` 汇总**待实现** |
| 历史报告转换 | `POST /doc-reports/:id/pipeline` | **待实现** |
| Main Bot | `doc_report_tasks_start` 等（`PublicOperations`） | **待实现**；PipelineView 的 `origin.kind=main_bot` 时，任务页显示「由 Main Bot 会话发起」并链接 `#/collaboration` |

---

## 11. 切片与启动验收

**切片 A（必须端到端联通）**

- **流程**：
  1. 项目页新建任务，预检通过；
  2. 冻结 C1；
  3. organize → gaps_check → outline → draft → cite_check → review（含一轮 rework）；
  4. 整稿回写；
  5. 人在报告页签发 V1；
  6. 导出。
- **一并实现**：引擎守卫、执行器固定、报告派生资源的读写规则、测试中继、迁移 055/056、`/live`。
- **前端需要的接口**：§4.1、§4.3、§4.5、§4.6（start、pause、resume、cancel、retry）、§4.7（signoff 的 return、failed 和 needs_rerun 的 rerun）、§4.9、§4.12 的 `pipeline` 字段和 `provenance`、§6。

**切片 B**

§4.2、§4.4、§4.7 的其余门禁（gaps、outline、human_review、needs_merge）、§4.8、§4.10、§4.11、Main Bot 工具。前端已经实现这些界面；后端未开放时，`caps` 为 false 或接口 404，界面自动隐藏。

**启动与验收办法**

1. **前端自查**（不需要后端，只算开发自查）：
   ```bash
   npm --prefix chatbot run dev:fixtures
   ```
   打开 `http://127.0.0.1:18771/chatbot/doc-reports-fixtures.html?scenario=signoff&theme=dark`。`scenario` 可取：`signoff`（默认）、`relay`、`running`、`gaps`、`failed`、`needs_merge`、`blocked`、`released`、`project`、`composer-ready`、`manual`；另可加 `&lang=en`、`&tab=review|changes|context`。页面顶部固定显示「开发样例 · 非真实数据 · 非验收证据」。
2. **单元测试与构建**：`npm --prefix chatbot test`、`npm --prefix chatbot run build`；构建守卫断言 `web/native-chat` 中不含 fixtures 标识。
3. **后端联调后**：按计划 §15.2，在普通 HTTP、非 localhost 的近部署环境中由 dot 经中继回交。新增浏览器用例 14 号 AI 流程用例；05–13 号用例要按新界面调整：
   - 手工建报告需先点「手动创建报告」；
   - 项目标签改名：资料、知识 → 项目上下文，待我处理 → 待我决定。

---

## 12. mock 边界

- 样例数据与 `fetch`、`EventSource` 替身都在 `chatbot/src/doc-reports/dev-fixtures/`，只由 `chatbot/doc-reports-fixtures.html` 和 `chatbot/vite.fixtures.config.js` 引用。正式入口 `src/doc-reports/entry.jsx` 及其依赖图都不 import 它（`tests/doc-reports-fixture-isolation.test.js` 守护）。
- 样例页面顶部固定显示非验收横幅；全部数据都是合成的水利演练数据（澄湾河段）。
- 生产前端在没有后端时**不会**显示任何 AI 结果；只显示「尚未启用」「不可启动」的阻塞说明。

---

## 13. 前端实现现状与联调须知

- 完整验证范围以各固定候选的验收记录为准。
- **开发样例（不是验收证据）的视觉自查范围**：10 个状态 × 1280/390 × 浅/深色，加上整稿、差异、意见、上下文 4 个标签页。自动门槛：
  - 无横向滚动；
  - 390 宽度下壳层左栏 56px、主区 334px；
  - 正文字号：桌面 15px、手机 16px，行高 1.8；
  - 主操作在首屏内；
  - 手机端按钮不低于 44px；
  - 正文和状态文字对比度至少 4.5:1；
  - 英文模式下界面无中文（报告正文除外）；
  - 只用键盘即可完成签发。

  一项已知偏差：Harness 实心主按钮在浅色主题下白字与 `#7b61ff` 的对比度为 4.2:1。这是全产品共用的取值，本次未改。
- **e2e 用例需要 Codex 调整的地方**：
  - 项目页手工建报告前，先点「手动创建报告」（该按钮会替换掉 AI 任务输入框）；
  - 项目标签改为：报告任务 / 待我决定 / 项目上下文 / 经验 / 设置。
  - 报告的 `GET /pipeline` 返回 `{pipeline:null}` 时，仍是原工作台。

**签发确认的退化规则（前端已实现，见 `pipeline.js#signoffText`）：**
- 缺少 `nextReleaseLabel[bump]` 时，显示「签发正式版 / 签发小版本」，说明「版本号由服务器分配」；
- 缺少 `draftLabel` 时称「当前整稿」，摘要显示「—」；
- 缺少 `draftRevisionId` 时，签发按钮置灰并说明原因；
- 任何文案都不会出现 `undefined`。

**修订时间线：** 没有可寻址标签（`rev-N` / `vN`）的行不进入对比选择；没有时间的行排在最后。

## 14. 给 Codex 的非阻塞备注（来自 Antigravity 复核）

- **`Engine.Reject` 的两种用途要分开**：节点失败时的自动返工（`node_outcome.go:113` 调用 `e.Reject`）与外部人工退回共用同一个入口。按计划 §6.1 在引擎入口加报告守卫时，应把自动返工改走**内部 helper**（例如 `rejectInternal`，不经过授权检查，只供引擎调用），外部的 `Reject` 再要求报告授权。否则：要么守卫会误拦 review→draft 的自动返工，要么为放行自动返工而放松外部入口。
- 守卫检查要放在多实例转发之前；转发后的实例再检查一次。
- `report_run_managed` 的拒绝测试要覆盖 §7 列出的全部入口。

### 已冻结版本的收尾重试

签发后，前一轮原生运行成功且对应工作项已经交付，服务端才开放 `caps.refreshContext`。已有 C2 快照的派发失败仍使用原来的 `pipeline/start`，携带当前 `expectedRowVersion`。

`signed_pending_run` 时，`pipeline.signoffRecovery` 提供 `releaseId`、数值 `decisionEventId` 和 UTC 时间 `retryAt`。客户端到点重新读取能力。有权签发者在 `caps.retrySignoff` 为真时可调用 `POST /api/doc-reports/:id/pipeline/retry-signoff`，请求为 `{"releaseId":"…","decisionEventId":123}`，成功返回裸 PipelineView。同一签发决定的重试幂等。决定或版本已改变返回 409；只读成员无权触发。签发归属始终取原冻结版本。
