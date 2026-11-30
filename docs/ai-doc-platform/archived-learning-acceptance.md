# 归档来源报告后的项目经验停用复验

2026-12-01 本地工程复验。使用合成身份和中文报告、受控模型及知识库，分别在临时 SQLite 和空的回环 MySQL 数据库运行 Chrome。独立复核另行记录。

## 浏览器验收点

1. 发布来源报告 v1，从该正式版生成候选，由项目管理员审阅后按「整个项目」批准。记录 v1 的完整响应。
2. 管理员归档来源报告，从报告返回项目首页，展开「项目经验与技能」，核对来源标题和「已归档」标记。
3. 编写人在同项目第二份报告生成建议，建议含已批准经验。项目外账户读取该项目经验返回 404，项目校审人尝试停用返回 403。
4. 管理员在项目页展开「管理已启用版本」，填写备注并确认停用。页面显示「已停用」。编写人在第二份报告重新生成建议，正文不再包含该经验。
5. 来源报告仍为已归档。再次读取 v1，完整响应与步骤 1 相同。来源报告恰有一条对应的停用事件，包含操作人、经验 ID、前后状态、继承范围和备注。

仓储测试另覆盖公开技能。来源报告归档后，公开技能的撤回仍要求项目管理员兼平台管理员。停用后，经验版本递增，目录说明带有「[已退役]」，其他项目后续可继承列表移除该条。过期版本的重复请求被拒。归档报告的正文编辑、写作与校审建议、正式版复盘、候选修订和审批均被拒。

## 复跑

使用仓库约定的 Go、Node、e2e 依赖和本机 Chrome。浏览器默认使用临时 SQLite。使用 MySQL 复跑时，将 `DOC_REPORT_BROWSER_MYSQL_DSN` 指向专用的空数据库，地址为 `127.0.0.1`，库名以 `docreport_fixture_` 开头。需要保留截图时，将 `DOC_REPORT_BROWSER_OUTPUT` 设为已创建的临时目录。

```sh
go test -race -count=1 ./internal/repo -run '^TestDocReportReleaseLearnings$'
DOC_REPORT_BROWSER_TEST=1 E2E_CHROMIUM='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' go test -count=1 -v ./internal/httpapi -run '^TestDocReportLocalAIBrowser$'
go test -race -count=1 ./internal/docreport ./internal/repo ./internal/httpapi ./web -run '^TestDocReport'
go vet ./...
go test -count=1 ./web ./docs/api
npm --prefix webtest test
```

两种数据库的 Chrome 场景各通过一次。上述仓储及四包 race 回归、Go 静态检查、Web/API 测试均通过；前端测试 511 项通过。
