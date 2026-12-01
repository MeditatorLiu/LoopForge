# M2 本地候选复验

2026-12-01，`ai-doc-platform`。固定代码与测试候选 `1504f4423a4603edabb3bbde63433390bf1e8f41`。核心实现 `0e0705b` 直接继承 M1 的交审快照 `277bb5e`，`1ccdc5d` 补上正式版页面的对比、衍生入口及三栏工作区，`1504f44` 补充全部注册路由的外部隔离和真实会话撤回、归档测试。M2 已完成下列工程验证，等待 Claude 和 Antigravity 独立复核。M1 的双审结论由协调方另行登记。

## 从工作台核对

1. 用项目创建者账号打开左栏「业务报告」，创建项目、开启报告空间、分配编写和校审角色。在报告上指定两名编写人和两名校审人，可兼任。用另一个编写账号打开同一报告。
2. 合并同章节的并行修改并送审。校审人从「待我处理」打开，认领后直接改正文。选择「交接校审」，第二位校审人认领后应能看到改动。完成校审，过程版本保留送审前的 `rev-1` 和修订后的 `rev-2`。
3. 编写人展开「正式定稿」，核对来源、未解决评论及版本号，勾选确认后发布 `v1`。打开「查看正式版 v1」并下载文件。「版本与对比」可并排对照送审稿与正式版。正式版页面也可选择「以此版本衍生新报告」，指定标题及分工后创建。
4. 开启下一版草稿，再送审。校审人写本轮评论或退回意见后退回。编写人点「继续编写」即可修改、再送审，完成校审后选择小版本 `v1.1`。也可在退回页核对意见，明确勾选无需再次校审后定稿。管理员启用「退回后必须再次校审」时，退回页只提供继续编写。正式版本保留其章节、署名、标题与发布时间。
5. 在项目页新建另一份报告，选择 `v1.1` 作为来源。修改新报告后回读原 `v1` 和 `v1.1`。在项目页和报告页都能上传过程资料，项目成员可读取原件或提取文本。Markdown 和打印版 HTML 可从版本页下载，过程稿带 DRAFT 标志。

## 隔离测试结果

| 检查 | 本机结果 | 覆盖内容 |
|---|---|---|
| `TestDocReportLifecycle` | 通过 | 两编写、两人交接校审，`rev-1…rev-5`、`v1 → v1.1 → v2`，修订再送审、带确认直接定稿、严格复审开关、同项目衍生与跨项目 404 |
| `TestDocReportImmutability` 和完整性校验 | 通过 | Go AST 检查 repo 的 GORM 模型写路径。合成库中模拟内容损坏后读取正式版返回 `500 integrity_error` |
| MySQL 8，手工 SQL 与增量迁移 | 通过 | 在空库按序执行 050 和 051，增量迁移前后对比 13 张报告表的 DDL。章节写与送审、校审认领、接近项目配额的两个上传并发运行 |
| 资料与导出 | 通过 | TXT、Markdown、DOCX 文本提取，PDF 保留原件，UTF-8 边界截断，超限、软删除与清除后配额，下载响应头、编号脚注及草稿标识 |
| 平台二进制、MySQL 8、真实 HTTP | 通过 | 创建四个独立会话。项目外账号读资料和导出均为 404，分配的校审人使用个人 Bearer token 认领返回 403；有效交互会话完成全流程 |
| 注册路由逐项隔离 | 通过 | 从真实 Gin 注册表枚举，使用有效的合成项目、章节、正式流程中的送审稿、材料和评论 ID，请求账号均为已登录的项目外用户，所有报告路由返回 404 |
| 真实 Chrome | 通过 | SQLite 路由夹具及另一次实际平台二进制 + MySQL 各运行同一 Playwright 场景。三浏览器上下文从主导航创建项目、冲突合并、校审改稿退回、勾选确认、下载正式 HTML、并排对照、从历史正式版衍生新报告、开启下一版、上传及共享资料 |
| `go vet ./...` 与报告定向 `go test -race` | 通过 | 固定实现提交。MySQL 并发单独在真实数据库上运行 |
| `npm --prefix webtest test` | 通过 | 508/508 |
| 六包 Go 回归 | failed | docreport、domain、repo、web、docs/api 通过。HTTP 包的浏览器推流测试超时，见下文 |
| 原样运行 `e2e/local.sh api/76-doc-reports.test.mjs` | not-run | 实际执行并通过的是下方仅绑定回环地址的副本 |
| 全平台 `e2e/local.sh all` | not-run | 此次只运行报告这一条业务线 |

在核心快照 `0e0705b` 上完整运行六包时，`TestBrowserStreamPushesFramesAndRunsCommands` 在 `internal/httpapi/browser_stream_test.go:102` 等待 WebSocket 返回状态时发生 `i/o timeout`。在单独临时目录运行 `go test -count=1 -skip '^TestBrowserStreamPushesFramesAndRunsCommands$' ./internal/httpapi` 通过（223.443 秒）。[M1 的同环境基线对照](m1-acceptance.md#全包门禁与基线对照)记录了未经修改的上游 `83e6af8` 在同一行的同类超时。之后的前端与测试补充提交已分别复验嵌入资源、Chrome、实际二进制 API 和报告权限矩阵。

## 复验命令

工程要求 Go 1.26.11。前端依赖与嵌入资源准备方式见 [M1 复验记录](m1-acceptance.md)。从仓库根目录运行下列命令。浏览器测试启动回环端口、创建合成账号及独立 SQLite 数据库，可选的截图目录需事先存在。

```sh
go vet ./...
go test -count=1 ./internal/docreport ./internal/domain ./internal/repo ./internal/httpapi ./web ./docs/api
go test -race -count=1 ./internal/docreport ./internal/repo -run 'DocReport|RestrictedMarkdown|ExtractReport'
npm --prefix webtest test
DOC_REPORT_BROWSER_TEST=1 E2E_CHROMIUM="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  go test -count=1 -v ./internal/httpapi -run '^TestDocReport'
```

MySQL 迁移与并发可按 [M1 的一次性 MySQL 8 命令](m1-acceptance.md#一次性-mysql-8)创建空数据库。M2 的同名 Go 用例会依次执行 050、051 并覆盖新增竞争条件，DSN 必须指向空的合成测试库。

实际二进制 API 场景使用仓库的 `e2e/local.sh`。本机通过临时副本把监听限定为回环地址。如下在仓库根目录可重建这份副本，端口需空闲。脚本自带的临时仓库和个人 token 只用于测试数据。

```sh
report_runner=$(mktemp /tmp/loopforge-report.XXXXXX)
python3 - "$report_runner" <<'PY'
from pathlib import Path
import shlex, sys
s = Path("e2e/local.sh").read_text()
s = s.replace('cd "$(dirname "$0")"', "cd " + shlex.quote(str(Path("e2e").resolve())))
Path(sys.argv[1]).write_text(s.replace('"0.0.0.0:$PORT"', '"127.0.0.1:$PORT"'))
PY
env -u AGENTFLOW_E2E_CLI_KEY -u AGENTFLOW_E2E_CODEBUDDY_API_KEY \
  AGENTFLOW_E2E_KEEP=0 AGENTFLOW_E2E_LOCAL_PORT=18487 AGENTFLOW_E2E_LOCAL_MYSQL_PORT=33488 \
  AGENTFLOW_E2E_LOCAL_MYSQL_CONTAINER="loopforge-report-test-$$" \
  bash "$report_runner" api/76-doc-reports.test.mjs
```

实际二进制的 Chrome 复验复用了相同启动过程，在测试分发处运行 `node node_modules/@playwright/test/cli.js test --config=<临时配置> 05-doc-reports.spec.mjs`。配置指定本仓库的 `e2e/ui`、系统 Chrome、单个 worker 和临时截图目录。该场景通过真实密码会话自行建立身份。

## 双审关注点

- 两项可逆设置保持方案默认值。提交者默认不能自审，退回后允许编写人明确确认定稿。每个正式版本记录发布人、是否从退回态发布及当时未解决评论数。本轮校审直接改稿由冻结修订承载。
- 同一报告从正式版开启新草稿时，沿用章节 ID 的章节递增版本，避免旧编辑请求覆盖新草稿。新建报告的章节从版本 1 开始。过程资料配额包含软删除但尚未清除的字节。
- 项目锁覆盖同项目写入、成员复查和资料配额。并发正确性已验证，大项目吞吐、不同系统的打印分页及用户实际打印设备尚未测量。HTML 下载与内容已验证。全平台 `e2e/local.sh all`、知识库及 AI 写作（M3）、发版后 RSI（M4）不在这次结果中。

## 未解决评论与定稿确认的双会话复验

2026-12-01 在应用基线 `8c8f687` 用真实 Chrome、内存 SQLite 和两个合成会话复现。编写人打开退回稿的定稿确认，将唯一评论标为已解决。讨论区已显示「重新打开」，定稿摘要仍是 1 条，确认框仍勾选。点击定稿发送旧的 `expectedOpenComments=1`，服务端返回 409。

| 场景 | 本地修订结果 |
|---|---|
| 退回稿，同页处理评论 | 从完整评论清单计算未解决数。解决、重新打开、回复再逐条解决，定稿摘要依次为 0、1、2、1、0。原勾选被清除。编写人重新核对并确认，以原送审修订 ID 和计数 0 得到 200，直接进入 v1，全程无须手动刷新。 |
| 已校审稿，另一个会话增评 | 编写人确认时看到 0 条，校审人随后添加 1 条。编写人的第一次定稿提交 0，服务端返回 409 `comment_count_changed`，正式版数量为 0。旧勾选被清除。重新展开评论或刷新页面即可看到新评论和计数 1。未重新勾选时没有发版请求；明确确认后提交 1，得到 200，只生成一个 v1。 |

报告服务的计数、修订、状态与幂等检查沿用原规则。业务人员的最后确认对应页面上显示的评论数。独立复核另行记录。

```sh
DOC_REPORT_BROWSER_TEST=1 \
  E2E_CHROMIUM='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' \
  go test -count=1 -v ./internal/httpapi -run '^TestDocReportLocalReleaseCommentsBrowser$'
```

本次定稿修复单独登记了 Gemini 的 Markdown 排版反馈。后续使用固定正文和实际下载进行的核实见下一节。

## Markdown 链接与行内格式对照

2026-12-01 在应用提交 `d428d81` 复核上一节的 Markdown 待验项。合成水利报告由编写人送审、校审人认领确认后发布 v1；补测稿经退回、修改、再次校审后发布 v1.1。两次使用同一格式样段和一张三行数据表，手动降级样例选用相对路径。HTTPS 地址只作离线比对。

~~~md
**首批复核**，*签收数量*，批次 `演练采一`。见[采样说明](https://example.invalid/records?batch=first&section=mid)。相对路径示例：[本地附件](notes.txt)。
~~~

| 实际检查 | 结果 |
|---|---|
| Chrome 下载 v1.md、v1.1.md | 文件中有星号、反引号、管道表格与 Markdown 链接。用 Pandoc 3.13 的 GFM 加脚注模式离线重读，均解析出粗体、斜体、代码、1 张表及 1 个活动链接；目标中的两个查询参数与原文相同。相对路径保留为文字。 |
| 冻结引用与版本 | v1 的两份来源在正文中共引用 4 次；v1.1 增加补测单，共引用 5 次。未知来源有文字标识。下载后两版的完整快照响应与导出前逐字段相同，包含正文和内容哈希。 |
| 正式版页面与下载的 HTML | v1 页面和 HTML 均有对应的强调、代码与 HTTPS 锚点。v1.1 HTML 保留首批 45 份、新累计 47 份及补测出处。 |
| 实际下载的 v1.docx | 正文 XML 中有粗体、斜体、代码字符样式和原生表格；已核对引用编号。链接展示为“采样说明（地址）”，包内外部关系为 0，符合现有可编辑 Word 导出约定。未打开桌面 Word。 |

此样例没有复现“Markdown 下载把安全链接与行内格式变成纯文本”。`internal/docreport/export.go` 的 `exportMarkdown` 已保留这些受支持的标记；`internal/docreport/word.go` 的 `WordHTML` 则明确要求链接以文字交付。历史提交 `380b2d0` 的导出源码也保留基础标记；本轮的实际下载结论限于 `d428d81`。本次仅补测试与验收记录。

### 复跑

在仓库根目录使用已配置的 Go、e2e 依赖、本机 Chrome、Pandoc 和 unzip。回放使用临时 SQLite、本地模型替身和合成文本。

```sh
out=$(mktemp -d)
DOC_REPORT_BROWSER_TEST=1 DOC_REPORT_TEST_WORD=1 DOC_REPORT_BROWSER_OUTPUT="$out" \
  E2E_CHROMIUM='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' \
  go test -count=1 -v ./internal/httpapi -run '^TestDocReportLocalWordBrowser$'
```

在输出目录找到下载文件，用 `pandoc --sandbox --from=gfm+footnotes --to=native < v1.md` 离线查看 `Strong`、`Emph`、`Code`、`Link`、`Table` 和 `Note` 节点。对 `v1.1.md` 重复检查。候选审批与并发定稿的独立回归入口分别为 `TestDocReportLocalAIBrowser`、`TestDocReportLocalReleaseCommentsBrowser`。

## 校审人对照首批签收与补测累计

2026-12-01 在 `3e553ae` 用本机 Chrome 打开合成水利报告的「正式版 v1.1 → 版本与对比」，选择起点 v1、终点 v1.1。在「交叉复核」章，`/diff` 已区分上下文、删除和新增，页面却将每侧合成一段纯文本。390 px 窗口下，正式版页的长来源标识还使页面宽度达到 439 px。

复验沿用上节的 Chrome 命令，加设 `DOC_REPORT_BROWSER_MYSQL_DSN=''` 以使用临时 SQLite。用例复用水利试用的采样记录、交接记录和补测交接单。数字与口径由样稿写明，界面只标示文本变化。

| 浏览器操作 | 本地结果 |
|---|---|
| 在「交叉复核」对读两版 | 「首批签收 45 份。」在两侧均保留为普通上下文。v1 的「本版仅列首批交接。」单列为「删除」，v1.1 的「补测后累计签收 47 份。」单列为「新增」。 |
| 切换至仅移动章节的送审稿，再比较 v1 与自身 | 前者显示「交叉复核 · 第 2 节 → 第 1 节」，没有正文差异块。后者显示「两个版本的章节内容一致。」 |
| 在 1280 px 和 390 px 宽度阅读同一对比 | 两种宽度下页面滚动宽度均等于窗口宽度。窄屏按版本上下排列，两个文字标记可见。 |
| 下载并重读正式版 | Chrome 下载 v1 的 Markdown、HTML、DOCX 和 v1.1 的 Markdown、HTML。完成比较及下载后逐字段重读 v1、v1.1，均与对应的冻结快照相同，含正文和哈希。 |

[浏览器用例](../../e2e/ui/07-report-word.spec.mjs)会在本次输出目录生成 `release-diff-1280.png` 与 `release-diff-390.png`，供核对版本名、行标记和换行。Claude 与 Gemini 均已在独立 Chrome 验收中通过快照 `dbe80d1`。Claude 在 390 px 窗口实测旧页面滚动宽度为 435 px，该快照为 390 px。

### Chrome 无障碍树中的对比行

在两版的相同位置写入「新增断面编号沿用首批。」后，`dbe80d1` 的无障碍快照把这句和上一行签收数合在一起。后续本地候选把每个版本的对比内容呈现为一个列表，每行一个列表项。有正文差异时，结果前提示「仅显示有变化的行及附近内容，完整正文请打开版本。」

沿用上节命令，Chrome 在 390 px 下通过 DevTools 的 `Accessibility.getFullAXTree` 取回以下列表项。输出目录的 `release-diff-ax.json` 保存按版本提取的逐行文字。

| 交叉复核 | v1 对比行 | v1.1 对比行 |
|---|---|---|
| 首批签收 | 首批签收 45 份。 | 首批签收 45 份。 |
| 编号说明 | 新增断面编号沿用首批。 | 新增断面编号沿用首批。 |
| 本版范围 | 删除行：本版仅列首批交接。 | 新增行：补测后累计签收 47 份。 |

同次本地回放还验证了两版下载。固定候选 `9b95c1f` 已获两方独立通过，零阻断。

- Claude Opus 5.5 High 在原验收会话用 Chrome 核对无障碍树、逐行复制、布局和冻结快照，结论为通过。
- Gemini 4 Carbon High 在 2026-12-01 北京时间 08:26 续验时，复核自己上一轮保存的真实 Chrome 07 号产物。该次 `TestDocReportLocalWordBrowser` 通过，用时 2.36 秒。普通正文中的「新增」与实际增删行可以分别辨认。390 px、1280 px 均无整页横滚，仅移位与空差异显示正确，冻结快照一致。

此项验证覆盖 Chrome 无障碍树，系统读屏软件的语音和导航体验仍待实机验证。

### 正式版对比中的引用出处

2026-12-01 在 `29de41b` 的隔离副本沿用 07 号 Chrome 水利用例，临时增加以下对照。每次都经送审、认领、完成校审并发布小版本。正式版读取端点 `/revisions/{版本}?render=1` 含该版按章节冻结的来源和排版预览。对比端点 `/diff` 按章节标题与正文生成增删行，引用身份还包括来源类别、绑定、原件和标记。

| 如何复走 | 实测结果 |
|---|---|
| v1.2：把「监测结论」中已确认的补测引用复制到「交叉复核」正文。v1.3：在「交叉复核」选择同一补测单生成建议，人工确认完全相同的正文后发版。 | v1.2 的同一标记在原章有出处，在复制章显示「未核实来源」。v1.3 的复制章已有补测单出处。两版章节逐字段相同，冻结哈希不同。`/diff` 的 `files` 和 `moved` 均为 `null`，Chrome 显示「两个版本的章节内容一致。」 |
| v1.4：上传另一份同名「补测交接单.txt」合成复核副本，在复制章只换该处引用。 | v1.3→v1.4 的删除行与新增行各有自己的材料标记，指向不同原件。试算只替换为冻结标题，两行会同为「交叉复核另见 补测交接单.txt。」 |

本次保留对比原文。只给已有差异行换上文件名，既没有位置显示第一种确认状态变化，又会遮住第二种原件替换。现阶段校审人可从「版本与对比」分别打开两份正式版，在对应章节核对「未核实来源」提示或沿正文编号查看冻结出处。同名时再核对参考来源中的标记。草稿与过程版仍按各自页面显示。

临时扩展的 07 号回放 1 项通过（2.8 秒）。比较前后重读 v1.2、v1.3，两份快照各自一致；v1.2 的 Markdown 和 HTML 导出分别逐字节相同。本轮字节核对限于这两种格式。
