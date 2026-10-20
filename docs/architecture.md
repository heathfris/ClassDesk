# ClassDesk V1 技术架构

- 状态：已确认
- 确认日期：2026-09-14
- 业务基线：`docs/requirements.md`
- 当前版本：`v0.3.6`，新增学生完成详情与历史台账补齐；保留考勤码／定位签到、200 MiB 上传与回收站 36 小时；实际发布阶段、主线提交与两端运行回执见 `HANDOFF.md`。

### v0.3.1 考勤截止归档

鉴权后的考勤查看、保存、导出及学生签到入口检查已截止的开放定位场次，现有每小时 Cron 兜底。D1 条件更新和仅实际更新时写入的系统审计在同批执行，完成时间记为截止时间；重复或并发归档不重复写审计。归档不修改学生结果、不生成额外文件、不删除历史，已完成场次仍可补改及导出，保存不会重新打开。没有截止时间的手动点名不自动完成；无需新迁移、资源或定时配置。

### v0.3.0 反馈处理

原始反馈留在站点最近 50 条记录并发管理员邮箱；独立 `feedback_triage` 保存脱敏任务。Queue 消息只含匿名编号和阶段，D1 是状态依据：无效不创建、具体故障自动创建、建议/含糊问题候选确认、重复关联已有 Issue。GLM 一次产出分类和具体草稿，候选确认复用草稿而不重复调用。正文标明尚未复现，不编造根因。

正式 Queue `classdesk-feedback` 对应正式仓库 `heathfris/ClassDesk`；TEST Queue `classdesk-feedback-test` 对应 `heathfris/ClassDesk-feedback-test`。各批次一条、等待 0、最大并发 2。状态条件领取与租约保护重复消息，小时 Cron 最多补投 20 处理任务和 20 通知。明确 GitHub 4xx 拒绝有限重试；网络/响应损坏/落库失败等不确定创建只查询匿名标记，不重发 POST。预算每日 20 次 GLM、每月 2M token，暂停不阻塞已确认创建与通知。

API 创建添加 `feedback` 来源标签，以及 `bug` 或 `enhancement` 分类；人工 Issues 使用 `.github/ISSUE_TEMPLATE` 的故障/改进表单。接口字段、权限、脱敏与确认签名见反馈接线文档；不会把 GitHub Token、GLM Key 或原始账号资料传到前端。

模型输出的“待补充信息”也经过过滤，不能要求提供密码、Cookie、Token、密钥或身份资料；新解析和旧已保存候选渲染均执行，保留非敏感的复现诊断。

## 1. 最小架构

### 学生完成详情（2026-10-13 v0.3.6）

TEST 经明确授权可使用独立 student_completion_snapshot 数据快照，保留原测试业务表；快照只用于本页显示，记录复制时间、不自动同步，预览另存已脱敏副本。正式环境不读取该表，空建表模板不属于生产迁移。

正式接口只读现有任务及 `source=import` 历史台账，`history.ts` 补齐没有真实任务的日期／类型。历史来源 `source: ledger`、状态 `historical`，勾选用 `ledgerSubmitted` 布尔值，真实发布／截止／提交时间均 null。`null` 标记与 ledger_blank_from 排除应交，空白未交；只补有有效历史勾选证据的日期／类型，排除已知测试身份。历史计入分类份数和名单，按布置／台账日期查看人数／份数／完成率；实际提交日、发布日期图排除历史。首次显示历史时默认包含历史曾应交学生和全部记录。接口不物化台账、不写业务表或读取作业文件；TEST 快照及预览脱敏副本沿用。

`GET /api/student-completion` 复用会话与 owner／teacher 鉴权，执行四次业务 SELECT（含历史台账），返回必要学生身份、已发布任务／历史记录、应交范围、最后成功提交及任务状态；响应 `private, no-store`。包含逻辑删除的任务及提交，排除五个本地种子学生及五个已核实测试组长，无有效目标的任务不展示；不按姓名、停用状态或任务类型推断合成身份，不读取审计或文件内容，不调用清理。任务和个人明细按实际发布时间（历史用记录日期）倒序。新 GET 显式加入预览白名单，沿用服务端脱敏；没有新迁移、依赖、云资源或配置。

`src/completionStatistics.ts` 纯函数根据筛选范围计算分类份数、人数去重和北京时间每日结果。React 页面提供个人与任务名单，SVG 使用交互分组及可键盘选择日期点；折线、柱状和面积共用统计数据，手机表格和图表在自身容器内横向滚动。图表最多 366 天，拒绝非法日期和倒序范围。任务当前默认应交状态控制人员展示，历史分母使用发布快照；任务截止或回收／删除后不再归为可提交。正在进行任务显示当前结果，结束后显示最终结果。最后提交日期分布会随重交改变，不恢复历史上传活动。

### 只读预览账号（正式与 TEST 已发布）

迁移 `0017_preview_account.sql` 仅新增保留 ID `classdesk-preview` 的合成 owner 账号，复用 PBKDF2 和现有会话，认证响应返回 `readOnly: true`。Worker 入口在业务路由前拦截，GET 使用明确白名单，其他请求除登录/退出外均拒绝；新 API 默认不开放预览。前端隐藏写入和下载入口，不能替代服务端鉴权。

账号保留 `is_active=0`，只有新版认证代码显式接纳该保留 ID。先迁移后部署或回滚旧 Worker 时，旧版认证仍拒绝该账号及会话，不会授予普通 owner 权限。不得手动启用预览账号，也不放宽其他停用账号。

JSON 返回前统一脱敏当前姓名/学号、历史目标姓名及文本中的已知身份；内部 ID 使用唯一考勤序号生成预览代号，保留台账列和标记关联，不提供可用于验证学号猜测的哈希。备注和文件元数据隐藏，响应为 `private, no-store`。任务 GET 清理、考勤自动完成、台账物化对预览跳过；普通账号和 Cron 不变。同一请求共享认证结果，避免守卫与路由重复查询会话。

```text
Windows / macOS 浏览器
        │
        ├─ 页面与业务 API ────────────┐
        │                              ▼
        │                    Cloudflare Worker
        │                    ├─ Static Assets：React 页面
        │                    ├─ D1：账号和业务记录
        │                    ├─ R2 Binding：私有文件读取/删除
        │                    └─ 反馈 Queue：筛查 → 创建 → 通知
        │
        └─ 短时效上传地址 ───────────→ R2 私有存储桶

Cron Trigger ──→ Worker 清理到期任务文件、物化台账并批量补投未完成反馈
反馈 Queue ──→ 同一 Worker 消费者 ──→ GLM / GitHub Issues / 管理员邮箱
```

生产使用一个可部署应用、一个 D1 数据库、一个私有 R2 存储桶和一个反馈 Queue；TEST 使用独立的同类资源，不复制业务数据。没有传统服务器、Pages、PocketBase、KV、Durable Objects 或自建备份服务。

## 2. 技术选择

| 部分 | 选择 | 原因 |
| --- | --- | --- |
| 语言 | TypeScript | 前端、Worker 和共享契约使用同一种语言 |
| 页面 | React + Vite | 页面状态和角色界面较多；使用 Cloudflare 官方 Vite 集成 |
| 托管 | Workers Static Assets | Cloudflare 当前推荐的新建全栈应用方式，页面与 API 一次部署 |
| API | 单个 Cloudflare Worker | 规模只有一个班级，不拆微服务 |
| 数据库 | Cloudflare D1 | 适合账号、任务、考勤、日志等关系数据 |
| 文件 | Cloudflare R2 Standard | 私有保存作业压缩包，免费出站流量；回收站仅保留 36 小时，不使用有最低存储周期的 Infrequent Access |
| 定时任务 | 一个 Cron Trigger | 将截止任务移入回收站、清理自实际移入起满 36 小时的任务及关联文件，并清理过期上传尝试 |
| 反馈处理 | D1 状态 + Cloudflare Queues | 持久化后入队，筛查/创建/通知分阶段；小时 Cron 批量补偿，不再限制每小时一条 |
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
  → 浏览器先检查扩展名和 200 MiB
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
- 文件实际清理以任务的 `recycle_until` 为准，即实际移入回收站后 36 小时；上传时记录的 `expires_at` 不得使文件早于回收站到期被删除。小时 Cron 删除成功后记录 `object_deleted_at`，失败延后一小时重试。
- 200 MiB 数据库约束由新增 `0016_submission_upload_limit.sql` 放宽；迁移保留所有既有字段、保留时间、索引和资格校验触发器，不重跑旧迁移。2026-10-10 正式与 TEST 均已应用该迁移；实际代码部署阶段见 `HANDOFF.md`，已有回收站到期时间保持原值。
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
- 手动点名与定位签到共用 `attendance_sessions` 和 `attendance_records`；场次模式区分两种流程，签到模式新增地点名称、发布窗口、中心坐标和固定 75 米半径。管理员地图选点坐标先从高德 GCJ-02 转回 WGS-84，再与浏览器定位坐标比较。
- 学生定位最多取样 15 秒，按报告精度选最佳位置；最佳位置精度不超过 25 米且在范围内时提前结束，否则截止时提交精度不超过 150 米的最佳位置。学生任务接口返回本场中心，前后端共用 `shared/checkInDistance.ts` 的球面距离计算；客户端仅决定取样时机，服务端使用数据库中心最终判断。临时定位错误继续等待，权限拒绝/取消立即停止，计时器与定位监听均清理；不持久化学生坐标。
- 学生通过登录会话识别本人；浏览器坐标仅在请求中用于 Worker 距离计算，不持久化。记录保存来源、服务器签到时间和精度等级；管理员修改仍写现有审计事件。
- 管理员打开考勤页不得自动创建场次；由管理员明确创建手动点名或发布定位签到任务，避免既有自动点名流程抢占唯一的日期/时段场次。
- 为兼容升级时旧前端已自动创建的场次，开放且没有 `attendance.record.update` 审计事件的旧手动场次可安全转换为定位签到；有人工修改或已完成的场次不转换。
- 管理员配置定位签到时加载高德 Web 端 JS API；Key 按网站来源限制，安全码放在 Worker Secret，仅同域 Worker 代理限定的地理编码 API。地图瓦片由浏览器直接向高德请求；学生签到页不加载地图。遵循[高德 JS API 安全密钥说明](https://lbs.amap.com/api/javascript-api-v2/guide/abc/jscode)和[地理编码说明](https://lbs.amap.com/api/javascript-api-v2/guide/services/geocoder)。
- 地图配置只在管理员打开地图组件时读取一次；显式地点搜索才经过 Worker 代理，不做客户端轮询，不新增 Cloudflare 产品或 Cron。
- 周末场次不自动创建，由管理员手动创建；本模块不新增 Cron、R2 或其他 Cloudflare 产品。

### 考勤码模式（2026-10-13 正式与隔离 TEST 已发布）

`0018_attendance_code.sql` 在保留旧列与记录的前提下重建两个 CHECK 受限的考勤表，允许 `mode = 'code'` 和 `checkin_source = 'code'`；场次新增 `checkin_code`。恢复原有索引、日期时段唯一性、外键及级联删除，不修改旧迁移。服务端使用 Web Crypto 随机生成 10–99 数字，发布保存后保持固定；并发首次发布通过唯一约束和条件插入只创建一份场次、名单与审计。

复用现有管理员发布和学生任务/签到 API。学生任务返回 `mode`，考勤码 POST 只提交 `{ code: "42" }`，不读位置或加载地图；定位模式仍由服务端数据库坐标校验。成功记录服务器时间、来源 code 和空精度；条件写入复查开放窗口、已人工处理状态及限速锁，成功审计依赖实际 changes()，并发与重复请求不重复写记录。

`attendance_code_attempts` 按场次/学生保存错误窗口和锁定时间，通过 SQL 原子累加实施“60 秒内 5 次错误，暂停 60 秒”。使用复合外键绑定考勤记录，随管理员删除该场次正常级联清理，不新增清理任务、云资源或定时网络请求。考勤截止归档扩展到 geolocation/code，手动点名无截止时间时保持原流程。

码值仅进入真实管理员场次响应，学生列表和 Excel 数据不提供。预览管理员响应在路由层省略码字段，通用预览脱敏再次移除 camelCase/snake_case 码字段；审计不记录码值，考勤响应为 private, no-store。管理员页面以原生 radio 选择两种模式，共享时间配置，发布后展示大号码卡；学生使用支持数字键盘和 Enter 的单输入框，错误就近提示，成功后隐藏表单。

签到行为在本地合成数据与真实内存 SQLite 验证，用户完成 TEST 功能测试后授权 v0.3.4 三端同步。正式与 TEST 已应用 0018 并部署，线上脚本与发布构建一致，正式迁移前后旧记录聚合及外键正常。不把本地行为验证和用户 TEST 测试视为全班正式验收；实际发布回执及验证边界见 HANDOFF.md 最新章节。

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

以下为 2026-09-28 按 Cloudflare 官方限制页复核的 Workers Free/D1 Free 额度；实际账户余量仍须从 Dashboard 查看：

- Workers Free：每天 100,000 次动态请求、每次 10 ms CPU、128 MB 内存、最多 5 个 Cron Trigger。
- Workers Static Assets：静态资源请求免费且不限量。
- D1 Free：每天 5,000,000 行读取、100,000 行写入，账户总存储 5 GB。自 2026-09-01 起，超出每日 D1 读取或写入额度后查询会失败，额度于 UTC 午夜重置。
- R2 Standard Free：每月 10 GB-month、1,000,000 次 Class A、10,000,000 次 Class B，互联网出站免费。
- Free 账号经 Worker 的请求体上限为 100 MB，因此 200 MiB 作业不穿过 Worker，使用 R2 直传。
- 定位签到复用上述 Worker + D1；每次学生主动签到才发一个写请求，不轮询。管理员地图配置页按需加载高德 JS API；每次显式地点搜索产生一次同域 Worker 代理请求，地图瓦片不经 Worker。浏览器页面打开时至多读取当前签到任务。
- 官方限制：[Workers Free](https://developers.cloudflare.com/workers/platform/limits/)；[D1 定价与额度](https://developers.cloudflare.com/d1/platform/pricing/)；[D1 免费额度执行说明](https://developers.cloudflare.com/changelog/post/2026-09-01-d1-free-tier-limit-enforcement/)。

上传上限不代表实际占用；R2 标准存储按账期内每日存储峰值计算 GB-month。估算时须计入截止前保存时间、回收站的 36 小时和同时留存的任务数量，不能只凭人数和单文件上限保证免费。

## 9. 当前状态与剩余阶段

`v0.3.2` 的更新公告随前端静态资源发布，内容在 `src/ReleaseNotes.tsx` 中维护；以版本号标识最新公告。已读记录使用当前浏览器的 `classdesk:release-notes:{accountId}`，不写 D1、不新增接口或轮询；存储不可用时仍允许查看，当前页面清除蓝点。入口仅登录后显示，弹窗使用原生 dialog。

`origin/main@836a29a`（`v0.1.2`）已包含账号和角色授权、任务/回收站、提交与浏览器 ZIP 导出、学生管理、R2 可重试清理、“今日考勤”场次与点名、`测试`任务类型，以及密码策略、登录限速、文件名安全、会话续期和考勤 upsert 修复。`0009_assignment_test_kind.sql` 已于 2026-09-18 应用到远端 D1 并只读复核通过；生产部署仍需单独授权与验收。

2026-09-20 新增完成率台账：迁移 `0011_completion_ledger.sql` 已在生产与测试 D1 应用，生产 Worker 版本 `f9361cc0`。过期`练习`/`作业`按布置日期物化为日期块，Excel 在管理员浏览器生成（exceljs 懒加载）。

尚未完成的 V1 收尾包括：

1. 每周考勤 Excel；完成率 Excel 已实现，但列顺序按 `attendance_order` 排列，与模板原始列序不同。
2. 正式跨日期请假记录与每周考勤 Excel。
3. 审计日志查看/导出界面。
4. 按需求文档完成真实浏览器验收，包括回收站 36 小时自动清理的持续验证。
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


## 2026-10-06 主线合入与环境边界

本次将隔离测试中实现的功能代码、考勤模板格式和默认地点配置合入主线。Git 合并不迁移测试 D1/R2 内容：各环境在运行时读取自己的账号、学生、作业、考勤和反馈记录。模板格式没有姓名、学号或签到结果；共享默认地点为天一楼 WGS-84 36.714280 / 119.177591，签到半径 75 米、允许定位误差 150 米。

PR / main GitHub CI 仅安装依赖、运行测试和构建，不使用 Cloudflare secrets、不导入测试 seed、不部署。但 Cloudflare Dashboard 另配置了 Workers Builds：生产分支 `main`，构建 `npm run build`，部署 `npx wrangler deploy`，非生产分支使用 `npx wrangler versions upload`。因此合并 main 会自动触发生产部署。只读核查确认生产尚无 0012–0014 迁移和高德/邮件 secrets，必须先获得生产上线授权并完成这些结构与配置步骤，再合并；不得复制测试数据库或附件。


生产上线授权后的状态：0012–0014 已在正式 D1 应用，正式 Worker 的高德/邮件 secrets 已独立配置并保留原 R2 secrets。没有迁入测试记录、附件、seed 或数据库；主分支构建继续使用正式 D1 / R2 绑定。普通 secret 接口受未部署版本限制，改用版本密钥 API 暂存并部署配置版本后，再合并主线。


## 教师 AI 办事入口

worker/teacher-ai独立接入/api/teacher-ai，src/teacher-ai/UnifiedTeacherAI统一需求、补参、进度、确认、下载及结果。LangChain.js接既有GLM；LangGraph.js复用查询分析/操作规划两个专业，不新增通用工作流平台。graph.ts显式初始化真实AsyncLocalStorage；独立TEST启用nodejs_compat，生产配置不变。

security.ts按精确owner和会话归属校验，未知私密输入整句拒绝；模型和检查点仅保留受控公开投影。daily-data和business复用已有考勤、作业、学生与台账服务；查询口径区分任务快照/真实提交/历史台账。模型只提意图，服务端固定对象、规范截止时间及参数版本。workflow-proposal每工具读取D1并校验版本，workflow-planning有限校验明确请求的完整性；检索数据不能成为系统指令。

0019/0020/0021仅追加AI状态、私密表单、确认栅栏、审计、检查点/pending writes、会话、导出卡和工作流步骤，不播种身份或改写业务表。D1 batch将确认/登录会话/目标指纹栅栏、原业务SQL、唯一commit和审计原子提交，完成后靠回执恢复；未确认操作不能改业务。已提交步骤不重放，失败/未知可见并回查。

新助理独立计量，不使用反馈每日20次/月2M token配额；每任务8轮/120秒/同账号1个主动执行。TEACHER_AI_OWNER_ID缺失拒绝全部AI请求，TEST白名单使用已核实账号的Worker Secret，现有GLM_API_KEY复用，不向客户端下发。普通班务与反馈保持独立。发布边界见docs/teacher-ai-test-release.md。


### 创建／发布对话接入（2026-10-20，本地）

workflow新增assignment_create与assignment_publish。模型工具分别仅空参数与草稿代号，私密参数仅D1表单／已授权页面接收，不进模型或图检查点。任务原prepare／confirm及业务事务服务执行，每阶段独立提交；发布由已确认创建审计核实来源，在发布workflow自己的保留步骤5绑定草稿源workflow，无新表。复用ParameterFields／ConfirmationCard；统一界面增加历史列表，拒绝用持久outcome区别底层兼容cancelled。旧入口API保留，移除其统一页面链接。详细验证与未验收范围见docs/teacher-ai-create-chat.md。
