# 学生管理 Implementation Plan

> **For agentic workers:** 按任务逐项执行；每项先写失败测试，再写最小实现。当前项目不允许未经用户明确授权的 Git 提交、推送、PR 或部署。

**Goal:** 让班长和老师安全维护学生账号、分组、默认应交状态和免交原因，同时不改写已发布任务的历史快照。

**Architecture:** 保持单一 React + Worker + D1 应用。D1 给 `students` 增加枚举原因字段；Worker 提供一个只面向学生账号的、角色受限的 CRUD 路由；React 在既有侧边栏启用“学生管理”。现有 `assignment_targets` 快照不参与更新。

**Tech Stack:** TypeScript、React、Vite、Cloudflare Worker、D1、Vitest、Web Crypto。

## Global Constraints

- 仅 `owner`、`teacher` 可访问学生管理；不能读取或改动管理员账号。
- 不提交真实学生名单、密码、Excel、D1 数据库或导出文件。
- `non_submission_reason` 只允许 `exam_preparation`、`long_term_leave`、`other` 或 `null`。
- 默认不应交必须有原因；默认应交必须清空原因。
- 所有写操作采用同源校验、撤销受影响学生会话并写入 `audit_events`。
- 已发布任务的 `assignment_targets` 及提交历史不可改写。
- 每个任务结束先跑定向测试；完成前跑全量测试、类型检查、构建和 `git diff --check`。

---

### Task 1: 数据迁移与输入规则

**Files:**
- Create: `migrations/0006_student_management.sql`
- Create: `worker/students/domain.ts`
- Create: `worker/students/domain.test.ts`

**Interfaces:**
- Produces `StudentInput`：`name`、`studentNumber`、`gender`、`groupNumber`、`isGroupLeader`、`defaultAssignmentExpected`、`examPreparation`、`nonSubmissionReason`、`attendanceOrder`。
- Produces `readStudentInput(body)`；无效输入抛出 `HttpError(400, message)`。

- [ ] 写失败测试：接受三种原因和 `null`；拒绝重复原因值、1-6 外组别、非正考勤序号、默认不应交但无原因、默认应交但带原因。
- [ ] 运行 `npm test -- --run worker/students/domain.test.ts`，确认因模块不存在而失败。
- [ ] 新建迁移：`ALTER TABLE students ADD COLUMN non_submission_reason TEXT CHECK (non_submission_reason IS NULL OR non_submission_reason IN ('exam_preparation', 'long_term_leave', 'other'));`。
- [ ] 实现 `readStudentInput`，只接受上述字段；当原因为 `exam_preparation` 时把 `examPreparation` 规范为 `true`，不根据组别推断任何状态。
- [ ] 重跑定向测试，确认通过。

### Task 2: 受限学生管理 Worker API

**Files:**
- Create: `worker/students/routes.ts`
- Create: `worker/students/routes.test.ts`
- Modify: `worker/auth/password.ts`
- Modify: `worker/auth/password.test.ts`
- Modify: `worker/index.ts`

**Interfaces:**
- `handleStudentRoute(request, env): Promise<Response | null>` 处理 `GET/POST /api/students`、`PUT /api/students/:id`、`POST /api/students/:id/reset-password|disable|enable`。
- `hashInitialPassword(lastFour: string): Promise<string>` 仅接受四位数字并生成与既有 PBKDF2 格式相同的散列。

- [ ] 写失败路由测试：未登录为 401；学生为 403；班长和老师均可读取名单；列表不返回密码散列；管理员目标 ID 为 404。
- [ ] 写失败写入测试：新建学生同时插入 `accounts` 与 `students`；编辑学号更新 `identifier` 和 `student_number` 并撤销该学生会话；停用、重置密码也撤销会话；每项操作写入不含密码明文的审计记录。
- [ ] 运行 `npm test -- --run worker/students/routes.test.ts worker/auth/password.test.ts`，确认失败原因是路由和初始密码函数缺失。
- [ ] 从 `worker/assignments/routes.ts` 复用 `getCurrentAccount`、`requireRole`、`readJsonObject`、`requireSameOrigin` 和 `auditStatement`；只允许 `owner`、`teacher`。
- [ ] 用 `crypto.randomUUID()` 生成内部账号与学生 ID；学生密码只由 `hashInitialPassword(studentNumber.slice(-4))` 生成。
- [ ] 对新建、编辑、停用、启用、重置密码使用 `DB.batch`，在同一批次中写资料、会话撤销与审计事件；`PUT` 不触碰 `assignment_targets`、`submissions` 或历史考勤表。
- [ ] 在 `worker/index.ts` 中将学生路由置于认证路由之后、作业路由之前，并重跑定向测试。

### Task 3: 班长和老师学生管理页面

**Files:**
- Create: `src/StudentManagement.tsx`
- Create: `src/StudentManagement.test.tsx`
- Modify: `src/App.tsx`
- Modify: `src/App.test.tsx`
- Modify: `src/styles.css`

**Interfaces:**
- `GET /api/students` 返回不含密码字段的学生数组。
- `StudentManagement` 发送 JSON 至 Task 2 的接口，不保留真实名单在静态资源中。

- [ ] 写失败 UI 测试：老师与班长都能从侧边栏进入；学生与组长看不到入口；默认列表按考勤序号显示；按组别、账号状态和应交状态筛选生效。
- [ ] 写失败交互测试：创建、编辑免交原因、停用/启用、重置密码各调用对应接口；无原因免交在提交前显示错误；页面不显示密码。
- [ ] 运行 `npm test -- --run src/StudentManagement.test.tsx src/App.test.tsx`，确认因组件和入口不存在而失败。
- [ ] 用原生 `<select>`、`<input>`、复选框和既有表单样式实现一个名单表与一个新增/编辑表单；不引入路由库、表单库、状态库或组件库。
- [ ] 在 `src/App.tsx` 将老师和班长的“学生管理”设为已启用，并仅在管理员视图渲染 `<StudentManagement />`。
- [ ] 重跑定向 UI 测试，确认老师、班长、学生和组长的入口与权限符合预期。

### Task 4: 本地迁移与回归验证

**Files:**
- Modify: `docs/requirements.md`（仅在实现发现与已确认方案不一致时）
- Do not modify: 真实 Excel、`dev/seed.sql` 中的虚构账号语义、历史任务快照与云端配置。

- [ ] 在新 worktree 执行 `npm run db:migrate:local`；查询 `students` 的 `non_submission_reason` 列存在且默认值为 `NULL`。
- [ ] 以虚构数据手动验证：创建一个长期请假免交学生、修改其组别、发布前任务默认名单读取新状态；已发布任务名单保持旧快照。
- [ ] 执行 `npm test -- --run`，预期所有测试通过。
- [ ] 执行 `npm run typecheck`、`npm run build` 与 `git diff --check`，预期全部通过。
- [ ] 记录变更文件、验证命令、结果和未完成项；真实名单导入必须留给独立的、用户确认后的受控步骤。

## 不在本计划内

- 通用网页 Excel 上传、真实名单写入、批量通知、多班级、学生自助编辑、考勤/请假界面与操作日志页面。
- Git 提交、推送、Pull Request、Cloudflare 部署和远程 D1 迁移。
