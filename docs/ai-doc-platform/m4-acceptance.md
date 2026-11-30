# M4 本地复验记录

2026-12-01，`ai-doc-platform`。功能候选为 `85b96ae78265d03443a16f97324b1c162c842df9`。候选后单独提交的显示与交互改进为 `51e4aa5274bbb66f02d0d084777c3169b80301af`。两者均可按提交独立复核。M3 的 Claude 独立验收已通过，Gemini 结论待回写。这里记录 M4 的工程验证，独立验收结论由协调者汇总。

## 在浏览器中复验

1. 编写人保存草稿并送审，校审人认领、修订正文、完成校审。编写人核对待定稿的版本与未解决评论，确认定稿，打开「查看正式版 v1」。
2. 管理员使用自己的浏览器会话打开同一版本，展开「正式版复盘」，为 v1 生成候选。查看本轮修订、评论、建议的采纳或放弃及模型任务状态。项目外账号读取项目经验返回 404。
3. 在「经验与技能」打开候选，核对依据，修改方法正文，再选择「整个项目」及适用场景，确认批准。没有选择继承范围时界面会提示选择。
4. 在该项目的另一份报告生成建议。合成提供方会复述测试方法，便于核对是否继承。管理员停用后再生成，建议不再含有这条方法。重新读取 v1，其标题、署名、发布时间、正文、引用与哈希均与触发复盘前一致。
5. 使用后续提交验证三个细节。正式版标题下的编写人、校审人及发布时间逐项对应版本接口，开启下一版后可回到 v1 核对。校审建议卡链接到所依据的送审稿，逐条勾选后方可创建评论。另一会话冻结草稿时，恢复区保留只读、可选中的本地标题与正文，即使剪贴板不可写也能手动复制，并能放弃后离开。

## 功能与测试结果

| 检查 | 结果 | 证据 |
|---|---|---|
| M4.1 触发与额度 | passed | 交互管理员、正式版引用、活动任务、会话角色、失败用量和超时均有合成断言。三轮累计 60 个 token，加上 9 个回放 token，超过月限额 65，得到 `rsi_budget_exceeded`。 |
| M4.2 证据与内容检查 | passed | 对首次发布重复复盘的冻结周期数据一致；后续版本的校审意见不进入旧周期。真实浏览器流程验证修订差异、评论、放弃原因和编辑比例。201 个 Unicode 字符连续复用资料及超长候选被拒。 |
| M4.3 批准、停用与继承 | passed | 指定报告与整个项目分别验证。私有技能未增加全局目录行。公开技能须由兼具平台权限的项目管理员明确确认可公开，`SKILL.md` 与批准正文一致。修订批准后旧版本退役。另一项目只能看到显式共享条目的公开字段。 |
| M4.4 报告入口 | passed | `TestDocReportRoutesHaveACLCases` 遍历 50 个注册路由，使用合成资源断言外部身份和无应急授权的平台管理员得到 404。API 76 加两条 Chrome 流程的访问日志中，50/50 个路由各有至少一次 2xx。单独运行实际二进制 API 76 成功覆盖 38/50，其余的成功路径由受控服务上的浏览器补足。 |
| `go vet ./...` | passed | 功能候选检查通过。 |
| 六包 `go test -count=1` | failed | 开发期的未过滤运行中，唯一失败为 `TestBrowserStreamPushesFramesAndRunsCommands` 在 `browser_stream_test.go:102` 的本机 WebSocket 读超时。M1 已在上游基线同一位置复现。[基线记录](m1-acceptance.md#全包门禁与基线对照) |
| 六包仅排除上述用例 | passed | 最终功能与界面提交的六包均通过，HTTP 包 231.337 秒。报告专用四包另以 `-race` 全部通过，包含不可变表静态检查和普通正负权限断言。 |
| `npm --prefix webtest test` | passed | 511/511。 |
| SQL 与数据库 | passed | 在全新 MySQL 8 库应用报告 SQL 050–054，校验与 Go 增量建表的一致性及并发场景。 |
| `e2e/local.sh api/76-doc-reports.test.mjs` | passed | 重新构建平台二进制，在独立 MySQL 容器通过。临时脚本固定本地入口及回环监听，并在退出前留存 HTTP 访问行。 |
| 真实 Chrome | passed | 05 使用独立 SQLite，覆盖创建项目、分工、冲突、退回、定稿和导出。06 使用独立空 MySQL，覆盖合成知识来源、AI 写作及校审、RSI、项目内复用、停用与隔离。 |
| `e2e/local.sh all` 及默认覆盖率脚本 | not-run | 全量入口还运行上游工作区不安全路径用例、全平台认证及内部路由扫描。按本次约定只对报告域执行正常正负断言；全平台门禁待单独验证。 |
| `e2e/coverage/report.sh --no-run` | failed | 用上述场景的真实访问日志计算，平台路由 74/522（14.2%），未达到 85%。平台 web/index.html 脚本行覆盖率 85.9%，来自 webtest。报告独立页面由 05、06 直接操作，不在这个首页脚本分母内。 |

## 可复现命令

仓库根目录运行，工具为 Go 1.26.11、Node 24.15.0、本机 Chrome、mysql:8.0。独立数据库和浏览器启动完整命令见 [M3 复验记录](m3-acceptance.md#复验命令)。每轮使用新的 `docreport_fixture_*` 空库；本次迁移测试和 AI 浏览器分别使用不同数据库。运行报告专用测试时不配置供应商密钥。

```sh
go vet ./...
go test -race -count=1 ./internal/docreport ./internal/repo ./internal/httpapi ./web -run '^TestDocReport'
go test -count=1 -skip '^TestBrowserStreamPushesFramesAndRunsCommands$' \
  ./internal/docreport ./internal/domain ./internal/repo ./internal/httpapi ./web ./docs/api
npm --prefix webtest test
npm --prefix webtest run coverage
```

本机已准备 Go 环境文件 `/tmp/docreport-env`。以下命令接续 M3 文档中的临时容器准备，`DOC_REPORT_TEST_MYSQL_DSN` 指向迁移空库，`DOC_REPORT_BROWSER_MYSQL_DSN` 指向另一个空库。用于生成建议和知识检索的模拟实现仅装配在测试服务器。

```sh
export DOC_REPORT_TEST_MYSQL_DSN="${DOC_REPORT_TEST_MYSQL_DSN:?请先指定迁移测试空库}"
export DOC_REPORT_BROWSER_MYSQL_DSN="${DOC_REPORT_BROWSER_MYSQL_DSN:?请先指定浏览器测试空库}"
go test -v -count=1 ./internal/repo -run '^TestDocReportMySQL$'
out=$(mktemp -d)
DOC_REPORT_BROWSER_TEST=1 DOC_REPORT_BROWSER_OUTPUT="$out" \
  E2E_CHROMIUM='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' \
  go test -v -count=1 ./internal/httpapi -run '^TestDocReportLocal(AI)?Browser$' >"$out/gui.log" 2>&1
AGENTFLOW_ROUTES_OUT="$out/routes.json" go test ./internal/httpapi -run '^TestRouteInventoryExport$' -count=1
node -e 'const fs=require("node:fs"); console.log(JSON.stringify(JSON.parse(fs.readFileSync(process.argv[1])).filter(r=>r.path.startsWith("/api/doc-report"))))' \
  "$out/routes.json" >"$out/report-routes.json"
node e2e/coverage/route-coverage.mjs --routes "$out/report-routes.json" --log "$out/gui.log" --min 85
```

测试使用的合成账号、数据与截图只存在本机。API 和 Go 测试均可重新生成。临时文件可能被系统清理。

| 留存记录 | 本机位置 |
|---|---|
| 功能候选、后续界面、迁移、实际二进制 | `/tmp/docreport-m4-{rc-ui,display,ddl-final,live-final}.log` |
| 报告 race、六包原始结果、排除后复跑 | `/tmp/docreport-m4-rc-race.log`、`/tmp/docreport-m4-six.jsonl`、`/tmp/docreport-m4-final-six.log` |
| web 和路由覆盖率 | `/tmp/docreport-m4-final-c8.log`、`/tmp/docreport-m4-domain-coverage.json`、`/tmp/docreport-m4-covgate.log` |
| M4 候选审批后截图 | `/tmp/docreport-evidence/report-browser-111135095/06-report-ai-writer-edits--15b33-oses-which-comments-to-post/released-learning.png` |
| 正式版署名、发布时间截图 | `/tmp/docreport-evidence/report-browser-2313556544/05-doc-reports-report-team-126b4--release-from-the-workspace/released-v1.png` |

## 复核边界

- 报告读者范围沿用上游项目名册。项目管理员控制报告分工、发布复盘和继承审批。公开共享是额外的人工决策，停用对后续建议生效。[管理操作说明](operator-notes.md)
- 浏览器使用回环地址，核对了冻结后的只读字段和选择范围。远程普通 HTTP 的系统剪贴板授权未单独实测。
- 按已记账 token 判定额度，在途调用产生的费用可能稍后入账。合成提供方可验证上下文、版本、人的决定和隔离，真实供应商的输出质量、可用性、生产知识库、费用和部署尚未验证。

## 已展开的经验列表接收复盘候选

在 `2228b30` 上，用真实 Chrome 打开合成报告的正式版 v1，先展开「经验与技能」，看到「暂无经验或技能」后，再展开「正式版复盘」并生成一次。页面显示「候选生成完成」，接口也已返回一条属于本轮的待审批候选，但已展开列表在 5 秒内仍未出现「审批候选」。

本地回归沿用 `e2e/ui/06-report-ai.spec.mjs`、临时 SQLite 和合成模型、知识服务。仓库根目录使用已配置的 Go、Node、Playwright 和本机 Chrome 执行：

```sh
DOC_REPORT_BROWSER_TEST=1 DOC_REPORT_BROWSER_MYSQL_DSN='' \
  E2E_CHROMIUM='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' \
  go test -count=2 -v ./internal/httpapi -run '^TestDocReportLocalAIBrowser$'
go test -race -count=1 ./internal/repo -run '^TestDocReportReleaseLearnings$'
```

- 按原顺序操作，已展开列表直接出现一条待审批候选。核对本轮 ID 和状态后，管理员手动选择继承范围、修改正文并批准。
- 为验证编辑中的表单，管理员明确触发第二轮。浏览器暂缓交付一次真实状态响应，期间反复开合复盘面板，只发出一个在途状态请求。候选到达时，上轮卡片的未提交备注、键盘焦点和复盘面板的折叠状态均保留。第二轮新增一条待审批记录，上轮批准记录逐字段一致。
- 将一次状态读取延迟至返回报告工作区之后，工作区保持原页面。项目外读取返回 404，校审人停用返回 403。归档后读取的 v1 快照与首次复盘前逐字段一致。此项为本地工程复验，独立复核待回写。
