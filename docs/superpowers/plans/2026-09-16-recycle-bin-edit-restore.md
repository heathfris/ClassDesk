# 回收站编辑恢复 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让管理员从回收站编辑并保存任务时，一次完成任务恢复和详情更新。

**Architecture:** 前端复用现有 `edit(id)` 的详情加载与表单状态，不再调用独立恢复接口。后端允许未过期的回收站任务走现有 `PUT /api/assignments/:id`，并在同一更新中恢复为已发布、清除回收站期限及记录编辑审计日志。

**Tech Stack:** React、TypeScript、Cloudflare Workers、D1、Vitest。

## Global Constraints

- 仅管理员可编辑；学生不可访问任务编辑接口。
- 回收站任务超过 48 小时恢复期限后不得编辑或恢复。
- 不改变永久删除、R2 文件删除或既有提交保留逻辑。
- 不新增依赖，不提交、推送或部署。

---

### Task 1: 回收站任务的保存恢复接口

**Files:**
- Modify: `worker/assignments/routes.test.ts`
- Modify: `worker/assignments/routes.ts`

**Interfaces:**
- Consumes: `PUT /api/assignments/:id` 与 `AssignmentInput`。
- Produces: 回收站任务保存后返回 `status: "published"`，并清除 `trashedAt`、`recycleUntil`。

- [ ] **Step 1: 写失败测试**

在 `worker/assignments/routes.test.ts` 添加已发布任务被移入回收站后，通过 `PUT /api/assignments/assignment-1` 更新截止时间的测试；断言响应成功，更新 SQL 同时包含 `status = 'published'`、`trashed_at = NULL` 和 `recycle_until = NULL`。

- [ ] **Step 2: 运行测试确认失败**

Run: `npm test -- worker/assignments/routes.test.ts`

Expected: FAIL，当前接口返回“请先恢复任务再编辑”。

- [ ] **Step 3: 最小实现**

在 `updateAssignment` 中仅允许 `recycle_until` 晚于当前时间的回收站任务；更新 SQL 为恢复到 `published`、清空回收站字段，并保留原有字段、名单、提交到期时间和 `assignment.edit` 审计逻辑。

- [ ] **Step 4: 运行测试确认通过**

Run: `npm test -- worker/assignments/routes.test.ts`

Expected: PASS。

### Task 2: 回收站入口复用编辑表单

**Files:**
- Modify: `src/App.test.tsx`
- Modify: `src/Assignments.tsx`
- Modify: `docs/requirements.md`

**Interfaces:**
- Consumes: `edit(id)` 与 TaskLine 操作区。
- Produces: 回收站显示“编辑”；点击后复用既有表单，保存后由 Task 1 的接口恢复任务。

- [ ] **Step 1: 写失败测试**

在 `src/App.test.tsx` 的管理员任务场景中提供一条 `status: "trashed"` 任务；点击“回收站”后断言存在“编辑”且不存在“恢复”，点击“编辑”后断言表单显示该任务标题和“保存修改”。

- [ ] **Step 2: 运行测试确认失败**

Run: `npm test -- src/App.test.tsx`

Expected: FAIL，回收站当前只提供“恢复”。

- [ ] **Step 3: 最小实现**

将回收站操作从 `act(id, "restore")` 改为 `edit(id)`；删除不再使用的 `restore` 前端动作类型。更新需求文档，明确回收站编辑保存后恢复任务、取消不恢复。

- [ ] **Step 4: 验证**

Run: `npm test && npm run build && git diff --check`

Expected: 全部通过。
