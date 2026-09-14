# ClassDesk V1 技术架构

- 状态：已确认
- 确认日期：2026-09-14
- 业务基线：`docs/requirements.md`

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

Cron Trigger ──→ Worker 清理到期作业文件
```

V1 只有一个可部署应用、一个 D1 数据库和一个 R2 存储桶。没有传统服务器、Pages、PocketBase、KV、Durable Objects、Queues 或自建备份服务。

## 2. 技术选择

| 部分 | 选择 | 原因 |
| --- | --- | --- |
| 语言 | TypeScript | 前端、Worker 和共享契约使用同一种语言 |
| 页面 | React + Vite | 页面状态和角色界面较多；使用 Cloudflare 官方 Vite 集成 |
| 托管 | Workers Static Assets | Cloudflare 当前推荐的新建全栈应用方式，页面与 API 一次部署 |
| API | 单个 Cloudflare Worker | 规模只有一个班级，不拆微服务 |
| 数据库 | Cloudflare D1 | 适合账号、任务、考勤、日志等关系数据 |
| 文件 | Cloudflare R2 Standard | 私有保存作业压缩包，免费出站流量；7 天文件不使用有最低存储周期的 Infrequent Access |
| 定时任务 | 一个 Cron Trigger | 定期清理到期文件和过期上传尝试 |
| 会话 | D1 会话表 + HttpOnly Cookie | 支持学号登录、30 天滚动登录和主动失效 |
| 密码 | Worker Web Crypto PBKDF2 | 不保存明文密码；参数在实现前通过安全测试固定 |
| 作业 ZIP | 管理员浏览器流式生成 | 已上传文件本身是压缩包，不在服务器重复打包和暂存 |
| Excel | 管理员浏览器基于模板副本生成 | 避免 Worker 免费 CPU 限制；原模板不改写，生成后做真实文件检查 |

Excel 和 ZIP 的具体库只在最小原型验证“中文路径、样式保留、约 200 MB”后确定，避免先引入不能满足模板要求的依赖。

## 3. 为什么不用 Pages

Cloudflare 当前建议新项目使用 Workers Static Assets。静态页面可直接免费响应，`/api/*` 才进入 Worker；部署后使用 `*.workers.dev` 免费地址。一个应用即可共享同源 Cookie，减少跨域和两套部署配置。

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
- R2 只允许正式网页来源通过 CORS 使用上传地址。
- 新文件确认失败时，旧提交保持不变。
- 数据库已切换但旧对象删除失败时记录清理任务，不让学生变回“未提交”。

## 5. 下载和导出

- 单个文件下载由 Worker 校验老师或班长身份后，从私有 R2 流式返回。
- 批量下载由浏览器取得每个当前有效提交，并按需求中的目录结构流式写入外层 ZIP。
- 压缩模式使用“存储”，不再次压缩 `.zip`、`.rar`、`.7z`。
- Excel 页面读取业务 JSON 和只读模板副本，在浏览器生成新文件。
- 两类 Excel 生成后都必须用真实模板执行自动结构检查和人工打开检查。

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

以下为 2026-09-13 查阅 Cloudflare 官方文档得到的当前值，上线前必须再次核对：

- Workers Free：每天 100,000 次动态请求、每次 10 ms CPU、128 MB 内存、最多 5 个 Cron Trigger。
- Workers Static Assets：静态资源请求免费且不限量。
- D1 Free：每天 5,000,000 行读取、100,000 行写入，合计 5 GB 存储。
- R2 Standard Free：每月 10 GB-month、1,000,000 次 Class A、10,000,000 次 Class B，互联网出站免费。
- Free 账号经 Worker 的请求体上限为 100 MB，因此 100 MiB 作业不穿过 Worker，使用 R2 直传。

以 36 人、单任务约 200 MB、文件只保留 7 天的规模估算，正常使用远低于这些免费额度；仍需在 Cloudflare 后台设置用量提醒并观察首周真实数据。

## 9. 开发阶段

1. **基线**：确认本提案，提交需求和架构文档。
2. **基础骨架**：创建本地项目、测试环境、D1 迁移、账号和权限。
3. **作业最小闭环**：发布一个任务，一名测试学生上传、重新提交，管理员下载。
4. **考勤最小闭环**：完成一个场次、登记一次请假、重新导出。
5. **全功能 V1**：批量 ZIP、两类 Excel、回收站、日志和定时清理。
6. **本地验收**：使用脱敏账号和不同大小测试文件完成全部验收项。
7. **Cloudflare 试部署**：经用户授权后创建最少资源并部署到 `workers.dev`。
8. **小范围试用**：先让 5 名学生和老师试用，再决定是否全班切换为唯一入口。

每一阶段通过自己的验收后再进入下一阶段，不同时铺开全部功能。

## 10. 已确认的总体选择

以下总体选择已于 2026-09-14 确认：

- 使用“一个 Worker + Static Assets + 一个 D1 + 一个 R2 + 一个 Cron”的最小架构。
- 前端使用 React/Vite/TypeScript。
- ZIP 和 Excel 在管理员浏览器生成。
- 第一段代码只做项目骨架、账号和权限，不立即开发全部作业与考勤功能。

## 官方依据

- [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/)
- [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
- [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/)
- [R2 pricing](https://developers.cloudflare.com/r2/pricing/)
- [R2 presigned URLs](https://developers.cloudflare.com/r2/api/s3/presigned-urls/)
- [R2 CORS](https://developers.cloudflare.com/r2/buckets/cors/)
