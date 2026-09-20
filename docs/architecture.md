# ClassDesk V1 技术架构

- 状态：已确认
- 确认日期：2026-09-14
- 业务基线：`docs/requirements.md`
- 当前主线功能基线：`origin/main@d5679f6`（`v0.1.2`），已包含 Issue #11 的`测试`任务类型、今日考勤场次与点名，以及本次安全与质量修复；`codex/submission-upload@85cd6fc` 为历史提交功能基线。

## 1. 最小架构

```text
Windows / macOS 浏览器
        │
        ├─ 页面与业务 API ────────────┐
        │                              ▼
        │                    Cloudflare Worker
        │                    ├─ Static Assets：React 页面
        │                    ├─ D1：账号和业务记录
        │                    └─ R2 Binding：私有文件读取/删除
        │
        └─ 短时效上传地址 ───────────→ R2 私有存储桶

Cron Trigger ──→ Worker 将到期任务移入回收站并清理到期任务文件
```

生产 V1 使用一个可部署应用、一个 D1 数据库和一个 R2 存储桶；另有独立的测试 Worker、D1 和 R2，不与生产共享。没有传统服务器、Pages、PocketBase、KV、Durable Objects、Queues 或自建备份服务。

## 2. 技术选择

| 部分 | 选择 | 原因 |
| --- | --- | --- |
| 语言 | TypeScript | 前端、Worker 和共享契约使用同一种语言 |
| 页面 | React + Vite | 页面状态和角色界面较多；使用 Cloudflare 官方 Vite 集成 |
| 托管 | Workers Static Assets | Cloudflare 当前推荐的新建全栈应用方式，页面与 API 一次部署 |
| API | 单个 Cloudflare Worker | 规模只有一个班级，不拆微服务 |
| 数据库 | Cloudflare D1 | 适合账号、任务、考勤、日志等关系数据 |
| 文件 | Cloudflare R2 Standard | 私有保存作业压缩包，免费出站流量；回收站仅保留 48 小时，不使用有最低存储周期的 Infrequent Access |
| 定时任务 | 一个 Cron Trigger | 将截止任务移入回收站、清理满 48 小时的任务及关联文件，并清理过期上传尝试 |
| 会话 | D1 会话表 + HttpOnly Cookie | 支持学号登录、30 天滚动登录和主动失效 |
| 密码 | Worker Web Crypto PBKDF2 | 不保存明文密码；参数在实现前通过安全测试固定 |
| 作业 ZIP | 管理员浏览器流式生成 | 已上传文件本身是压缩包，不在服务器重复打包和暂存 |
| Excel | 管理员浏览器基于模板副本生成 | 避免 Worker 免费 CPU 限制；原模板不改写，生成后做真实文件检查 |

Excel 和 ZIP 的具体库只在最小原型验证“中文路径、样式保留、约 200 MB”后确定，避免先引入不能满足模板要求的依赖。

## 3. 为什么不用 Pages

Cloudflare 当前建议新项目使用 Workers Static Assets。静态页面可直接免费响应，`/api/*` 才进入 Worker；现役正式入口为 `classdesk.date`，`*.workers.dev` 仅保留为海外回退入口。一个应用即可共享同源 Cookie，减少跨域和两套部署配置。

## 4. 上传与重新提交

```text
学生选择压缩包
  → 浏览器先检查扩展名和 100 MiB
  → Worker 验证登录、任务、应交资格和截止时间
  → Worker 创建一次上传尝试并返回短时效、单对象 PUT 地址
  → 浏览器直接上传 R2
  → 浏览器通知 Worker 确认
  → Worker 从 R2 读取实际对象信息并再次校验
  → D1 事务切换为最新提交
  → 切换成功后删除旧对象
```

- 浏览器上报的大小和文件名不能作为最终可信依据。
- 上传地址只能写入一个随机对象键，短时间后失效。
- R2 只允许正式网页来源通过 CORS 使用上传地址。当前允许来源为正式入口 `https://classdesk.date` 与回退入口 `https://classdesk.heathfris-lab.workers.dev`，新增正式域名时必须同步更新。
- 新文件确认失败时，旧提交保持不变。
- 数据库已切换但旧对象删除失败时记录清理任务，不让学生变回“未提交”。
- `v0.1.1` 将 R2 清理做成独立、可重试路径：仅在 R2 删除成功后写入 `object_deleted_at`；失败时在 D1 保留尝试次数、错误与下次重试时间。到期任务清理与提交对象清理分别执行，互不阻塞。
- `assignments.kind` 由 D1 约束为`练习`、`作业`、`测试`三类；三类共用任务、提交、回收站和 ZIP 流程，不为`测试`新增独立数据模型。

## 5. 下载和导出

- 单个文件下载由 Worker 校验老师或班长身份后，从私有 R2 流式返回。
- 批量下载由浏览器取得每个当前有效提交，并按需求中的目录结构流式写入外层 ZIP；外层压缩包名和组目录名只以安全模板替换 `{taskName}`、`{taskDate}`、`{taskType}`、`{sequence}`、`{groupName}`，不执行脚本。
- 压缩模式使用“存储”，不再次压缩 `.zip`、`.rar`、`.7z`。
- Excel 页面读取业务 JSON 和只读模板副本，在浏览器生成新文件。
- 两类 Excel 生成后都必须用真实模板执行自动结构检查和人工打开检查。

## 5.1 考勤场次与点名

- 考勤场次和学生状态保存在 D1；每个日期和上午/下午组合唯一对应一个场次。
- Worker 通过管理员鉴权的读取接口返回场次、36 名学生和当前状态，通过批量写接口保存状态和完成点名。
- `present`、`absent`、`leave` 是当前场次状态；每次状态变化和完成点名写入现有 `audit_events`。
- `2026-09-14` 起 `exam_preparation = 1` 的学生不生成新的考勤记录，但保留历史记录；前端以“不计考勤”灰态展示。
- 周末场次不自动创建，由管理员手动创建；本模块不新增 Cron、R2 或其他 Cloudflare 产品。

## 6. 数据与安全边界

- D1 只存业务数据和文件元数据，不存作业文件。
- 密码只保存带独立随机盐的慢哈希。
- 会话 Cookie 使用 `HttpOnly`、`Secure`、`SameSite=Lax`。
- 所有写接口校验登录角色、请求来源和业务对象归属。
- R2 存储桶保持私有；上传地址和文件读取授权不得写入日志。
- 日志记录关键业务动作，但过滤密码、Cookie、密钥和短时效地址。
- 真实学生资料、模板、作业和导出文件不进入 Git。

## 7. 模板实测约束

### 作业完成率模板

- 工作表：`班级作业记录表`。
- 已使用区域：`A1:AC18`。
- 25 名学生固定在 `C:AA`，总计为 `AB`，完成率为 `AC`。
- 当前模板只有 5 个三行日期块；更长日期范围需要在输出副本中复制三行块及样式，不能限制业务只能导出 5 天。
- 模板没有公式，总计和完成率由导出程序写入。

### 每周考勤模板

- 工作表：`就业学员-20220610`。
- 业务区域为 `A1:N39`；`40:91` 存在残留格式，首版不得擅自裁除原模板结构。
- 学生行是 `3:28` 和 `30:39`，第 29 行为合并黄色分隔行。
- 黄色结构包括第 29 行和分隔线下 10 人的姓名单元格，不能只画一条黄色横线。
- 导出前清空目标考勤状态区域，再按最新数据完整写入，避免模板中的历史状态残留。
- 出现周末场次时，输出副本按两列一日扩展，同时延长第 29 行的合并范围。

两个原模板已经过只读检查，检查前后 SHA-256 一致。

## 8. 当前免费额度判断

以下为 2026-09-13 记录的额度快照，上线前必须再次核对：

- Workers Free：每天 100,000 次动态请求、每次 10 ms CPU、128 MB 内存、最多 5 个 Cron Trigger。
- Workers Static Assets：静态资源请求免费且不限量。
- D1 Free：每天 5,000,000 行读取、100,000 行写入，合计 5 GB 存储。
- R2 Standard Free：每月 10 GB-month、1,000,000 次 Class A、10,000,000 次 Class B，互联网出站免费。
- Free 账号经 Worker 的请求体上限为 100 MB，因此 100 MiB 作业不穿过 Worker，使用 R2 直传。

以 36 人、单任务约 200 MB、任务在截止后仅于回收站保留 48 小时的规模估算，正常使用远低于这些免费额度；仍需在 Cloudflare 后台设置用量提醒并观察首周真实数据。

## 9. 当前状态与剩余阶段

`origin/main@d5679f6`（`v0.1.2`）已包含账号和角色授权、任务/回收站、提交与浏览器 ZIP 导出、学生管理、R2 可重试清理、“今日考勤”场次与点名、`测试`任务类型，以及密码策略、登录限速、文件名安全、会话续期和考勤 upsert 修复。`0009_assignment_test_kind.sql` 已于 2026-09-18 应用到远端 D1 并只读复核通过；生产部署仍需单独授权与验收。

2026-09-20 新增完成率台账：迁移 `0011_completion_ledger.sql` 已在生产与测试 D1 应用，生产 Worker 版本 `f9361cc0`。过期`练习`/`作业`按布置日期物化为日期块，Excel 在管理员浏览器生成（exceljs 懒加载）。

尚未完成的 V1 收尾包括：

1. 每周考勤 Excel；完成率 Excel 已实现，但列顺序按 `attendance_order` 排列，与模板原始列序不同。
2. 正式跨日期请假记录与每周考勤 Excel。
3. 审计日志查看/导出界面。
4. 按需求文档完成真实浏览器验收，包括 48 小时自动清理的持续验证。
5. 生产预览地址暴露面已于 2026-09-20 通过 `wrangler.jsonc` 的 `"preview_urls": false` 处置；测试环境使用独立的 `classdesk-test` Worker、D1、R2 和 `test.classdesk.date`，不与生产共享。

本节不构成 V1 全量完成声明；生产部署与真实数据验收仍需单独授权和核验。测试地址仅用于合成数据环境验收，不得导入真实学生资料。

## 10. 已中止腾讯云历史

腾讯云迁移已中止，仅保存在 `codex/archive/tencent-cloudbase-migration` 历史归档，不得合入 `main`。Cloudflare + `classdesk.date` 是现役方向；腾讯云或 Cloudflare 的云资源删除、变更和部署均须另行明确授权。WorkBuddy 的云端验收仅为外部交接证据，本次收口不构成云端独立验证或 V1 完成声明。

## 11. 已确认的总体选择

以下总体选择已于 2026-09-14 确认：

- 使用“一个 Worker + Static Assets + 一个 D1 + 一个 R2 + 一个 Cron”的最小架构。
- 前端使用 React/Vite/TypeScript。
- ZIP 和 Excel 在管理员浏览器生成。
- 当前基线继续补齐未完成 V1，不重建项目骨架。

## 官方依据

- [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/)
- [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/)
- [R2 pricing](https://developers.cloudflare.com/r2/pricing/)
- [R2 presigned URLs](https://developers.cloudflare.com/r2/api/s3/presigned-urls/)
- [R2 CORS](https://developers.cloudflare.com/r2/buckets/cors/)
