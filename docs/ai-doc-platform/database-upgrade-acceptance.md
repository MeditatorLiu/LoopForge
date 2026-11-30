# 报告平台 MySQL 升级与备份恢复演练

2026-12-01 在本机以 `83e6af8` 为上游基线、`ebf29d8` 为报告候选，用缓存的 MySQL 8.0.46 镜像和四个临时库演练。通过的升级路径是 **先执行报告 SQL 050–054，再首次启动新版**。该顺序同时适用于没有报告表的旧库和全新库。

## 推荐顺序与验收点

1. 在旧版停止写入后确认数据库名、版本、字符集和备份位置。旧应用、定时任务及其他连接在备份和 DDL 期间均应保持停写。升级现有库时，先运行本页的只读预检，按返回状态选择后续步骤。

   ```sql
   SELECT DATABASE(), VERSION(), @@character_set_database, @@collation_database;
   ```

2. 保留升级前的整库备份，并恢复到另一个新建的同字符集、同排序规则的隔离库，使用原版本读回旧项目、名册及非报告数据。本次使用 InnoDB、`mysqldump --single-transaction --hex-blob --order-by-primary --complete-insert --set-gtid-purged=OFF --no-tablespaces`，备份包含表结构、数据及生成列定义。
3. 对确认没有报告表的目标库，从仓库根目录顺序执行以下文件，每个只执行一次。示例使用已配置的本机 MySQL 客户端连接和明确指定的演练库，凭据由客户端提供。每个文件成功后记录文件名和摘要，再执行下一项。MySQL DDL 可以逐语句提交。

   ```sh
   : "${LAB_LOGIN_PATH:?指定已配置的本机演练连接}" "${LAB_DB:?指定隔离演练库}"
   for sql in migrations/050_doc_reports.sql migrations/051_doc_report_review.sql \
     migrations/052_doc_report_revision_title.sql migrations/053_doc_report_ai.sql \
     migrations/054_doc_report_rsi.sql
   do
     mysql --login-path="$LAB_LOGIN_PATH" --database="$LAB_DB" < "$sql" || exit 1
     shasum -a 256 "$sql"
   done
   ```

4. 首次启动新版，再重启一次，核对 18 张报告表的建表语句。旧账号登录后读取原项目和事项；由原项目所有者开启报告空间、分工、创建草稿，再由原成员读回同一报告。

## 只读预检

固定提交 `42937fb` 已由 Claude Opus 5.5 High 和 Gemini 4 Carbon High 分别在隔离的缓存 MySQL 8.0.46 中复验通过。两方确认正确旧库可升级，错误的库默认字符集或排序规则会停止，正序迁移返回完整，应用先建表时列出 7 张列序差异表并转人工核对。逻辑冲突优先，半迁移和窄授权继续返回停止。该结论覆盖上述结构判定；MySQL 8.4、生产业务完整性及恢复窗口仍待单独验证。

在仓库根目录运行下列命令。使用既有的只读连接，核对输出的 `db_name` 与目标库一致，再读取 `verdict`。MySQL 客户端成功退出只表示查询完成。[查看预检 SQL](database-preflight.sql)

```sh
mysql --login-path="${LAB_LOGIN_PATH:?指定已有只读连接}" --database="${LAB_DB:?指定待核对库}" \
  --batch < docs/ai-doc-platform/database-preflight.sql
```

| 返回状态 | 运维动作 |
|---|---|
| `UPSTREAM_READY` | 库默认值和上游表结构与已验证基线匹配，报告表尚未出现。按上文完成备份恢复演练，再依序执行 050–054。 |
| `REPORT_SCHEMA_COMPLETE` | 库默认值、上游结构、18 张报告表的逻辑定义及报告列序均匹配。无需重放 050–054，对照迁移记录并验收应用入口。此结果只说明当前结构，无法据此判断历史上执行过哪些文件。 |
| `STOP_CHECK_DB_DEFAULTS` | 查看 `db_charset` 与 `db_collation`。上游 Compose 和演练库采用 `utf8mb4 / utf8mb4_unicode_ci`；库默认值缺失或不符时，暂停升级并核对后续建表会继承的设置。预检不会修改默认值。 |
| `REVIEW_REPORT_COLUMN_ORDER` | 报告逻辑定义完整，`column_order_differences` 列出与正序 SQL 列序不同的表。保全现场，禁止自动重放迁移。在副本核对迁移记录、按位置读写的导入导出或集成及业务入口。依赖方均按列名读写且验证通过时，可人工记录接受。列序差异本身不能确定历史，也不要求强制恢复。 |
| `STOP_CHECK_REPORTS` | 查看 `report_differences` 列出的缺失、变更或额外表，在副本用 `SHOW CREATE TABLE` 和标准库对照，按下文处置。 |
| `STOP_CHECK_UPSTREAM` | 确认目标库及上游版本。全新空库、未安装上游补充项或有自定义表结构的库均需单独核对。 |
| `STOP_CHECK_VISIBILITY`、`STOP_CHECK_SERVER` 或查询报错 | 停止并核对连接、元数据可见范围及 MySQL 版本。仅角色或单表授权不能通过可见范围检查。`partial_revokes=ON` 时仅凭全局 SELECT 也不能通过，仍须可确认的目标库直接授权。对转义库名等无法确证的授权，保留停止状态。 |

参考结构取自上游 `83e6af8` 的 106 张表（含安装补充项）及 SQL 050–054。查询从 `information_schema.schemata` 读取目标库自身的默认值，从表、列、索引和约束元数据计算逻辑签名。签名包含类型、默认值、空值规则、字符集、生成表达式、索引唯一性和索引列顺序。逻辑结构匹配后，按 `ordinal_position` 另行核对每张报告表的列序。业务数据、自增下一序号、触发器和例程均需另验。

独立复核指纹时，在按上述基线和顺序准备的合成标准库中，保留 SQL 从 `WITH` 至 `reports AS (…)` 的部分，在该右括号后直接接以下查询，与文件内固定值逐项比较。查询按语句扩大聚合长度，长度不足的结果不能通过判定。

```sql
SELECT /*+ SET_VAR(group_concat_max_len=1048576) */ 'upstream' AS name, digest FROM upstream
UNION ALL SELECT name, digest FROM reports ORDER BY name;
```

核对物理列序时，在同一标准库保留到 `report_column_order AS (…)`，接 `SELECT name, column_names FROM report_column_order ORDER BY name`；与 `expected` 的第三列逐表比较。

在缓存的 MySQL 8.0.46 上，以只读账号实测，正确默认值的纯上游库返回可升级，050–054 完整库返回结构完整。106 张旧表均未变，单改库默认值为 `latin1 / latin1_swedish_ci` 或 `utf8mb4 / utf8mb4_bin` 均返回 `STOP_CHECK_DB_DEFAULTS`。实际应用先建表的库列出 7 张列序不同的表，返回 `REVIEW_REPORT_COLUMN_ORDER`。若同时改变评论来源默认值，逻辑冲突优先返回 `STOP_CHECK_REPORTS`。只执行至 051、改变索引唯一性或索引列序、额外报告表、空库和单表授权的回归也均返回停止。

回放针对这两个问题的 Go 用例时，把上述合成上游备份恢复到回环 MySQL 8.0.46 的一次性库 `docreport_fixture_preflight`，库默认值须与 Compose 一致。用例只接受这个库名和回环 TCP 连接，会修改夹具库默认值、建报告表并移动一列。重新运行时另取干净的合成基线。

```sh
: "${DOC_REPORT_PREFLIGHT_MYSQL_DSN:?指定已恢复的本机合成夹具连接}"
DOC_REPORT_PREFLIGHT_MYSQL_DSN="$DOC_REPORT_PREFLIGHT_MYSQL_DSN" \
  go test -count=1 -v ./internal/repo -run '^TestDocReportPreflightMySQL$'
```

仓库 Compose 使用 MySQL 8.4。本轮本机没有缓存 `mysql:8.4` 标签，版本门禁仍只接受 8.0 系列，实测版本为 8.0.46。8.4 须在另一次隔离演练中核对元数据、指纹、权限与各类判定。[Compose 数据库配置](../../compose.yaml)

## 实测结果

演练从固定上游源码编译数据库入口，使用原版 `repo.Open` 建表，按上游安装脚本补入 001 生成列、公开种子和 033、038、043 指定的目录更新。通过上游领域方法另建两个合成账号、一个有所有者和普通成员的旧项目及一条中文事项。四个库均只用于本次演练；新版接口用真实路由、密码登录及会话，通过进程内 HTTP 请求验证。

| 路径 | 可复验结果 |
|---|---|
| 带数据旧库 → SQL → 新版 | 106 张旧表的结构及全部行在升级前后导出逐字节一致。新版第二次打开后，18 张报告表的 DDL 与执行 SQL 后相同。 |
| 空库 → SQL → 新版 → 上游安装补充项 | 两条路径均有 124 张表。18 张报告表 DDL 逐字节一致；全库 DDL 只忽略自增列的下一序号后也完全一致。 |
| 旧账号使用新功能 | 旧项目和事项读取均为 200。原所有者启用空间并分工后创建报告得到 201，原成员登录后读回中文标题、原项目 ID 和草稿状态，返回 200。创建报告后 106 张旧表的有序全量导出仍与备份一致。 |
| 从升级前备份恢复到第三库 | 用旧版重新打开，原所有者、成员、成员密码校验及事项均通过，106 张表的全量行导出一致。列属性和实际字符集、排序规则、生成表达式、索引及约束逐项一致。重新导出的建表文本在部分列上多写了 `CHARACTER SET utf8mb4`；仅规范此处拼写后，完整导出相同。 |

本次 106 张上游表的升级前、升级后、创建报告后导出 SHA-256 均为 `aac349ac04da5182884a76255f58781f54c54d1e4f8d7242c75dbb1640736d80`。两条正确安装路径的 18 张报告表 DDL 导出均为 `39705912a5c3f064482387c046d2472b852752d6f943572771a474c52c8868c8`。合成账号与时间会随重跑变化，复验时比较同一轮的前后结果。

## 先启动新版的阻断及处置

第四库从同一旧备份恢复，先让新版 `repo.Open` 建表，再执行 050、051。050 的 `CREATE TABLE IF NOT EXISTS` 跳过已有表；051 第一条 `ALTER TABLE doc_reports ADD release_major …` 返回 **MySQL 1060，Duplicate column name 'release_major'**。演练在首个错误处停止。同样的文件也不能作为整批可重放的升级脚本。

**运维遇到 1060 时立即停止整个批次。不可跳过语句、跳过文件或使用 `--force` 强制续跑。** 先保全当前库和已执行记录，在独立副本核对结构与数据。恢复升级前备份只能返回备份时点，无法凭这份备份找回之后的写入。

独立对照这两种建表顺序，18 张表中有 7 张的 `SHOW CREATE TABLE` 文本不同，均有列排列顺序差异，包括 `doc_reports.release_major` 和 `doc_report_revisions.title`。逐表比较，定义行排序并去除行末逗号后相同。逐列属性、默认值、字符集、索引列顺序和唯一性、约束及表选项也相同。这一结论只适用于上述固定版本的完整启动。

- **只有升级前的数据需要保留**时，可在独立库恢复升级前备份，重新走 SQL 优先的路径，验收后再决定是否切换。
- **已有需要保留的新写入，或迁移中途失败**时，先保全当前库及已执行记录。在副本上与同版本 SQL 优先的标准库逐表核对上述定义及数据。若证实已完整建表且仅排列有别，可提交人工核对记录，供运维评审是否承认等价结构。如有缺项，应按具体差异单独准备并验证修复 SQL。此处只给出处置候选，未向应用或全局迁移机制加入自动修复。

本轮演练只验证单机 MySQL、停写、小规模合成数据和恢复到独立库。备份时点之后的报告和其他业务写入需要单独保全与核对。生产库的历史定制、非表对象和权限、真实数据量的耗时及锁等待、复制和时间点恢复、外部文件与密钥、切换窗口仍待站点验证。SQLite 只承担应用测试，未用它替代 MySQL 迁移验证。原有空库与并发专项结果见 [M4 复验记录](m4-acceptance.md)。
