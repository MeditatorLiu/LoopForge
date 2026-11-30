# 协作报告

从工作台侧栏的「报告空间」进入项目。用户登录后可读取所属项目的资料和版本。接口返回的 `allowedActions` 决定当前页面可以提供哪些操作。项目创建者开启空间、授予角色，再为报告指派编写人和校审人。两种角色可以兼任。权限细节见[报告资料的可见范围](../ai-doc-platform/access.md)。

以下路径以 `/api` 开头。示例中的 ID 由创建接口返回。常规查询和更新成功返回 200，创建草稿返回 201，提交 AI 任务返回 202。写请求使用 JSON，附件上传使用 multipart。交互操作使用浏览器登录会话，写请求携带同源 Origin。

| 入口 | 请求与结果示例 |
|---|---|
| `GET /doc-report-spaces/:projectId`、`PUT /doc-report-spaces/:projectId` | 读取空间后提交 `{"rowVersion":1,"enabled":true,"settings":{"allowSharedKnowledge":true,"aiEnabled":true}}`。传入 settings 时应保留其他设置。返回空间、分工、成员及新版本号。 |
| `PUT /doc-report-spaces/:projectId/roles/:userId` | `{"roles":["writer","reviewer"]}`。空数组撤销分工。 |
| `GET /doc-report-spaces/:projectId/reports`、`/queue` | 报告列表可按 `state`、`q` 查询。待办包含本人分工及待处理的建议。 |
| `POST /doc-report-spaces/:projectId/reports` | `{"title":"项目报告","template":"blank","writers":[11],"reviewers":[12]}`。从同项目正式版衍生报告时传 `seedReleaseId`。 |
| `GET /doc-reports/:id`、`PATCH /doc-reports/:id` | 读取报告和章节。更新标题或人员如 `{"expectedStateVersion":1,"title":"月报"}`。 |
| `POST /doc-reports/:id/sections`、`PUT` 或 `DELETE /doc-reports/:id/sections/:sid`、`PUT /doc-reports/:id/structure` | 新增与重排使用 `baseStructureVersion`，编辑使用 `{"baseVersion":1,"heading":"摘要","body":"章节正文"}`。删除时两个版本号放在查询参数中。章节冲突返回 409 和服务端章节。 |
| `POST /doc-reports/:id/actions/:action` | 每次新操作提供唯一 `idempotencyKey` 和当前 `expectedStateVersion`。支持 submit、withdraw、claim、unclaim、complete_review、return、revise、release、start_draft、archive、unarchive。退回提供 summary 或本轮评论。正式定稿携带 `expectedRevisionId`、`expectedOpenComments`、`bump`；退回直接定稿或有未解决评论时，还需明确 `acknowledgeOpenComments:true`。 |
| `GET /doc-reports/:id/revisions`、`/revisions/:ref`、`/revisions/:ref/export`、`/diff`、`/events` | 用 `rev-1`、`v1` 或 ID 读版本。导出使用 `format=md` 或 `html`，对比使用 `from=rev-1&to=v1`。读取版本时 `render=1` 返回按章节排列的 HTML。 |
| `GET /doc-reports/:id/sections/:sid/preview`、`POST /doc-reports/preview` | GET 读取已保存的排版。临时预览使用 `{"projectId":"p","reportId":"r","markdown":"**重点**"}`。均返回 html、lint。 |
| `GET` 或 `POST /doc-reports/:id/comments`、`POST /doc-report-comments/:cid/status` | 创建评论传 body，可传 sectionId、revisionRef、quote、parentId。处理评论使用 `{"rowVersion":1,"status":"resolved"}`。 |
| `GET` 或 `POST /doc-report-spaces/:projectId/materials`、`GET /doc-report-materials/:mid/content`、`DELETE /doc-report-materials/:mid` | 列表可按 reportId 筛选。上传表单键为 file，可附 reportId。下载返回附件。删除保留审计记录，管理员可以使用 purge=1 清除原文件和提取文本。 |

## AI 建议与知识绑定

1. 编写人把草稿保存到服务端，再向 `POST /doc-reports/:id/ai/write` 提交 `{"sectionId":"sec_…","mode":"expand","instruction":"完善说明","materialIds":[],"useKnowledge":true}`。认领中的校审人也可对当前工作稿提出修改。校审建议使用 `POST /doc-reports/:id/ai/review`，例如 `{"revisionRef":"rev-1","focus":"检查来源"}`。可选 model 和 runnerId 分别指定模型与属于本人的执行机器。
2. 从 202 响应的 `suggestion.id` 轮询 `GET /doc-report-suggestions/:sid`。状态依次为 queued、running、pending，失败时为 failed。报告成员可以使用 `GET /doc-reports/:id/ai/suggestions?status=pending`。选用个人知识绑定时，生成的建议及随附来源对本项目成员可见。
3. 请求人使用登录会话向 `POST /doc-report-suggestions/:sid/decide` 提交人工决定。写作示例为 `{"decision":"accept","baseVersion":3,"placement":"replace_section","finalText":"人工核对后的文字"}`。校审示例为 `{"decision":"accept","commentIndexes":[0],"commentEdits":{"0":"请补充来源"}}`。放弃使用 `{"decision":"dismiss","reason":"沿用人工稿"}`。采纳前章节已变化会返回 409，建议仍可阅读。建议操作保留报告流程状态。
4. 通过 `GET /doc-report-spaces/:projectId/knowledge` 查看可见的绑定。连接器所有者向同一路径 POST `{"connectorId":"conn_…","mode":"allowlist","sources":["manual"],"sharing":"project"}`；可传 reportId 限于单份报告。个人绑定使用 personal，仅所有者可用于检索。项目共享需要空间开启 allowSharedKnowledge 并限定来源，初始状态为 pending_approval。
5. 管理员核对来源后向 `POST /doc-report-knowledge/:bid/approve` 提交 `{"rowVersion":1}`。范围变化将使旧确认失效。所有者可 `DELETE /doc-report-knowledge/:bid` 撤销绑定，管理员可撤销项目共享绑定。只有被采纳且保留在正文中的引用会写入使用统计。

生成量按每人最多 2 个、每进程最多 6 个并行任务控制。`aiDailyTokenLimit` 按 UTC 自零时起的已记账用量计算。达到限制返回 429。未配置允许的凭据返回 422；外部项目身份读取返回 404；角色不足返回 403。
