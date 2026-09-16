# Tencent CloudBase Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将 `85cd6fc` 已实现的 ClassDesk 作业闭环迁移到腾讯云 CloudBase 免费体验环境，同时保留 Cloudflare 回退版本。

**Architecture:** React/Vite 页面保持不变；单个 Node.js HTTP 云函数承接 `/api/*`，CloudBase PostgreSQL 保存业务数据，CloudBase 云存储保存私有作业文件。先迁数据库基线，再替换运行入口和存储适配，最后才配置静态托管与 HTTP 网关。

**Tech Stack:** TypeScript、React 19、Vite 8、Vitest 5、CloudBase HTTP 云函数、CloudBase PostgreSQL 17、CloudBase 云存储。

## Global Constraints

- 基线分支为 `codex/submission-upload` 的 `85cd6fc`，不得从旧 `main` 重建。
- 环境为上海地域 `classdesk-v1`；不得在 Git 中保存 Token、API Key、数据库密码或真实学生数据。
- Cloudflare 版本在腾讯云真实浏览器验收前保持在线。
- 不购买套餐、不提交或推送 Git，除非用户另行明确授权。
- 作业文件保持私有，100 MiB 文件不经过 HTTP 后端正文。

---

### Task 1: PostgreSQL 基线

**Files:**
- Create: `cloudbase/migrations/0001_baseline.sql`
- Create: `cloudbase/migrations/0001_baseline.test.ts`

**Interfaces:**
- Consumes: 现有 `migrations/0001` 至 `0005` 的最终表、约束、索引和触发器语义。
- Produces: 可在空的 PostgreSQL `public` schema 一次执行的最终基线。

- [ ] 先写测试，要求基线包含 9 张业务表、JSONB、布尔类型、带时区时间、只增审计触发器和提交资格触发器，并排除 `PRAGMA`、`strftime`、`json_valid`、`RAISE(ABORT)`。
- [ ] 运行 `npm test -- cloudbase/migrations/0001_baseline.test.ts`，确认因文件不存在而失败。
- [ ] 编写最小 PostgreSQL 基线 SQL，将 SQLite 文本时间改为 `DATE`/`TIMESTAMPTZ`，真假整数改为 `BOOLEAN`，JSON 文本改为 `JSONB`。
- [ ] 重跑聚焦测试并执行 `git diff --check`。
- [ ] 用户在 SQL 编辑器执行基线后，用表清单查询确认 8 张表存在；不导入测试账号。

### Task 2: 数据访问和 HTTP 运行入口

**Files:**
- Create: `server/database.ts`
- Create: `server/database.test.ts`
- Create: `server/index.ts`
- Create: `server/index.test.ts`
- Modify: `worker/auth/*.ts`
- Modify: `worker/assignments/routes.ts`
- Modify: `worker/submissions/routes.ts`

**Interfaces:**
- Consumes: `cloudbase/migrations/0001_baseline.sql` 中的表和 PostgreSQL 函数。
- Produces: 保持现有 `/api/*` 请求与响应格式的 Node.js HTTP 处理器。

- [ ] 先写数据库端口与 HTTP 入口的失败测试，覆盖查询参数绑定、事务失败回滚、Cookie 和原路由响应。
- [ ] 用 CloudBase PostgreSQL SDK 的服务端能力实现最小数据库端口；多表原子操作使用 PostgreSQL 函数，不退化为非事务顺序写入。
- [ ] 用单个 HTTP 云函数包装现有路由，不引入微服务或第二套餐。
- [ ] 运行相关测试、类型检查和构建。

### Task 3: 私有文件直传

**Files:**
- Create: `server/storage.ts`
- Create: `server/storage.test.ts`
- Modify: `worker/submissions/routes.ts`
- Modify: `src/Assignments.tsx`

**Interfaces:**
- Consumes: 随机对象键、100 MiB 限制及现有 initiate/complete 状态机。
- Produces: 路径受限、短时效的 CloudBase 云存储上传授权和服务端对象 HEAD/删除能力。

- [ ] 先写失败测试，证明浏览器得不到永久密钥、凭证只能写一个随机键、完成接口使用云端实际大小。
- [ ] 用 CloudBase 云存储服务端和 Web SDK 替换 R2 签名实现，保持 API 形状不变。
- [ ] 验证重新提交失败仍保留旧文件，清理失败仍进入补偿队列。

### Task 4: 配置与真实验收

**Files:**
- Create: `cloudbaserc.json`
- Modify: `package.json`
- Modify: `vite.config.ts`
- Modify: `docs/architecture.md`

**Interfaces:**
- Consumes: 单个 HTTP 后端、静态构建目录和现有 CloudBase 环境。
- Produces: 可审查的本地配置及腾讯云默认域名验收记录。

- [ ] 配置一个 HTTP 云函数、一个定时触发器和静态托管目录；不写任何密钥值。
- [ ] 聚焦测试通过后运行完整测试、类型检查、生产构建和 `git diff --check`。
- [ ] 经用户确认后部署，使用虚构账号验证登录、上传、重新提交、提交情况和私有文件访问。
- [ ] 腾讯云验收完成后只汇报结果；Cloudflare 删除仍需新的明确授权。
