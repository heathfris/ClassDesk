# ClassDesk Cloudflare / WorkBuddy 历史交接记录

> 历史证据，仅供追溯；现行开发入口以根目录 `HANDOFF.md`、`docs/requirements.md` 与 `docs/architecture.md` 为准。

- 文档状态：当前接手入口
- 整理日期：2026-09-15（Asia/Shanghai）
- 适用对象：接替当前会话、继续开发 ClassDesk 的 Codex 会话
- 当前目标：保留已完成的作业提交闭环，正式入口已切换为自有域名 `classdesk.date`（Cloudflare 托管，2026-09-16 完成）；后续继续 V1 剩余功能开发

> 先读本文件和根目录 `AGENTS.md`，再读最新 worktree 中的 `docs/requirements.md` 与 `docs/architecture.md`。不要默认在根目录 `main` 开发：最新代码位于下述现有 worktree。

## 1. 项目一句话说明

ClassDesk 是服务于潍坊学院 2023 级数字媒体技术班实训期间的单班级工作台，用于统一收作业、查看提交情况、考勤、请假、批量整理文件以及导出老师沿用的 Excel。

它不是通用 LMS，也不计划在 V1 中加入自动批改、消息催交、多班级或复杂 AI 功能。

## 2. 用户已确认的核心业务

### 人员和权限

- 全班管理 36 名学生，分为一组至六组。
- 一组至五组共 25 人，当前默认需要提交作业。
- 六组共 11 人，当前默认不需要提交作业，但仍需建立账号并保留在人员管理中。
- 学生查看和提交自己的任务。
- 组长额外查看本组成员的“已交、未交、提交时间”，不能查看或下载文件。
- 老师和班长管理任务、查看提交、下载文件、使用考勤等日常功能。
- 只有班长可以查看和导出完整操作日志。

### 作业

- 任务分为“练习”和“作业”。
- 管理端支持保存草稿、发布、编辑、移入回收站、恢复和手动永久删除。
- 任务有自定义名称和学生可见备注。
- 默认名称为“月.日练习/作业”；同日同类型重复时追加数字，例如 `9.15练习2`。
- 学生只提交一个 `.zip`、`.rar` 或 `.7z` 压缩包，单次最大 100 MiB。
- 截止前可以重新提交；新文件完整成功后才替换旧文件。
- 截止后不能首次提交或重新提交。
- 原文件名作为元数据保留，最终导出名由系统按任务、姓名和组别生成。
- 文件从任务截止起保留 7×24 小时，提交记录和日志永久保留。

### 导出目标

一个任务最终导出为外层 ZIP，结构示例：

```text
9.12练习/
├─ 一组/
│  ├─ 9.12-学生甲-练习.zip
│  └─ 9.12-学生乙-练习.7z
├─ 二组/
├─ 三组/
├─ 四组/
└─ 五组/
```

- 不解压学生上传的压缩包。
- 六组只有实际存在有效提交时才进入该任务的导出。
- 作业完成率表沿用 `23 数媒春-学术指标作业完成率.xlsx`。
- 考勤表沿用用户提供的旧表格式，不按平台组别重新排列。
- 真实模板和学生名单不得提交进 Git，处理前必须继续遵守脱敏和原文件只读规则。

完整 V1 需求以 `docs/requirements.md` 为准。注意：其中 Cloudflare 部署条款已经过时，腾讯云决策尚未同步，下一阶段必须先修订文档再改部署代码。

## 3. Git 和工作区现状

### 根目录

```text
D:\project_codex\260912_classdesk_flow_schoolwork
```

- 分支：`main`
- 当前提交：`25c620d feat: add assignment task management`
- 状态：本文件创建前工作区干净。
- `main` 尚未包含最新的提交上传、提交情况和 Cloudflare 运行修复。

### 最新功能所在 worktree

```text
D:\project_codex\260912_classdesk_flow_schoolwork\.worktrees\submissions
```

- 分支：`codex/submission-upload`
- 当前提交：`85cd6fc fix: support Cloudflare authentication runtime`
- 相对 `main`：领先 4 个提交，未合并。
- 本文件创建前工作区干净。
- 当前仓库没有配置 Git remote；此前只做了本地提交，没有 push。

最新的 4 个提交：

```text
85cd6fc fix: support Cloudflare authentication runtime
1555826 feat: add assignment submission management
362182b feat: add assignment notes and recycle bin
5e978a5 feat: add assignment submission workspace
```

接手会话如果继续实现，必须以 `codex/submission-upload` 当前提交为基线。不要从旧的 `main` 新建迁移分支，也不要在没有用户明确授权时合并、提交、推送或部署。

## 4. 当前已经实现的功能

### 基础和登录

- React、Vite、TypeScript 桌面网页。
- Cloudflare Worker API 和静态资源单体部署。
- 账号、学生、会话和追加式审计事件的 D1 表结构。
- 学号/邮箱加密码登录。
- 30 天会话、HttpOnly Cookie、退出登录、密码哈希和权限检查。
- PBKDF2 当前使用 100,000 次迭代，以兼容 Cloudflare Workers Web Crypto 的运行限制。
- 学生、组长、老师、班长按角色显示不同侧边栏。

### 任务管理

- 管理员创建草稿、编辑、发布任务。
- 练习/作业类型、布置日期、截止时间、任务名称、备注和应交名单。
- 发布时保存应交学生姓名和组别快照。
- 同日同类任务生成稳定数字后缀。
- 已截止任务显示“已发布”和“已截止”。
- 回收站、恢复、5 天保留以及手动永久删除入口。

### 学生提交

- 学生端按“练习”和“作业”显示当前任务与近 7 天截止记录。
- 前端检查 `.zip/.rar/.7z` 和 100 MiB 上限。
- 后端再次检查登录身份、应交资格、任务状态、截止时间、扩展名和大小。
- 浏览器通过短时效签名 PUT 地址直接上传 R2，文件内容不经过 Worker。
- 完成接口读取 R2 实际对象信息后才登记提交。
- 重新提交遵守“新文件成功后再替换旧文件”。
- 失败时保留旧提交；清理失败写入后续清理记录。
- 定时任务清理过期上传尝试、到期作业文件和待重试对象。

### 提交情况

- 组长可查看本组各任务的成员提交状态和提交时间。
- 老师和班长可按任务查看分组提交情况、文件名、大小和提交时间。
- 管理端和组长端均使用任务的最终展示名称，包括数字后缀。

## 5. 当前尚未实现

以下侧边栏项目可能已经显示“后续”，但不能当作可用功能：

- 单个文件的管理员下载入口。
- 按任务生成完整分组 ZIP 的批量导出。
- 作业完成率内置台账和 Excel 导出。
- 今日上午/下午考勤。
- 手动请假登记。
- 每周考勤 Excel 导出。
- 36 人学生管理和真实名单初始化。
- 班长操作日志页面及日志导出。
- ~~腾讯云部署适配~~（已中止：免费套餐浏览器直传 403 且无法配置安全来源，2026-09-16 改回 Cloudflare 自有域名方案；腾讯云 worktree 的未提交改动原地保留待用户处置）。
- AI/OCR 假条识别；它仍在 V1 之外。

## 6. 当前 Cloudflare 运行态

Cloudflare 版本暂时保留，迁移成功前不要删除资源。

- **正式入口（2026-09-16 起）：`https://classdesk.date`**——Worker 自定义域，中国大陆可直连（实测首页/健康接口约 1.7~2.1 秒，学生上传、重新提交、任务发布链路已在真实网络验收通过）。
- 域名在 Cloudflare Registrar 注册（首年 $4.18，续费 $5.18），DNS 与 SSL 由 Cloudflare 自动管理，无需 ICP 备案。
- 海外回退入口：`https://classdesk.heathfris-lab.workers.dev`（`*.workers.dev` 在中国大陆被整体阻断，仅海外可用）。
- R2 私有桶 `classdesk-submissions` 的 CORS 允许来源已同时包含新旧两个正式域名。

- 公网地址：`https://classdesk.heathfris-lab.workers.dev`
- 健康接口：`https://classdesk.heathfris-lab.workers.dev/api/health`
- 2026-09-15 19:08（北京时间）只读检查：HTTP 200，返回 `{"ok":true,"service":"classdesk"}`。
- D1 数据库：`classdesk`
- D1 ID：`83f93010-25c9-4682-87e4-bedea015f6c0`
- R2 私有桶：`classdesk-submissions`
- Worker：`classdesk`
- Cron：每小时执行一次清理。
- D1 迁移 `0001` 至 `0005` 已在远端执行。
- 远端只导入了虚构测试数据，没有导入真实学生名单。
- R2 已配置生产来源 CORS，Worker 已配置签名上传所需的密钥变量。
- 密钥值没有写入仓库，本文件也不记录任何 Token。

已经完成一次真实云端链路验收：虚构学生账号成功上传一个 3.2 KB 的 `.7z` 文件，R2 对象和 D1 提交记录均建立。此前也验证过 100 MiB 边界文件的本地页面行为。

## 7. 部署方案决策（2026-09-16 已定）

最终决策：**留在 Cloudflare，购买自有域名绑定 Worker 自定义域**，不再迁移腾讯云。

- 域名：`classdesk.date`，Cloudflare Registrar 注册，Visa 支付，首年 $4.18、续费 $5.18。
- 腾讯云路线已中止：CloudBase 免费体验套餐下浏览器直传预检 403，`CreateAuthDomain` 返回 `FreePackageDenied`，继续走需要付费升级或重构上传架构，性价比不如一年约 ¥37 的自有域名。
- 腾讯云曾实际推进过一轮：环境 `classdesk-v1`（上海/免费体验版）、PostgreSQL、云函数 `classdesk-api`、静态站点均已建成，登录/任务/发布链路已验证，唯一阻塞即上述上传 403。相关代码在 `.worktrees\tencent-cloudbase`（分支 `codex/tencent-cloudbase-migration`，基线 `85cd6fc`，约 759 行未提交改动），**原地保留，未 commit、未 push，待用户单独决定提交、合并或放弃**。
- 腾讯云环境 `classdesk-v1` 及其资源未删除，是否释放由用户之后单独授权。
- 无 ICP 备案：托管在 Cloudflare 境外边缘节点，不触发备案义务。

### 迁移验收结果（2026-09-16，全部通过）

- `classdesk.date` 能打开登录页并保持同源登录（本机直连实测 HTTP 200）。
- 虚构学生账号（手机真实网络）完成接收任务、上传压缩包、重新提交替换旧文件。
- 班长账号完成发布任务。
- R2 保持私有，CORS 仅允许新旧两个正式来源。
- Cloudflare 旧资源全部保留，`workers.dev` 作为海外回退入口。

## 8. 下一会话应该怎样开始

云端方案已定稿（见第 7 节），下一会话回到正常 V1 功能开发：

1. 读取根目录 `AGENTS.md`、本文件和最新 worktree 中的 `docs/requirements.md`、`docs/architecture.md`。
2. 检查两个 worktree 的 `git status`，确认用户改动没有被覆盖。
3. 以 `.worktrees/submissions`（分支 `codex/submission-upload`，提交 `85cd6fc`）为基线继续开发剩余 V1 功能（管理员单文件下载、批量 ZIP 导出、完成率 Excel、考勤、请假、学生管理、日志页面）。
4. 新功能部署后使用 `https://classdesk.date` 验收；`workers.dev` 地址仅用于海外回退。
5. 腾讯云 worktree 和云端环境保持原样，未经用户明确授权不删除、不提交、不合并。
6. 全班正式启用前，完成需求文档第 14 节的验收标准。

## 9. 本地运行与验证

在最新 worktree 中运行：

```powershell
Set-Location 'D:\project_codex\260912_classdesk_flow_schoolwork\.worktrees\submissions'
npm install
npm run db:migrate:local
npm run db:seed:local
npm run dev
```

虚构测试账号记录在 `dev/seed.sql` 顶部。它们只用于本地或临时验收，不是真实学生账号；不要把真实名单追加到该文件。

当前验证命令：

```powershell
npm test -- --reporter=dot
npm run build
git diff --check
```

2026-09-15 本次交接前复验结果：

- 10 个测试文件通过。
- 72 项测试通过。
- TypeScript 和 Vite 生产构建通过。
- 构建仅出现“检测到代理环境变量”的提示，没有测试或构建错误。

## 10. 安全与数据边界

- 不得提交真实姓名、学号、假条、考勤记录、学生作业、导出文件、数据库文件、Cookie、Token 或云服务密钥。
- 假条图片未来若接 AI，必须先向用户确认具体服务和数据流；AI 结果只作为待人工确认草稿。
- 任何部署、云资源创建、删除、付费、Git commit、push、合并或 PR 都需要用户明确授权。
- 用户说“提交”时要区分作业提交和 Git 提交；本地 Git commit 也不等于允许 push。
- Excel 必须复制模板生成新文件，不得覆盖用户原模板；生成后必须重新打开检查内容和格式。
- 腾讯云迁移完成后，也要先向用户汇报并获得确认，才能考虑删除 Cloudflare 资源。

## 11. 接手会话可直接使用的提示词

```text
请接手 ClassDesk 项目。先完整阅读：
1. D:\project_codex\260912_classdesk_flow_schoolwork\AGENTS.md
2. D:\project_codex\260912_classdesk_flow_schoolwork\HANDOFF.md
3. D:\project_codex\260912_classdesk_flow_schoolwork\.worktrees\submissions\docs\requirements.md
4. D:\project_codex\260912_classdesk_flow_schoolwork\.worktrees\submissions\docs\architecture.md

最新代码位于 .worktrees\submissions，分支是 codex/submission-upload，不要在旧 main 上继续开发。当前先进入腾讯云迁移准备阶段：核对 Git 状态和现有实现，指导我创建 CloudBase 免费/体验环境并取得环境 ID，然后先更新需求与架构文档。没有得到我的明确授权前，不要改业务代码、创建付费资源、提交 Git、推送、部署或删除现有 Cloudflare 资源。请用小白能看懂的中文逐步引导我。
```

## 12. 事实面状态

| 事实面 | 状态 | 说明 |
| --- | --- | --- |
| 代码 | verified-current | 已检查最新 worktree、分支、提交、关键入口和数据库迁移 |
| 运行态 | verified-current | Cloudflare 健康接口于 2026-09-15 返回 HTTP 200 |
| 文档 | changed-and-verified | 新增本接手入口；原需求和架构中的 Cloudflare 条款待下一阶段同步 |
| 规则 | verified-current | 根目录和最新 worktree 均有 `AGENTS.md`，继续受其约束 |
| 记忆 | out-of-scope | 本次不修改 Codex 长期记忆 |
| 工作区 | pending | 最新分支尚未合并到 `main`；保留两个 worktree 供复核和迁移 |
