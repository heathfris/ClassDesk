# 作业下载、浏览器 ZIP 与回收站生命周期 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让老师/班长下载单份有效作业或在浏览器生成按组 ZIP，并使任务到期进入回收站、48 小时后删除关联 R2 文件。

**Architecture:** Worker 继续保存权限判断、对象读取、命名渲染和审计；R2 始终私有。浏览器取得受限导出清单后，以同源下载接口逐个读取对象，使用 `fflate` 的存储模式生成 ZIP，Worker 不聚合约 200 MB 文件。

**Tech Stack:** React 19、Cloudflare Workers、D1、私有 R2、Vitest、一个客户端依赖 `fflate`。

## Global Constraints

- 只接受和保留 `.zip`、`.rar`、`.7z`；单个对象不超过 100 MiB；不得处理真实学生或真实作业。
- `owner`、`teacher` 才有下载/导出权限；不得泄露 R2 `object_key`、上传签名或公开链接。
- ZIP 根目录固定为任务规范名；外层 ZIP 与组目录模板只允许 `{taskName}`、`{taskDate}`、`{taskType}`、`{sequence}`、`{groupName}`，不执行表达式。
- 不新增 D1 表、迁移、Cloudflare 资源、队列或服务端 ZIP；不改变临时上传票据和替换孤儿对象的清理规则。
- 到期任务和手动移入回收站均从移入时起保留 48 小时；永久删除保留软删除记录、快照和审计日志。

---

### Task 1: 回收站时钟与对象清理

**Files:**
- Modify: `worker/assignments/domain.ts`
- Modify: `worker/assignments/routes.ts`
- Modify: `worker/assignments/routes.test.ts`
- Modify: `worker/submissions/domain.ts`
- Modify: `worker/submissions/routes.ts`
- Modify: `worker/submissions/routes.test.ts`
- Modify: `worker/index.ts`

**Interfaces:**
- Produces: `cleanupExpiredAssignments(env: Env, now?: Date): Promise<void>`。
- Consumes: 既有 `cleanupExpiredSubmissions(env, now)`，只负责临时上传票据、替换孤儿对象和已逻辑删除提交的 R2 删除重试。

- [ ] **Step 1: 写失败测试**

在 `routes.test.ts` 增加固定时间用例：已发布且 `due_at <= now` 的任务被原子更新为 `trashed`，并写入 `trashed_at = now`、`recycle_until = now + 48h` 和 `assignment.expire` 审计；到期的回收站任务将其当前提交标记 `deleted_at`，随后删 R2。再覆盖 R2 删除失败后下轮重试。

- [ ] **Step 2: 先运行聚焦测试，确认失败**

Run: `npm test -- worker/assignments/routes.test.ts worker/submissions/routes.test.ts`

Expected: FAIL，因 `cleanupExpiredAssignments` 尚不存在，且旧测试仍期待 `due_at + 7 days` 自动删除提交。

- [ ] **Step 3: 最小实现**

将 `recycleUntil` 固定为移入时间加 48 小时：

```ts
export function recycleUntil(_dueAt: string, trashedAt: string): string {
  return new Date(new Date(trashedAt).getTime() + 48 * 60 * 60 * 1000).toISOString();
}
```

在 `worker/assignments/routes.ts` 增加 `cleanupExpiredAssignments`：每轮最多取 100 个到期已发布任务，使用 `WHERE status = 'published' AND due_at <= ? AND deleted_at IS NULL` 声明为回收站；再处理 `status = 'trashed' AND recycle_until <= ?` 的任务，先将任务和关联未删除 `submissions.deleted_at` 标记为当前时间并写审计。手动永久删除复用同一“逻辑删除 + 提交标记”路径；R2 删除失败仅留下现有 `object_deleted_at IS NULL` 重试线索。

删除 `retentionEnd` 的 7 天业务含义：新提交仍写入现有非空 `expires_at` 字段，但 `cleanupExpiredSubmissions` 不再按该字段逻辑过期当前提交；它仅清理上传票据、`object_cleanup` 和已被任务删除标记的对象。

将定时入口改为顺序执行，确保先完成任务状态迁移，再删除已经逻辑删除的对象：

```ts
scheduled(_controller, env, ctx) {
  ctx.waitUntil((async () => {
    await cleanupExpiredAssignments(env);
    await cleanupExpiredSubmissions(env);
  })());
}
```

- [ ] **Step 4: 运行聚焦测试**

Run: `npm test -- worker/assignments/domain.test.ts worker/assignments/routes.test.ts worker/submissions/domain.test.ts worker/submissions/routes.test.ts worker/index.test.ts`

Expected: PASS；覆盖到期入站、48 小时期满、手动永久删除、R2 失败重试、临时上传票据清理和“无 7 天当前提交自动删除”。

- [ ] **Step 5: 提交**

```bash
git add worker/assignments/domain.ts worker/assignments/routes.ts worker/assignments/routes.test.ts worker/submissions/domain.ts worker/submissions/routes.ts worker/submissions/routes.test.ts worker/index.ts worker/index.test.ts
git commit -m "feat: recycle expired assignments"
```

### Task 2: 受限的单文件下载与导出清单

**Files:**
- Modify: `worker/submissions/routes.ts`
- Modify: `worker/submissions/routes.test.ts`
- Modify: `worker/assignments/routes.ts`
- Modify: `worker/assignments/routes.test.ts`

**Interfaces:**
- Produces: `GET /api/submissions/:id/download` 与 `POST /api/assignments/:id/export-manifest`。
- Produces: `{ archiveFilename, rootDirectory, entries: [{ submissionId, groupDirectory, exportFilename }] }`，其中不含对象键。

- [ ] **Step 1: 写失败测试**

覆盖：未登录、学生、组长请求下载或导出清单得到 401/403；管理员下载有效当前提交得到 R2 流、`Content-Disposition: attachment` 和教师侧规范文件名；缺失对象/大小不符得到失败；回收站 48 小时内可导出，期满或逻辑删除后不可导出。导出清单仅含有效当前提交，按发布组别快照分组，排除空组和旧替换对象。

- [ ] **Step 2: 先运行失败测试**

Run: `npm test -- worker/submissions/routes.test.ts worker/assignments/routes.test.ts`

Expected: FAIL，路由返回 404，且清单结构不存在。

- [ ] **Step 3: 最小实现**

在 `worker/submissions/routes.ts` 为下载路由查询提交、任务和 `assignment_targets` 快照；只接受管理员、未逻辑删除提交及仍在正常/48 小时回收站保留期内的任务。验证 `head()` 的大小与 D1 相符后，以对象流返回，不返回对象键：

```ts
return new Response(object.body, {
  headers: {
    "content-type": "application/octet-stream",
    "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(exportFilename)}`,
  },
});
```

在 `worker/assignments/routes.ts` 添加 `POST /api/assignments/:id/export-manifest`。只在管理员身份、同源请求和有效任务条件下读取当前 `submissions`；服务端渲染模板并返回路径显示名。模板校验拒绝未知变量、控制字符、`/`、`\\`、空结果和不以 `.zip` 结尾的外层名。冲突文件名按出现顺序追加 `-2`、`-3`，不改原对象与元数据。

下载时记录 `submission.download`；浏览器完成 ZIP 前不记录 `assignment.export` 成功。

- [ ] **Step 4: 运行聚焦测试**

Run: `npm test -- worker/submissions/routes.test.ts worker/assignments/routes.test.ts`

Expected: PASS；响应不出现 `object_key`，权限、中文 RFC 5987 文件名、模板、快照、空组六、冲突名和失败分支均被断言。

- [ ] **Step 5: 提交**

```bash
git add worker/submissions/routes.ts worker/submissions/routes.test.ts worker/assignments/routes.ts worker/assignments/routes.test.ts
git commit -m "feat: add protected assignment downloads"
```

### Task 3: 管理员页面的单文件下载和浏览器 ZIP

**Files:**
- Modify: `package.json`
- Modify: `package-lock.json`
- Modify: `src/SubmissionStatus.tsx`
- Modify: `src/App.test.tsx`
- Modify: `src/styles.css`

**Interfaces:**
- Consumes: Task 2 的下载路由和导出清单。
- Produces: 单文件“下载”按钮与按任务导出 ZIP 的对话区；浏览器完成后才调用 `POST /api/assignments/:id/export-complete`（Task 4）。

- [ ] **Step 1: 写失败测试**

在 `src/App.test.tsx` 的管理员提交情况模拟中，断言已交学生出现“下载”按钮；点击后调用其同源下载地址。再断言管理员可输入两个默认模板、点击“导出 ZIP”，清单中的两组和中文规范名被交给 ZIP 写入器；任一读取失败时显示错误且不调用完成回写。

- [ ] **Step 2: 先运行失败测试**

Run: `npm test -- src/App.test.tsx`

Expected: FAIL，当前页面没有下载/导出控件。

- [ ] **Step 3: 只添加一个必要依赖并实现**

Run: `npm install fflate`

使用 `fflate` 的 `Zip` 与 `ZipPassThrough`，对每个 `fetch('/api/submissions/.../download')` 的 `ReadableStream` 分块写入 ZIP；不读取 R2 对象键、不二次压缩学生压缩包。ZIP 路径固定为：

```ts
`${manifest.rootDirectory}/${entry.groupDirectory}/${entry.exportFilename}`
```

收到所有读取流并 `zip.end()` 后，将输出 `Uint8Array[]` 组成 `Blob`，以 `<a download={manifest.archiveFilename}>` 保存。导出期间禁用按钮并显示进度；任一路径响应非 2xx、流读取失败或 ZIP 回调错误时清除进度、显示错误、不触发成功回写。

- [ ] **Step 4: 运行前端测试**

Run: `npm test -- src/App.test.tsx`

Expected: PASS；验证下载入口、模板默认值、流读取顺序、失败提示与未写成功审计。

- [ ] **Step 5: 提交**

```bash
git add package.json package-lock.json src/SubmissionStatus.tsx src/App.test.tsx src/styles.css
git commit -m "feat: export assignment archives in browser"
```

### Task 4: 仅在 ZIP 成功后写导出审计

**Files:**
- Modify: `worker/assignments/routes.ts`
- Modify: `worker/assignments/routes.test.ts`
- Modify: `src/SubmissionStatus.tsx`
- Modify: `src/App.test.tsx`

**Interfaces:**
- Produces: `POST /api/assignments/:id/export-complete`，请求体仅含 `archiveFilename`、`entryCount`；写 `assignment.export` 成功审计。

- [ ] **Step 1: 写失败测试**

断言只有同源管理员可回写；记录内容不包含对象键或下载 URL；前端 ZIP 失败时没有该请求，成功完成时恰好一次。

- [ ] **Step 2: 运行失败测试**

Run: `npm test -- worker/assignments/routes.test.ts src/App.test.tsx`

Expected: FAIL，因为完成回写路由不存在。

- [ ] **Step 3: 最小实现与复测**

在 assignment 路由的管理员分支解析 `{ archiveFilename, entryCount }`，限制文件名 255 字符、数量为正整数且不写入对象键；调用既有 `auditStatement`：

```ts
action: "assignment.export",
targetType: "assignment",
targetId: id,
result: "success",
metadata: { archiveFilename, entryCount },
```

前端仅在 ZIP `end()` 回调和浏览器保存链接创建之后调用该接口。

Run: `npm test -- worker/assignments/routes.test.ts src/App.test.tsx`

Expected: PASS。

- [ ] **Step 4: 提交**

```bash
git add worker/assignments/routes.ts worker/assignments/routes.test.ts src/SubmissionStatus.tsx src/App.test.tsx
git commit -m "feat: audit completed assignment exports"
```

### Task 5: 集成验证与交接

**Files:**
- Modify: `HANDOFF.md`

- [ ] **Step 1: 运行项目验证**

Run: `npm test`

Expected: PASS，包含新聚焦测试和既有测试。

Run: `npm run typecheck`

Expected: exit 0。

Run: `npm run build`

Expected: exit 0。

Run: `git diff --check`

Expected: 无输出、exit 0。

- [ ] **Step 2: 人工合成文件验收**

使用现有虚构账户和内存 R2：下载单个 `.zip`、`.rar`、`.7z`；生成含中文根目录、组目录和文件名的 ZIP；重新打开 ZIP，确认无空组六、无替换旧对象、无对象键泄露。不要使用真实学生、真实作业或远程 Cloudflare。

- [ ] **Step 3: 写交接摘要并提交**

在 `HANDOFF.md` 写入不超过 30 行的阶段摘要：分支/提交、修改文件、验证结果、尚未执行的真实浏览器和云端验收、已知的浏览器内存上限风险。

```bash
git add HANDOFF.md
git commit -m "docs: hand off assignment export verification"
```
