# M3 本地候选复验

2026-12-01，`ai-doc-platform`。功能与测试固定在 `799325c3e089deab2b5dbd1c5e79ef52b2bf55bd`，最后的界面候选为 `9169ff07a297bfa041ab7c3f33982babdfa429f9`。后者只调整建议对照栏的 CSS。M1 双审结论为有条件通过。M2 的独立审查对象是 `380b2d0`，M3 候选等待独立复核。

## 从工作台复验

1. 使用隔离实例的项目管理员、编写人和校审人登录。在「报告空间」创建项目、授权分工、创建报告。在「空间与角色设置」启用 AI 建议。需要代查共享知识时，管理员还要开启「允许按来源共享知识库」。
2. 连接器所有者在「知识库绑定」中选择自己的连接器、项目共享及一个具体来源。管理员核对来源并批准。其他项目成员可见共享绑定；个人绑定只向其所有者列出。
3. 编写人填写正文，在「AI 写作与校审」勾选知识引用并生成建议。对照当前正文与建议，此时草稿仍为原文。在待采纳正文中修改一段、保留引用并确认，核对正文与引用。另发一条建议后填写原因并放弃。
4. 送审后，校审人选择冻结的送审版本，生成意见，编辑并勾选需要发布的评论。确认后在「评论」查看人工修订后的文字。继续按 M2 流程定稿，打开版本或导出，引用标题和标记随版本保存。
5. 打开同一章节的另一编写会话，先更新正文，再尝试采纳旧建议。应收到 409，人工稿和原建议均可继续阅读。普通草稿冲突允许选用服务器的标题与正文，采用后大纲与保存提示同步更新。

## 本地提交

| 提交 | 范围 |
|---|---|
| `5e6a6de` | 送审批次标题、独立校审改派、草稿冻结时复制或放弃、冲突恢复、只读排版及权限说明 |
| `799325c` | 异步生成、人工采纳、角色与版本复核、项目知识绑定、引用与使用统计、浏览器和接口测试、SQL 053 及[接口说明](../api/doc-reports.md) |
| `9169ff0` | 调整桌面三栏中的建议对照宽度，较窄空间按可读宽度自动换行 |

## 验证与证据

| 检查 | 实际覆盖 |
|---|---|
| Go 报告测试与 race | 四个包通过。覆盖个人与共享凭据选择、个人执行机器、第三方引擎开关、2/6 并发限制、超时、UTC 日限额、异常模型输出、旧版本采纳、项目外部读取以及生成中途撤销编写资格。 |
| 合成知识连接器 | 真实报告路由和知识执行器处理受控工具。断言来源白名单、管理员批准、过时批准拒绝、所有者离开项目后暂停、仅调用读工具。采纳后 `CitedCount=1`，按报告调用方记账；手工删去引用后，旧送审版仍保留来源。 |
| Node 与浏览器 | `npm --prefix webtest test` 共 511 项通过。新增 DOM 用例覆盖 IME、冲突期间暂停自动保存、同步标题与大纲、建议轮询、编辑采纳与放弃、只读页面。Chrome 使用独立身份从页面批准共享来源、生成含引用的段落、修改采纳、送审与建评论。 |
| 实际二进制与数据库 | 重建平台二进制，独立容器 MySQL 上通过 API 76 的完整人工流转、成员边界、无凭据生成拒绝。Go 浏览器入口使用完整平台路由、真实 Chrome 和另一套空 MySQL 库，AI 与知识提供方均为本地合成实现。 |
| SQL 与静态检查 | MySQL 8 空库依次执行 050、051、052、053，逐表比较增量迁移前后的建表语句，并发编辑、送审、认领和容量断言通过。`go vet ./...` 通过。 |
| 整包回归 | 开发期六包运行的唯一失败为 `TestBrowserStreamPushesFramesAndRunsCommands` 的 WebSocket 读超时；M1 已在上游基线 `83e6af8` 独立复现同一行。固定提交 799325c 单独排除此用例后，六包均通过，HTTP 包耗时 227.061 秒。9169ff0 另行复验了 web、docs/api 与真实 MySQL/Chrome 流程。[基线证据](m1-acceptance.md#全包门禁与基线对照) |

本机留存的原始记录为 `/tmp/docreport-799325c-{race,vet,schema,live,ui,regression}.log`、`/tmp/docreport-m3-six.jsonl`、`/tmp/docreport-m3-web-final.log` 和 `/tmp/docreport-9169ff0-{ui,web}.log`。最后一次 MySQL/Chrome 编写确认截图位于 `/tmp/docreport-evidence/report-browser-1477072914/06-report-ai-writer-edits--15b33-oses-which-comments-to-post/writer-confirmation.png`。临时文件可能被系统清理，可用下列命令重新生成。

## 复验命令

使用 Go 1.26.11、Node 24、本机 Chrome 和 mysql:8.0。在本机已配置的工作区，`source /tmp/docreport-env` 可选择隔离的 Go 工具链与缓存。报告相关测试只使用生成的账号、文本和材料。

```sh
go test -race -count=1 ./internal/docreport ./internal/repo ./internal/httpapi ./web -run '^TestDocReport'
go vet ./...
npm --prefix webtest test
go test -count=1 -skip '^TestBrowserStreamPushesFramesAndRunsCommands$' ./internal/docreport ./internal/domain ./internal/repo ./internal/httpapi ./web ./docs/api
```

在两个独立空库上复验迁移和浏览器。容器退出即清理临时卷；再次复验需要新的空库。

```sh
name=loopforge-report-m3-$(date +%s)
docker run --rm -d --name "$name" -p 127.0.0.1:33485:3306 \
  -e MYSQL_ROOT_PASSWORD=fixture -e MYSQL_DATABASE=docreport_fixture_gui \
  --tmpfs /var/lib/mysql mysql:8.0
until docker exec "$name" mysql -uroot -pfixture -h127.0.0.1 --protocol=tcp \
  -e 'SELECT 1' >/dev/null 2>&1; do sleep 1; done
docker exec "$name" mysql -uroot -pfixture -e 'CREATE DATABASE docreport_fixture_sql'
DOC_REPORT_TEST_MYSQL_DSN='root:fixture@tcp(127.0.0.1:33485)/docreport_fixture_sql?parseTime=true&charset=utf8mb4' \
  go test -count=1 -v ./internal/repo -run '^TestDocReportMySQL$'
out=$(mktemp -d)
DOC_REPORT_BROWSER_TEST=1 DOC_REPORT_BROWSER_OUTPUT="$out" \
  DOC_REPORT_BROWSER_MYSQL_DSN='root:fixture@tcp(127.0.0.1:33485)/docreport_fixture_gui?parseTime=true&charset=utf8mb4' \
  E2E_CHROMIUM='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' \
  go test -count=1 -v ./internal/httpapi -run '^TestDocReportLocal(AI)?Browser$'
docker stop "$name"
```

平台二进制使用仓库的 `e2e/local.sh`，本机临时副本只把入口目录固定到检出目录，并将平台监听地址限定到回环。可从仓库根目录重建同等副本。

```sh
runfile=$(mktemp)
sed -e 's|^cd "$(dirname "$0")"$|cd /Users/liujian/Repos/LoopForge/e2e|' \
    -e 's|0.0.0.0:\$PORT|127.0.0.1:$PORT|' e2e/local.sh > "$runfile"
env -u AGENTFLOW_E2E_CLI_KEY -u AGENTFLOW_E2E_CODEBUDDY_API_KEY \
  AGENTFLOW_E2E_LOCAL_PORT=18487 AGENTFLOW_E2E_LOCAL_MYSQL_PORT=33488 \
  AGENTFLOW_E2E_LOCAL_MYSQL_CONTAINER=loopforge-m3-review-$(date +%s) \
  bash "$runfile" api/76-doc-reports.test.mjs
```

## 复核边界

- 上游项目成员名册决定项目资料的读者范围。报告管理员控制报告角色和指派。需要单独评估项目管理员能否满足组织层面的独占读者准入要求。[成员边界与恢复路径](access.md)
- 共享知识由所有者限定来源，再由管理员按版本确认。调用真实供应商、真实个人执行机器、生产知识库、模型输出质量及费用均未实测。个人知识生成的建议会对本项目成员可见，勾选框提示这一点。
- 凭据选择只接受明确配置且列出允许模型的平台共享 CodeBuddy 密钥。个人执行机器须归请求人所有并通过平台的可用性检查；其默认凭据和网络连通性留给部署方核对。任意第三方本机 CLI 默认为禁用。
- 持久化的旧送审版本没有原始标题时使用明确的历史占位；内容及旧版本仍可读取。RSI 与经验审批属于 M4。
