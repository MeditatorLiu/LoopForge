# 正式版 Word 导出复验

功能候选 `7f6afcfa29196eedbddb642e069d119b9d563d37`，基于 M4 复验记录 `106cf2c`。2026-12-01 在本地 `ai-doc-platform` 验证，待独立双审。

在报告的正式版本页选择「下载可编辑 Word」。下载文件名取自发布时的标题与版号。转换器通过现有报告读取权限取得该版快照，从快照带出编写人、校审人、UTC 发布时间和引用来源，使用 Pandoc 生成原生段落、列表及表格。Word 导出需要服务进程能找到支持 `--sandbox` 的 Pandoc，未安装时保留原有下载入口。[管理说明](operator-notes.md#正式版-word-下载)

| 检查 | 实测结果 |
|---|---|
| 真实入口与权限 | Chrome 在临时 SQLite 平台中以校审人身份下载《河流水质 / 月度报告》v1。此前已另起下一版并改写正文。解析下载包后核对旧版标题、正文和署名；新版文字未出现。项目外账号得 404，成员请求草稿或过程版的 Word 得 400。 |
| 文件结构与编辑 | 16 个 ZIP 成员通过 CRC 与 XML 解析。验证 Title、Heading 1、Heading 2、原生列表、4 行 2 列表格、块引用、上标编号和参考来源。文档内没有外部关系、媒体或嵌入附件。用 python-docx 在副本中追加正文并把一个表格值从 12 改为 13，保存重开后两项修改均存在，原下载文件的 SHA-256 保持一致。 |
| 普通程序渲染 | LibreOfficeDev 26.8 本机无界面打开 DOCX 并生成一页 PDF。逐页图像可读，中文标题、署名、列表、表格及编号引用均在页内。首次渲染因该程序的测试字体目录缺少中文而缺字；仅对测试进程指定本机宋体与冬青黑体后复验通过。macOS Quick Look 也生成了可读缩略图，表格间距与 Writer 有差异。Microsoft Word 客户端本轮未打开。 |
| 兼容与回归 | 同一合成中文内容的草稿和正式版分别导出 Markdown、HTML，与 106cf2c 的四个 SHA-256 全部一致。报告域四包 race、`go vet ./...`、web/docs/api 包、511 项前端测试通过。API 76、原有 Chrome 05 和新增 Chrome 07 通过。 |
| 验证范围 | 使用本机 Pandoc 3.13，未改部署镜像。复杂模板、自动目录、其他 Office 版本、长文跨页版式未验证。本轮未重跑 M4 的全平台门禁。 |

## 重跑

在仓库根目录使用 Go 1.26.11、Node 24.15、本机 Chrome、Pandoc 和 unzip。两个浏览器场景各自创建空库和用户，登录频率限制照常启用。测试只写合成数据，无需模型凭据或数据库部署。

```sh
go test -race -count=1 ./internal/docreport ./internal/repo ./internal/httpapi ./web -run '^TestDocReport'
go vet ./...
go test -count=1 ./web ./docs/api
npm --prefix webtest test
out=$(mktemp -d)
DOC_REPORT_TEST_WORD=1 DOC_REPORT_BROWSER_TEST=1 DOC_REPORT_BROWSER_OUTPUT="$out" \
  E2E_CHROMIUM='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' \
  go test -count=1 -v ./internal/httpapi -run '^TestDocReportLocal(Word)?Browser$'
```

本机原始记录位于 `/tmp/docreport-word-check/`，临时目录可被系统清理。

- `verified-browser.log`、`race.log`、`node.log`、`before-bytes.log`、`after-bytes.log` 为入口验证与兼容记录。
- `report-browser-3093341068/07-report-word-download-th-94ae8-fter-the-next-draft-changes/河流水质 月度报告-v1.docx` 为人工看图对应的浏览器原件，SHA-256 为 `d080a2e700d30a6835bfdbc56779de1da8c22372b24f3f23249f8ed4735ab8a6`。
- `package.log` 记录包结构和副本编辑结果。LibreOffice 生成的全页图位于 `visual-cjk/page-1.png`，Quick Look 缩略图位于 `quicklook/`。

## 2026-12-01 转换能力与成功审计复验

在临时 SQLite 和合成正式版上，用六种本地转换器情形请求两次预览和一次下载。缺少程序、拒绝 `--sandbox`、试转输出无效，均关闭下载入口能力并返回 503；试转成功后，正式转换退出失败或输出无效也返回 503。这五种情况均没有新增成功导出事件。模拟成功时新增一条。测试按进程调用次数确认两次预览共用一次试转。

两个独立 Chrome 场景使用实际 Pandoc 3.13 和模拟的旧版程序。前者成功下载冻结的 DOCX，校审人名下新增一条 v1 导出事件；后者显示不可用提示，直接请求 Word 仍返回 503。两种情况下 Markdown、HTML 下载和审计均通过。默认镜像仅核对 Dockerfile，本次没有构建或部署镜像。

```sh
go test -count=1 -v ./internal/httpapi -run '^(TestDocReportRoutesHaveACLCases|TestDocReportWordAttachment)$'
DOC_REPORT_TEST_WORD=1 DOC_REPORT_BROWSER_TEST=1 \
  E2E_CHROMIUM='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' \
  go test -count=1 -v ./internal/httpapi -run '^TestDocReportLocalWord(Unavailable)?Browser$'
```
