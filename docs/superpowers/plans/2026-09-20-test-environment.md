# 方案:GitHub 测试分支 → 隔离测试环境(含预览地址关闭记录)

日期:2026-09-20
状态:第一部分已执行完成;第二部分已于 2026-09-20 实施(资源创建、迁移、播种、部署、
自定义域绑定均完成并通过验证),仅 GitHub Secrets 两项待用户创建 Cloudflare API Token 后补齐。

## 背景与目标

1. 生产 Worker `classdesk` 曾存在 42 个公开预览地址,与生产 D1/R2 共用绑定,无隔离。
2. 用户目标:每次把代码推送到 GitHub `test` 分支后,自动部署出一个**测试网址**;该网址与生产
   D1(`classdesk`)、R2(`classdesk-submissions`)**零共享**,界面上接近"空壳",可用于改动后的
   界面/功能预览,绝不触碰真实学生数据。

---

## 第一部分:关闭生产预览地址(已执行)

- 变更:`wrangler.jsonc` 顶层新增 `"preview_urls": false`(仅此一行,`git diff` 已核对)。
- 部署:`npm run build` + `npx wrangler deploy`,新版本 `1ca01db3-0994-4936-a76e-ca33693f1406`。
  v0.1.2 之后 worker/src 应用代码零变更(仅迁移 SQL 修正与文档),本次部署应用代码与线上一致。
- 验证证据:
  - `https://classdesk.date/login` 返回 200,登录页正常。
  - 抽样历史预览地址 `5268a863-classdesk.heathfris-lab.workers.dev` 返回 Cloudflare
    "There is nothing here yet" 空页,即预览地址已失效(设置作用于 Worker 级别,42 个地址同规则)。
  - 部署输出中不再生成新版本预览地址;workers.dev 回退入口正常返回登录页。
- 遗留:`wrangler.jsonc` 的这一行改动**尚未提交 Git**。它将随测试分支一并推送;
  是否同时合入 `main` 待用户后续授权。

---

## 第二部分:隔离测试环境方案(待授权)

### 架构

| 维度 | 生产 | 测试 |
|---|---|---|
| Worker | `classdesk` | `classdesk-test`(独立脚本) |
| D1 | `classdesk` | `classdesk-test`(新建,空库) |
| R2 | `classdesk-submissions` | `classdesk-test-submissions`(新建,空桶) |
| 入口 | `classdesk.date` | 见下方"访问地址" |
| Cron | `0 * * * *`(回收站清理) | 不配置(测试数据可随意丢弃) |
| 触发方式 | 手动、逐次授权部署 | push 到 `test` 分支自动部署 |

隔离是**物理性**的:绑定指向不同的 `database_id` 与桶名,测试环境在代码层面无法读写生产数据。
Cookie 为各域名独立,会话存于各自 D1,互不串扰。

### 访问地址(需用户选择)

- **方案 A(推荐):绑定自定义域 `test.classdesk.date`**。在你的 DNS zone 里新增一条子域记录并
  绑定到测试 Worker。中国大陆可直接访问(与 `classdesk.date` 同域,不走被阻断的 `workers.dev`)。
  代价:需要在 zone 里加一条新子域记录(不动任何现有记录)。
- **方案 B:仅用 workers.dev 地址** `classdesk-test.heathfris-lab.workers.dev`。零 DNS 改动,
  但本机已实测 `*.workers.dev` 在当前网络被阻断,你打开测试网址需要代理。

### 测试数据策略(需用户选择)

- **方案 1(推荐):播种合成数据**。部署后执行一次 `dev/seed.sql`(项目自带的合成测试数据,
  非真实学生资料)。可用合成账号登录,浏览各页面,验收界面改动。
- **方案 2:完全空库**。只有登录页可见,无账号可登录,最接近"空壳",但基本无法验证功能。

### CI 流程(`.github/workflows/deploy-test.yml`)

触发:`push` 到 `test` 分支(另支持 `workflow_dispatch` 手动触发)。

1. checkout → setup-node → `npm ci` → `npm run build`(tsc + vite,产出前端静态资源)
2. `npx wrangler d1 migrations apply classdesk-test --remote`(把 `migrations/` 全部迁移应用到测试库)
3. `npx wrangler deploy -c wrangler.test.jsonc`(部署 `classdesk-test` Worker)

每次 push 更新的是**同一个固定网址**(不是每次生成新地址);若以后想要"每次推送一个独立预览地址",
可在测试 Worker 上单独开启 preview_urls,与生产无关。

### 需要新建的云端资源与凭证

| # | 项目 | 说明 | 状态 |
|---|---|---|---|
| 1 | D1 数据库 `classdesk-test` | `aad4d9ff-2129-4ed8-a7b2-876b75cff7ea`;空库,已应用全部 9 个迁移并播种 | ✅ 已创建(2026-09-20) |
| 2 | R2 桶 `classdesk-test-submissions` | 空桶 | ✅ 已创建(2026-09-20) |
| 3 | Worker secrets ×3 | `R2_ACCOUNT_ID`、`R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY`(预签名上传用)。需在 Dashboard 新建一个仅限测试桶的 R2 API Token,再用 `wrangler secret put` 写入测试 Worker | ⏳ 待用户提供凭证 |
| 4 | GitHub Secrets | `CLOUDFLARE_API_TOKEN`(最小权限:Workers Scripts Edit、D1 Edit、R2 Edit、Account Read)+ `CLOUDFLARE_ACCOUNT_ID`。Token 需你在 Dashboard 创建;写入 GitHub 可由我用 `gh secret set` 完成(已确认 gh 已登录且具 repo/workflow 权限) | ⏳ 待用户提供 Token |
| 5 | 自定义域 `test.classdesk.date` | zone 新增子域,不动现有记录 | ✅ 已绑定(部署时自动创建) |

### 已获授权、将实施的部分(来自用户 2026-09-20 指示)

- 新建/推进本地 `test` 分支(现有 `test` 分支无独有提交,推进到 main 起点,不丢失任何内容)。
- 新增 `wrangler.test.jsonc` 与 `.github/workflows/deploy-test.yml`,连同 `wrangler.jsonc` 的
  `preview_urls: false` 一起推送到 GitHub `test` 分支。
- 触发首次部署并打开测试网址给用户验收。

### 明确不做的事

- 不改动生产 Worker、生产 D1、生产 R2、`classdesk.date` 的任何行为;测试部署是另一个独立脚本。
- 测试环境不导入任何真实学生资料;只允许 `dev/seed.sql` 合成数据。
- 生产部署维持现状:手动、逐次授权;CI 只作用于 `test` 分支。

### 验收标准

1. push 到 `test` 分支后 GitHub Actions 全绿。
2. 测试网址可打开登录页;播种后可用合成账号登录,界面数据均为合成数据。
3. 只读复核生产:生产 D1 行数不变、生产 Worker 版本仍为 `1ca01db3`、审计无新写入。
4. 42 个生产预览地址保持失效状态。

### 回滚

- 测试环境整体可弃置:`npx wrangler delete -c wrangler.test.jsonc` 删除测试 Worker;测试 D1/R2
  可保留或经你授权后删除。生产侧自始至终不受影响,无需回滚。

### 风险与备注

- `wrangler.test.jsonc` 含测试 `database_id`,不含任何密钥;API Token 只存在于 GitHub Secrets,
  不入库。推送内容为代码与配置,无真实数据,符合"不提交真实学生资料"规则。
- 测试库 48 小时自动清理 Cron 未配置,回收站数据会留存——测试数据本就可弃,无合规问题。
