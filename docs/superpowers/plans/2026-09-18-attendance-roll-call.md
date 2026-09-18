# 今日考勤场次与点名 Implementation Plan

**Goal:** 在现有 ClassDesk Worker + D1 + React/Vite 架构中实现管理员的“今日考勤”入口、上午/下午场次、到课/未到/请假标记、完成点名和审计记录。

**Architecture:** 新增 attendance sessions 与 attendance records 两类 D1 记录；Worker 提供管理员读取和批量保存接口，所有状态变更写入现有 `audit_events`。前端在现有固定侧栏启用“今日考勤”，以单页场次切换和批量保存交互承载点名。

**Tech Stack:** TypeScript、React、Cloudflare Worker、D1 SQL、Vitest、Testing Library。

## Global Constraints

- 只允许 `owner`、`teacher` 访问和修改考勤。
- 状态只有 `present`、`absent`、`leave`；本 Issue 的“请假”是当前场次状态，不创建跨日期请假记录。
- 使用北京时间处理日期；周末不自动创建场次，但管理员可手动查看或创建。
- 每场显示全部 36 名学生，按不可变学生 ID 保存；使用 `attendance_order` 排序。
- `2026-09-14` 起考公考研名单中的学生不写入考勤记录，历史记录保持不变；界面显示为不可编辑的“不计考勤”。
- 不修改 `E:\work_short\考勤` 中的原始 Excel；本 Issue 不实现 Excel 导出。
- 不修改 Cloudflare 资源或部署配置；实现只增加本地迁移和应用代码。
- 版本变化写入 `CHANGELOG.md`；不提交真实学生资料、模板、`outputs/` 或本地数据库。

### Task 1: D1 考勤模型与领域规则

**Files:**
- Create: `migrations/0008_attendance.sql`
- Create: `worker/attendance/domain.ts`
- Test: `worker/attendance/domain.test.ts`

**Interfaces:**
- `AttendanceStatus = "present" | "absent" | "leave"`
- `attendanceDateInBeijing(date: Date): string`
- `isAttendanceExcluded(student, date): boolean`
- `validateAttendanceStatus(value): AttendanceStatus`

- [ ] 写失败测试：状态白名单、北京时间日期、`2026-09-14` 起考公考研学生免考勤、历史日期不受影响。
- [ ] 运行 `npm test -- worker/attendance/domain.test.ts`，确认因文件不存在或行为缺失失败。
- [ ] 创建迁移：场次唯一键为日期+时段，记录唯一键为场次+学生；保存完成状态、状态时间和操作人所需字段。
- [ ] 实现最小领域函数并运行该测试至通过。

### Task 2: Worker 考勤路由与审计

**Files:**
- Create: `worker/attendance/routes.ts`
- Test: `worker/attendance/routes.test.ts`
- Modify: `worker/index.ts`

**Interfaces:**
- `GET /api/attendance?date=YYYY-MM-DD&session=morning|afternoon`
- `POST /api/attendance/sessions`
- `PUT /api/attendance/:sessionId`

- [ ] 写失败测试：学生/组长拒绝访问，管理员读取 36 人及现有状态，免考勤学生不生成可编辑记录，批量保存会写入场次和状态。
- [ ] 运行路由测试确认失败原因是路由和表不存在，而非测试错误。
- [ ] 实现管理员鉴权、日期及时段校验、场次创建/读取、批量保存和完成状态。
- [ ] 对每次状态修改写入 `audit_events`，保存 before/after、场次和学生标识，不写入密码或凭证。
- [ ] 运行路由测试至通过，并确认重复保存不会产生重复学生记录。

### Task 3: React“今日考勤”入口与点名界面

**Files:**
- Create: `src/Attendance.tsx`
- Test: `src/Attendance.test.tsx`
- Modify: `src/App.tsx`
- Modify: `src/styles.css`

**Interfaces:**
- 管理员导航启用 `attendance`，其余角色不显示。
- 页面提供日期、上午/下午切换、学生状态选择、保存和完成点名操作。

- [ ] 写失败测试：管理员看到入口和 36 名学生；学生不可见；状态修改调用批量接口；免考勤学生显示灰态且不可修改；完成状态显示正确。
- [ ] 运行前端测试确认失败。
- [ ] 实现最小页面，使用一次读取请求和一次批量保存请求，不逐学生发送请求。
- [ ] 使用中文提示处理加载、保存失败和保存成功状态。
- [ ] 运行前端测试至通过。

### Task 4: 文档、版本记录与验证

**Files:**
- Modify: `CHANGELOG.md`
- Modify: `HANDOFF.md`

- [ ] 在 `CHANGELOG.md` 记录“今日考勤场次与点名”实现范围和未包含的正式请假/Excel 功能。
- [ ] 更新 `HANDOFF.md` 的已实现、未完成和下一步状态，不写入真实学生资料或云端未验证结论。
- [ ] 运行 `npm test -- --exclude '.worktrees/**'`、`npm run typecheck`、`npm run build`、`git diff --check`。
- [ ] 检查 worktree 状态，确认只包含本 Issue 文件和必要的文档变更。
