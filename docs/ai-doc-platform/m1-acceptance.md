# M1 本地候选与复验记录

2026-12-01，分支 `ai-doc-platform`，实现提交 `9805358492c15452087a5d3e6e45cad3611c693d`，上游基线 `83e6af87c6d0ebf2d39dae8f6018097f3084e3a2`。阶段状态为**待 Claude / Antigravity 独立验收**。

## 实际用户入口

1. 登录工作台，从左侧「业务报告」进入 `/app/doc-reports.html`。选择已有成员项目，或点「新建项目」，输入名称并勾选成员。创建人自动成为项目管理员。
2. 创建人开启报告空间，在「空间与角色设置」逐人保存编写、校审分工。一个成员可以兼任。建立报告时再选这份报告的编写人、校审人，每类至少一人。
3. 编写人打开同一份报告，在不同章节分别写草稿，也可调整顺序。编辑器停止输入 1.5 秒后自动保存。编辑同一章出现冲突时，编辑框保留本地文字，并展示原始版本与服务端最新版本。合并后重新保存。
4. 点「送审」会先保存本地正文。系统冻结有序章节和 SHA-256 摘要，登记 `rev-1`，在同一事务里开启第一轮校审。独立校审人从「待我处理」打开只读稿。重复提交相同请求可取得同一结果。
5. 当前可操作范围截至送审和接收。认领、退回、再送审、正式版本及资料上传属于 M2，AI 和知识库属于 M3，发版后 RSI 属于 M4。

## 在干净 checkout 中复验

使用 Go 1.26.11、Node 22 以上版本及 Chromium。测试自建项目与账号。浏览器夹具使用内存 SQLite、真实平台路由、随机回环端口及三个分别登录的浏览器上下文。安装依赖和构建嵌入前端后执行以下命令。已有可用的嵌入资源及测试依赖时可直接运行最后一条。

```sh
make build-chatbot
npm ci --prefix e2e
npm ci --prefix webtest
DOC_REPORT_BROWSER_TEST=1 \
E2E_CHROMIUM="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
go test -count=1 -v ./internal/httpapi -run '^TestDocReport'
```

在 Linux 上将 `E2E_CHROMIUM` 指向本机 Chromium。若希望保留截图，先创建目录，再把 `DOC_REPORT_BROWSER_OUTPUT` 指向该目录。每次复验会在其中新建一个子目录。浏览器测试检查亮、暗两种模式的实际背景色。

```sh
go vet ./...
go test -count=1 ./internal/docreport ./internal/domain ./internal/repo ./internal/httpapi ./web ./docs/api
go test -race -count=1 ./internal/docreport ./internal/repo \
  -run 'DocReportConcurrency|DocReportAuditRollback|DocReportSubmitPreconditions|RestrictedMarkdown'
npm --prefix webtest test
```

### 一次性 MySQL 8

`TestDocReportMySQL` 要求专用空库，执行 `050_doc_reports.sql`，比较增量迁移前后 10 张报告表的 `SHOW CREATE TABLE`，再用两个编写人运行同章节、不同章节、编辑与送审并发测试。容器端口和名称可按本机情况调整。以下命令中的口令只用于合成测试库。

```sh
name=loopforge-report-test-$(date +%s)
docker run --rm -d --name "$name" -p 127.0.0.1:33487:3306 \
  -e MYSQL_ROOT_PASSWORD=fixture -e MYSQL_DATABASE=report_test \
  --tmpfs /var/lib/mysql mysql:8.0
until docker exec "$name" mysql -uroot -pfixture -h127.0.0.1 --protocol=tcp \
  -e 'SELECT 1' report_test >/dev/null 2>&1; do sleep 1; done
DOC_REPORT_TEST_MYSQL_DSN='root:fixture@tcp(127.0.0.1:33487)/report_test?parseTime=true' \
  go test -count=1 -v ./internal/repo -run '^TestDocReportMySQL$'
docker stop "$name"
```

## 工程验证

| 检查 | 状态 | 本机结果 |
|---|---|---|
| `make build-chatbot` | passed | Vite 构建完成，原有前端 65 个测试文件、588 个测试通过。 |
| `go vet ./...` | passed | 冻结代码全库通过。 |
| §14.4 六包 Go 全量命令 | failed | 浏览器推流用例在 `internal/httpapi/browser_stream_test.go:102` 等待 WebSocket 状态时超时。候选与上游基线均复现，见下文。 |
| 报告纯逻辑与 repo 测试 | passed | 生命周期图、M1 权限、版本号、Markdown、章节冲突、送审条件、审计写入失败回滚均通过。SQLite 并发用例同时通过 Go race detector。 |
| `TestDocReportACLMatrix` | passed | 合成账号覆盖登录开关、项目内读写、外部隔离、只读应急审计、成员移除、交互会话与 API token。 |
| `TestDocReportMySQL` | passed | MySQL 8.0 空库，10 张表的 DDL 比对通过，行锁竞争后冻结内容与已提交草稿一致。 |
| `TestDocReportLocalBrowser` | passed | Node API 用例和 Playwright 用例各 1 个。通过主导航创建项目及成员、授权兼任、创建报告、重排章节、两人冲突合并、预览、送审，并由第三个账号从队列读取。 |
| `npm --prefix webtest test` | passed | 508/508。原生主导航复用词典已有的「业务报告」，独立页面标题保留「报告空间」。 |
| `go test -count=1 ./web ./docs/api` | passed | 嵌入资源、Harness 设计约束和既有 API 文档测试通过。 |
| 正式二进制 + MySQL，`api/76-doc-reports.test.mjs` | passed | 从该工作区构建平台与 runner 后，在空库运行 `e2e/local.sh` 的目标用例。执行用临时副本仅改脚本定位与平台监听为 `127.0.0.1`，仓库启动器保持原样。冻结后的实现重复执行通过。 |
| 原样 `cd e2e && ./local.sh api/76-doc-reports.test.mjs` | not-run | 本机使用上行的回环限定副本。 |
| `cd e2e && ./local.sh all` 与全平台 E2E 覆盖率 | not-run | 跨产品线场景和完整覆盖率属于 M4 整体验收。 |

### 全包门禁与基线对照

全包命令首次运行时，`internal/httpapi` 的 `TestBrowserStreamPushesFramesAndRunsCommands` 在 `browser_stream_test.go:102` 报 `stream read: ... i/o timeout`。为排除不同测试共用浏览器临时目录，将 `83e6af8` 通过 `git archive` 导出至临时目录，提供该基线所需的相同 chatbot 构建资源，在独立的 `TMPDIR` 中单跑原用例。基线在同一行报同一错误。冻结代码使用另一个 `TMPDIR` 再跑六包，也在同一行失败。此测试独立装配上游浏览器推流 handler。报告 UI 的三个真实会话已通过各自的 E2E。

## 交叉校审重点

- 进入空间仅认当次项目成员身份。写入事务先锁项目，读取最新成员和授权，再锁报告；这也会串行化同一项目内不同报告的短写入。大项目高负载吞吐量待测。
- 送审时默认需要另一名仍持有校审资格的被分配成员。创建人可以显式开启允许自审。M1 已验证送审资格，实际校审认领时的第二次校验留给 M2。
- `rev-1` 是不可变的送审稿。正式版 `v1`、`v1.1`、`v2` 的编号逻辑已有单元测试，正式定稿与版本衍生流程留给 M2。浏览器流转全程使用合成正文和隔离账号。
