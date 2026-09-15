# Student Direct-to-R2 Upload Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让应交学生在截止前上传或重新提交不超过 100 MiB 的 ZIP、RAR、7Z，文件从浏览器直传私有 R2，平台只登记最后一次成功提交。

**Architecture:** Worker 只签发 15 分钟有效的单对象 PUT URL，浏览器将原始 `File` 直接发送到 R2；完成接口用 R2 binding 核对对象大小，之后才在 D1 切换当前提交。过期票据、替换旧对象和删除失败均保留持久清理线索，由小时任务重试。

**Tech Stack:** React 19、Cloudflare Workers、D1、R2、`aws4fetch`、Vitest。

## Global Constraints

- 仅接受 `.zip`、`.rar`、`.7z`，扩展名不区分大小写；大小为 1..104857600 bytes。
- 仅发布任务中的有效应交学生能在截止前提交。
- 100 MiB 文件正文不得经过 Worker 请求体；R2 不公开读取。
- 新对象成功并完成 D1 切换前，旧当前提交必须保持有效。
- 学生只看自己的文件名、大小、提交时间和状态，不能预览或下载。
- 提交元数据和日志永久保留；文件按截止时间加七天清理。
- 不增加上传框架、队列、公开链接、解压、加密检测或批量导出。
- 不创建远程资源、不部署、不写真实数据；未获用户授权前不提交 Git。

---

### Task 1: 数据模型、签名配置与纯校验

**Files:** `migrations/0003_submissions.sql`、`worker/submissions/domain.ts`、对应测试、`wrangler.jsonc`、生成的 `worker-configuration.d.ts`、package manifest/lock。

**Deliverable:**

- `readUploadInput()` 校验名称、扩展名和 100 MiB 上限；`retentionEnd()` 计算截止加七天。
- `submission_uploads` 保存短期直传票据；`submissions` 保存唯一当前提交、逻辑删除和对象删除时间；`object_cleanup` 持久保存孤儿/替换对象的清理任务。
- 两个提交表对 assignment 使用 `ON DELETE RESTRICT`。
- R2 binding `SUBMISSIONS`、变量 `R2_BUCKET_NAME`、required secrets `R2_ACCOUNT_ID/R2_ACCESS_KEY_ID/R2_SECRET_ACCESS_KEY`；不保存值。
- 使用 `aws4fetch@^1.0.20`，并通过 `wrangler types` 生成 Env。

**TDD:** 先运行缺失实现的 RED；再覆盖大小下界/上界、名称、扩展名和保留时间。应用本地 migration、typegen、typecheck。

### Task 2: 鉴权签名、完成登记和可重试清理

**Files:** `worker/submissions/routes.ts`、对应测试、`worker/index.ts`、`worker/assignments/routes.ts`、相关聚焦测试。

**Deliverable:**

- `POST /api/assignments/:id/submission-uploads` 返回 `{ uploadId, uploadUrl, expiresAt }`；URL 仅允许对随机 key 执行 900 秒 PUT。
- 不存在接收文件正文的 Worker API。
- `POST /api/submission-uploads/:id/complete` 通过 R2 `head()` 校验大小，再原子登记提交和审计。
- D1 trigger 在写入瞬间再次验证发布状态、应交关系和截止时间，关闭资格竞态。
- 旧票据、旧当前对象、补偿删除失败都先留下持久 cleanup 记录，再删除 R2。
- 到期清理先在 D1 原子声明逻辑过期，随后删除 R2；与管理员延长截止时间按 D1 顺序决胜，不使用旧查询快照误删。
- 小时 scheduler 每类最多处理 100 条，并重试未完成的物理删除。
- 学生任务响应含 nullable submission 元数据；修改截止时间同步未被清理的 submission expiry。

**TDD:** 先删除旧 multipart 路径及测试，再写 signed URL、权限、错误大小、资格竞态、D1/R2 失败补偿、孤儿重试、过期竞态和响应元数据的 RED，最后运行聚焦套件和 typecheck。

### Task 3: 学生直传界面

**Files:** `src/Assignments.tsx`、对应测试、`src/styles.css`。

**Deliverable:**

- 原生 file input 接受三种压缩格式并做相同大小校验。
- 调用顺序：ClassDesk initiate JSON → R2 URL raw `File` PUT → ClassDesk complete。
- 上传时只锁定当前任务并显示 `正在上传…`；成功刷新元数据；失败保留旧提交。
- 无 FormData、全量内存读取、分片框架、预览或下载。

**TDD:** 先写 input、错误短路、三步目的地址/正文、重交、状态和无下载链接的 RED，再实现并运行 UI tests/typecheck。

### Task 4: 本地 R2 验收与整体验证

- 本地 D1/R2 及 synthetic accounts；绝不使用 `--remote`。
- 通过签名接口取得随机 key，用 `wrangler r2 object put --local` 放入真实 20 MiB 和 100 MiB 对象，再调用 complete 验证元数据与替换。
- 验证未完成票据不改变旧提交，非法扩展名和 100 MiB+1 在签名前失败，不存在 Worker 文件正文/下载入口。
- Windows 桌面浏览器检查选择、上传中、成功、错误和横向溢出。
- 真实浏览器直传签名与 CORS 留到部署阶段，用最终 Workers URL 和经授权的远程 R2 验证，不在本地伪造结论。
- 最终运行 tests、typecheck、build、diff check、status；删除二进制夹具、停止服务，不提交。
