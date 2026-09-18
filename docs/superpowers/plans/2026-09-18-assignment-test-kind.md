# 测试任务类型 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在现有任务生命周期中新增 `测试` 类型，并让管理员、学生和组长看见正确的测试任务与提交情况。

**Architecture:** 复用现有任务 API、`AssignmentKind` 和任务组件。D1 迁移扩展 `assignments.kind` 约束；前端只新增第三种类型入口与筛选，不创建测试专属模型。

**Tech Stack:** TypeScript、React、Vitest、Cloudflare Worker、Cloudflare D1。

## Global Constraints

- 不新增依赖、角色、Cloudflare 产品、评分、Excel 或测试专属导出。
- 保留已有练习/作业、历史任务、提交、快照和 ZIP 规则。
- 先写失败测试，再写最小实现；不用真实学生资料或远程数据库做测试。
- 远程 D1 迁移与部署需要在合并后单独授权。

---

### Task 1: 共享任务类型与 D1 约束

**Files:**

- Create: `migrations/0009_assignment_test_kind.sql`
- Modify: `worker/assignments/domain.ts`
- Modify: `worker/assignments/domain.test.ts`
- Modify: `docs/requirements.md`
- Modify: `docs/architecture.md`

**Interfaces:**

- Produces: `AssignmentKind = "练习" | "作业" | "测试"`。
- Produces: `readAssignmentInput()` 接受 `kind: "测试"`，未知类型仍返回 400。
- Produces: D1 的 `assignments.kind` 可保存三个值，原任务行完整保留。

- [ ] **Step 1: 写失败测试**

```ts
it("accepts 测试 as an assignment kind", () => {
  expect(readAssignmentInput({ ...validInput, kind: "测试" }).kind).toBe("测试");
});
```

- [ ] **Step 2: 确认测试失败**

Run: `npm test -- worker/assignments/domain.test.ts`

Expected: FAIL，错误为 `任务类型无效`。

- [ ] **Step 3: 写最小领域实现**

```ts
export type AssignmentKind = "练习" | "作业" | "测试";

if (kind !== "练习" && kind !== "作业" && kind !== "测试") {
  throw new HttpError(400, "任务类型无效");
}
```

- [ ] **Step 4: 写 D1 迁移**

以 D1 支持的表重建方式把 `assignments.kind` 约束从 `('练习', '作业')` 扩展为 `('练习', '作业', '测试')`。新表保留 `0002`、`0004`、`0005` 的全部列与约束，复制全部旧行，再恢复三个现有索引：

```sql
CREATE INDEX idx_assignments_status_due_at ON assignments(status, due_at);
CREATE UNIQUE INDEX idx_assignments_publish_order
  ON assignments(assigned_on, kind, export_sequence)
  WHERE export_sequence IS NOT NULL;
CREATE INDEX idx_assignments_visible_status
  ON assignments(deleted_at, status, created_at);
```

迁移末尾运行 `PRAGMA foreign_key_check;`；不改 `assignment_targets`、`submissions`、`submission_uploads` 数据。

- [ ] **Step 5: 更新需求与架构**

需求文档将类型更新为三种，明确测试沿用提交和 ZIP 但不映射到完成率 Excel 的两行；架构文档记录 D1 约束扩展。

- [ ] **Step 6: 验证并提交**

Run: `npm test -- worker/assignments/domain.test.ts && npx wrangler d1 migrations apply classdesk --local && npx wrangler d1 migrations list classdesk --local`

Expected: 领域测试通过；本地 `0009` 应用后无待应用迁移。

Run: `git add migrations/0009_assignment_test_kind.sql worker/assignments/domain.ts worker/assignments/domain.test.ts docs/requirements.md docs/architecture.md && git commit -m "feat: support test assignment kind"`

### Task 2: 管理端与学生端入口

**Files:**

- Modify: `src/Assignments.tsx`
- Modify: `src/Assignments.test.tsx`
- Modify: `src/App.tsx`
- Modify: `src/App.test.tsx`

**Interfaces:**

- Consumes: Task 1 的三值 `AssignmentKind`。
- Produces: 管理员下拉选项、独立默认标题和学生端 `测试` 筛选视图。

- [ ] **Step 1: 写失败界面测试**

```ts
fireEvent.change(screen.getByLabelText("类型标签"), { target: { value: "测试" } });
expect(screen.getByLabelText("任务名称")).toHaveProperty("value", "9.15测试");
```

在 `src/App.test.tsx` 断言学生登录后显示“测试”，且该视图渲染 `Assignments` 的 `kindFilter="测试"`。

- [ ] **Step 2: 确认测试失败**

Run: `npm test -- src/Assignments.test.tsx src/App.test.tsx`

Expected: FAIL，找不到“测试”选项或导航。

- [ ] **Step 3: 写最小前端实现**

在 `Assignments.tsx` 的联合类型、`defaultTaskTitle()` 参数和选择框加入 `测试`：

```tsx
<option>练习</option><option>作业</option><option>测试</option>
```

在 `App.tsx` 把 `WorkspaceView` 扩展为包含 `test`，加入学生导航 `{ id: "test", label: "测试", enabled: true }`，并渲染：

```tsx
<div hidden={view !== "test"}><Assignments role="student" kindFilter="测试" /></div>
```

- [ ] **Step 4: 验证并提交**

Run: `npm test -- src/Assignments.test.tsx src/App.test.tsx`

Expected: 任务提交请求包含 `kind: "测试"`；测试任务不混入练习或作业视图。

Run: `git add src/Assignments.tsx src/Assignments.test.tsx src/App.tsx src/App.test.tsx && git commit -m "feat: show test tasks to students"`

### Task 3: 组长测试提交概览与 Worker 类型同步

**Files:**

- Modify: `src/GroupSubmissions.tsx`
- Create: `src/GroupSubmissions.test.tsx`
- Modify: `worker/assignments/routes.ts`
- Modify: `worker/assignments/routes.test.ts`
- Modify: `worker/submissions/routes.ts`
- Modify: `worker/submissions/routes.test.ts`

**Interfaces:**

- Consumes: Task 1 的三值类型与 Task 2 的学生视图。
- Produces: 组长“测试提交情况”标签，Worker API 类型接受 `测试`。

- [ ] **Step 1: 写失败测试**

新增 `src/GroupSubmissions.test.tsx`，模拟三种类型任务：

```ts
expect(await screen.findByRole("tab", { name: "测试提交情况" })).not.toBeNull();
fireEvent.click(screen.getByRole("tab", { name: "测试提交情况" }));
expect(screen.getByText("测试一")).not.toBeNull();
expect(screen.queryByText("练习一")).toBeNull();
```

在两份 Worker 路由测试中加入 `kind: "测试"` 的任务行，覆盖任务列表、组长概览与学生提交查询。

- [ ] **Step 2: 确认测试失败**

Run: `npm test -- src/GroupSubmissions.test.tsx worker/assignments/routes.test.ts worker/submissions/routes.test.ts`

Expected: FAIL，找不到测试标签或路由类型不接受测试行。

- [ ] **Step 3: 写最小实现**

把 `GroupSubmissions.tsx` 中的类型和标签数组扩展为：

```ts
kind: "练习" | "作业" | "测试";
const [kindTab, setKindTab] = useState<"作业" | "练习" | "测试">("作业");
const sections = (["作业", "练习", "测试"] as const).map((kind) => ({ /* existing mapping */ }));
```

将 Worker 路由中重复的二值任务类型替换为 `AssignmentKind`（或等价三值联合类型）。不改 SQL、权限、下载或导出逻辑。

- [ ] **Step 4: 验证并提交**

Run: `npm test -- src/GroupSubmissions.test.tsx worker/assignments/routes.test.ts worker/submissions/routes.test.ts`

Expected: 组长第三标签与 Worker 路由测试通过。

Run: `git add src/GroupSubmissions.tsx src/GroupSubmissions.test.tsx worker/assignments/routes.ts worker/assignments/routes.test.ts worker/submissions/routes.ts worker/submissions/routes.test.ts && git commit -m "feat: add test group submission view"`

### Task 4: 交接记录与全量验证

**Files:**

- Modify: `AGENTS.md`
- Modify: `HANDOFF.md`
- Modify: `CHANGELOG.md`

**Interfaces:**

- Consumes: 三类端任务类型实现与本地迁移验证。
- Produces: 记录 Issue #11、验证结果与远程 `0009` 待授权状态的交接材料。

- [ ] **Step 1: 更新文档**

记录测试已作为通用任务类型贯通管理员、学生和组长端；注明不包含 Excel/评分，远程 `0009` 未执行。版本保持 `v0.1.2`，因为本 Issue 不构成版本发布。

- [ ] **Step 2: 全量验证**

Run: `npm test -- --exclude '.worktrees/**' && npm run typecheck && npm run build && git diff --check && npx wrangler d1 migrations list classdesk --local`

Expected: 测试、类型检查、构建和 diff 检查通过；本地没有待应用迁移。

- [ ] **Step 3: 提交并复查**

Run: `git add AGENTS.md HANDOFF.md CHANGELOG.md && git commit -m "docs: record test assignment type" && git status --short --branch && git log --oneline origin/main..HEAD`

Expected: 只包含 Issue #11 的代码、迁移、测试和文档；不包含真实资料、`outputs/`、本地数据库或凭据。

