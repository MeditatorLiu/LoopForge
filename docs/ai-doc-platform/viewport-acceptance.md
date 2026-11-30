# 报告页窄屏与键盘复验

2026-12-01 使用本机 Chrome、临时 SQLite 和合成账户。在应用基线 `fe0af7e` 上先记录失败，再复跑同一场景。报告《流域监测季度报告》有三个章节，「分析」包含 12 列断面编号和中文结论。两个视口读取同一份报告。

| 检查 | 基线 | 修正后 |
|---|---|---|
| 390 × 844 编写预览、校审退回 | 两页文档宽度均为 390px | 均为 390px。编写人可输入、预览及送审。校审人从意见框按 Tab 可依次到达「退回编写」「完成校审」，Shift+Tab 返回并按 Enter 成功退回。 |
| 390 × 844 正式版长表 | 文档滚动宽度 1014px | 文档滚动宽度 390px。聚焦表格后按右方向键可横向浏览，末列 `STATION-00012` 可见，页面横向偏移为 0。键盘触发 HTML 下载成功。 |
| 键盘切换章节 | 聚焦「分析」按 Enter 后，焦点落到 `body` | 焦点留在新渲染的「分析」按钮，下一次 Tab 到「结论与建议」。 |
| 1280 × 900 桌面 | 编写预览、退回和正式版文档宽度均为 1280px | 三处仍为 1280px，控件位于视口内。原桌面协作场景另行复跑。 |

项目经验卡也复核了「依据」与「来源报告」在桌面截图中首尾相接的问题。来源改为单独一行，原有归档经验场景检查两行的纵向位置。

## 复跑

在仓库根目录执行。测试使用仓库已有的 Go、e2e 依赖和本机 Chrome。日志输出各阶段的视口宽度、页面滚动宽度和控件边界，两种宽度的截图保存在指定的临时目录。

```sh
out=$(mktemp -d)
DOC_REPORT_BROWSER_TEST=1 DOC_REPORT_BROWSER_OUTPUT="$out" \
  E2E_CHROMIUM='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' \
  go test -count=1 -v ./internal/httpapi -run '^TestDocReportLocalViewportBrowser$'
```

窄屏实测使用桌面 Chrome 的 390px 视口，键盘事件由 Playwright 发出。手机 Safari、触屏软键盘和读屏软件尚未实测。
