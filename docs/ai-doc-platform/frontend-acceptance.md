# 业务报告工作台 · 前端候选复验

2026-12-01，分支 `ai-doc-platform`。从工作台左栏「业务报告」进入 `/#/reports`。项目、报告、章节和版本沿用服务端标识。两份原始方案由本地工作区保管。实现依据是第 2 版前端方案（901 行，SHA-256 `91991c83da2b1155964bc1741129829626a32b1c51b836e3b4bfee83e4ac67ed`）。本页记录 Codex 在固定代码上的本地实测，独立验收由协调方另行记录。

| 复核对象 | 固定点 |
|---|---|
| 旧页面与既有数据基线 | `c485b60` |
| C1–C3 外壳、请求与路由、项目和分工 | `c825c67`、`a9c693d`、`89a745f` |
| C4–C6 章节、校审与定稿、版本与复盘 | `6c2d068`、`dadda57`、`2323aaf` |
| C7 切换、删除旧入口、补齐协作与键盘回归 | `1c05446`、`a438d58`、`12e203f4c4378e3b560286f6dcc251393bc6ebbf` |

## 自检门槛

| 门槛 | 核对方式与实测结果 |
|---|---|
| G0 静态范围 | 与基线比较，`internal/` 仅浏览器测试启动器有差异，`migrations/` 无差异。外壳 `web/app.js` 增 9 删 2 行，Harness 样式增 15 行，`HarnessSelect.jsx` 增 7 删 3 行。旧页面和资源目录已删除。运行时代码、现行入口、`webtest` 及 E2E 的旧地址扫描仅命中 11 号专项的两行负向断言。 |
| G1 离线构建 | 从 Git 归档构建 Vite 产物后才运行 Go。报告入口、递归依赖和样式共 8 个文件，分别 gzip 后合计 134,826 字节，门槛 200 KB。Rollup 对工作台其他大分块仍提示超过 500 kB。 |
| G1 前端单测 | Vitest 68 个文件、606 项通过。整体行覆盖率 86.28%，报告目录 91.07%（775/851 行）。保存与离开守卫所在的 `useEditor.js`、重试键所在的 `http.js` 分支覆盖率均为 100%。Webtest 509 项通过，行覆盖率 85.93%，门槛 85%。 |
| G2–G3 Go | `go test ./web -count=1` 通过。报告专项在 `internal/repo`、`internal/docreport`、`internal/httpapi` 三个包均通过，覆盖报告权限、状态、版本及导出。 |
| G4 实际 Chrome | 05–13 共 10 个 Go 浏览器入口、22 个 Playwright 场景通过。07 分有、无转换器两次运行。另用临时 SQLite 平台运行仓库原有 01 号视图名单，5 项通过。 |
| G5 下载 | 本机 Pandoc 可用时，Chrome 实际下载 DOCX。读回包内正文并核对中文、版本、引用和表格。模拟不可用时显示说明并隐藏 Word 下载。两种条件均保留 Markdown 和 HTML。 |
| G6 本地 HTTPS | 用临时 TLS 服务跑 05 的安全上下文流转。该次按测试条件跳过普通 HTTP 分支。另一次普通 HTTP 运行完整通过环回及映射主机两条流程。正式反向代理与证书尚待部署环境验证。 |

## 按业务复核

| 方案矩阵 | 建议首先查看的可执行证据 |
|---|---|
| 1–13 入口、设置、分工与创建 | 05 从左栏创建项目，确认非安全上下文没有 `crypto.randomUUID`，开启空间、分工、创建并送审。11 核对登录、退出、队列入口和规范地址。12 的第二笔角色保存失败后，创建报告仅显示已保存的分工。13 处理失效成员、关闭空间并从既有正式版衍生报告。 |
| 14–30 章节、保存与离开 | 05 中两名编写人处理并发版本、冻结文字复制与退出。12 用互相独立的章节验证已保存、离开前保存、挂起后留在本页、失败后恢复、后退及换人隔离。CDP 模拟中文组合输入期间没有 PUT，确认文字后正文才保存。响应丢失时点送审重试，两次请求同一幂等键，服务端只有一次送审事件。13 实测上移、下移、增删章节和修改标题。 |
| 31–40 过程资料与知识 | 06 的第二份报告复用同一项目可用资料与获批知识来源。13 在实际页面上传、下载提取文本、移除，读者可见文件、看不到他人的移除动作。新建报告级知识绑定的请求携带报告 ID，并实测撤销。非交互状态隐藏永久清除的显示条件另有组件断言，令牌权限由服务端专项覆盖。 |
| 41–48 AI 写作与校审 | 06 以浏览器模拟编写人和校审人选择资料、编辑建议、核对来源、选中并创建校审评论。绑定依据使用送审版本 ID。工作台收到待处理任务时按建议 ID 轮询。组件测试另覆盖追加写入和显式放弃。人工插入尚未经核实的资料标记会显示「待核实来源」，经服务端登记且在正文使用的来源才进入正式引用。 |
| 49–58 校审及讨论 | 05、10 覆盖独立认领、直接修改、退回、再送审。13 覆盖撤回、交接、回复与重新打开。09 核对同页解决评论后可定稿，确认期间另一会话变更评论时，必须重新核对。 |
| 59–69 正式版本 | 10 在同一项目的三个独立 Chrome 会话发布 v1、v1.1，旧版保留首批 45 份，新版补测后累计 47 份。07 核对增删行标记、正文以「新增」开头、空差异、仅移位和引用。13 实测定稿后出现新来源、从 A 的正式版衍生 B，再在 B 的下一版选 A，核对请求中的正式版 ID，且 A 的冻结稿完整相等。 |
| 70–78 RSI 与经验 | 10 在 v1.1 发起复盘，管理员明确批准继承范围。06 在版本页生成候选，从工作台「经验」填写备注，切到「评论」再返回仍保留。随后批准指定报告范围、另起修订、拒绝修订并显式停用。在归档后也能从项目入口撤回已批准的项目经验。全平台共享的额外确认另以组件与服务端权限专项验证。 |
| 79–83 外壳、键盘与退役入口 | 11 实测旧文件 404，旧哈希回外壳默认页。两者都未请求报告 API。中英标题、CSS 延迟加载、8px 下拉圆角、主按钮、深色及跟随系统、减少动态效果、资料名「需求」按原文显示。键盘从项目进入报告，换章、到经验面板、回到正文原光标并保存。08 覆盖 390/1280 两种宽度下的编写、退回和下载。1100 抽屉关闭时焦点返回开关，长表格在自己的区域滚动。390 宽度下图标栏 56px、主区 334px，无整页横滚。 |

## 基线数据与下载对照

1. 另外归档 `c485b60`，在旧界面运行其原有 10 号水利专项，保存仅含合成账号与资料的临时 SQLite 数据库、原项目和报告 ID、两版冻结 JSON 以及六份导出文件。
2. 打开该库的副本，在测试入口直接装配已有表，不运行迁移、创建种子或重发版本。使用原合成编写人从新界面按相同 ID 访问项目、报告、v1 和 v1.1。
3. 两版冻结 JSON 分别深比较一致。Chrome 从新界面下载的两份 Markdown、两份 HTML 分别与旧文件逐字节一致。两份 DOCX 分别解包后，`word/document.xml` 逐字节一致。ZIP 容器时间戳及 Office 渲染未纳入比较。

## 复跑和定位证据

在已有本地依赖及 Go 模块缓存的 macOS 上，从仓库根目录运行。Word 正向下载用例需要本机已有支持沙箱转换的 Pandoc。Go 工具链版本取仓库规定，Chrome 路径可替换为本机普通 Chrome。以下浏览器命令自行创建临时 SQLite 和合成账户。

```sh
set -eu
repo="$PWD"
candidate=12e203f4c4378e3b560286f6dcc251393bc6ebbf
work=$(mktemp -d)
git archive "$candidate" | tar -x -C "$work"
for d in chatbot e2e webtest; do cp -cR "$repo/$d/node_modules" "$work/$d/node_modules"; done
cd "$work"
mkdir -p .tmp evidence
export npm_config_offline=true npm_config_audit=false npm_config_fund=false
export GOFLAGS=-mod=readonly GOTOOLCHAIN=local GOPROXY=off GOSUMDB=off GOTELEMETRY=off
export GOCACHE="$work/.gocache" TMPDIR="$work/.tmp"
unset AGENTFLOW_MYSQL_DSN DOC_REPORT_TEST_MYSQL_DSN AGENTFLOW_E2E_BASE AGENTFLOW_E2E_TOKEN AGENTFLOW_E2E_TOKEN_FILE AGENTFLOW_E2E_TOKEN_B
export DOC_REPORT_BROWSER_MYSQL_DSN='' DOC_REPORT_TEST_WORD=1
export DOC_REPORT_BROWSER_OUTPUT="$work/evidence" E2E_CHROMIUM='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
npm --prefix chatbot run build
npm --prefix chatbot test && npm --prefix chatbot run coverage
npm --prefix webtest test && npm --prefix webtest run coverage
DOC_REPORT_BROWSER_TEST=0 go test ./web -count=1
DOC_REPORT_BROWSER_TEST=0 go test ./internal/repo ./internal/docreport ./internal/httpapi -run DocReport -count=1
DOC_REPORT_BROWSER_TEST=1 go test ./internal/httpapi -run 'TestDocReport.*Browser$' -count=1 -v
DOC_REPORT_BROWSER_TEST=1 DOC_REPORT_BROWSER_TLS=1 go test ./internal/httpapi -run '^TestDocReportLocalBrowser$' -count=1 -v
```

本机本轮归档为 `/tmp/loopforge-report-candidate.DZcxqy`。目录内 `evidence/` 留有构建、两套单测与覆盖率、Go、`browser.log`、`tls.log`、`view-list.log` 和 `baseline-reopen.log`。在 `browser.log` 搜索测试名及其后第一条 `browser screenshots` 即可找到对应截图子目录。通用的文件名为 `report-space-1280.png`、`report-space-390.png`、`stored-release-dark.png` 和 `two-releases.png`。标准门槛完成后，仅在临时归档加入两个测试启动器，分别运行 01 号场景及旧库对照。旧库对照的截图与六份实际下载位于归档的 `historical-control/screens/`。这些临时文件仅供本机复验，Git 中保存可重复运行的业务场景。手动试用可按[三人水利试用剧本](water-pilot/README.md)操作。

## 偏离及未验证项

- 并发、冻结、审批和资料的用例按共享同一组角色和状态的场景分布在 05、06、09、12、13。上表按实际跑过的文件登记。保存、离开守卫和幂等转换按公共实现所在模块计算覆盖率。资料标记、发送建议、采纳及正式版引用分别沿用原有服务端规则。
- 版本对比保留服务端逐行正文，可能包含内部引用标记。逐条核对出处请打开各自的正式版，使用该版冻结引用列表。
- 表单确认沿用外壳，简单操作用原生展开区。编辑与预览使用有文字的切换按钮。部分拒绝路径（如非交互管理、平台共享确认）由组件和 Go 分层验证。移动宽度用桌面 Chrome 改变视口。输入法使用 CDP，键盘操作与浏览器可访问性树已有实测。
- 06 使用本地模型及知识库替身，10 仅使用本地写作和复盘替身。真实知识库召回、真实模型质量与费用、真人无人指导试用及完成时限、真实中文输入法、系统读屏、手机 Safari、桌面 Word/WPS、生产 MySQL、实际代理和部署均待验证。
- 本轮运行报告专项、前端单测、外壳 Go 测试及 01 号视图名单。全平台 E2E 和独立验收阶段的上游合并演练尚待进行。旧页面书签的替代入口为工作台左栏。独立复核应以本页所列固定代码为准。
