# 定位签到 Implementation Plan

> **For agentic workers:** Execute this plan task-by-task with tests first. No commit, push, PR, cloud migration, or deployment is included in this authorization.

**Goal:** 在现有点名流程旁增加按 150 米直径范围工作的学生网页定位签到，并允许管理员复核。

**Architecture:** 复用现有 Worker、D1 attendance tables、管理员考勤页面和登录会话。增加会话模式、时间窗、中心坐标、地点名与签到元数据字段；学生主动点击签到后提交一次 WGS-84 坐标，Worker 校验距离与精度并只保存结果，不保存学生坐标。管理员地图使用高德 JS API 选点、定位和预览；安全码保留在 Worker Secret，经同域窄范围代理请求地理编码。首版仅手动发布，保留当前手动点名模式。

**Tech Stack:** Cloudflare Worker, D1, React, TypeScript, Vitest.

## Global Constraints

- 签到点半径固定 75 米；最大设备报告精度 75 米；精度等级阈值 25 米。
- 所有日期/界面时段按 `Asia/Shanghai`；服务器时间决定开放窗口及记录时间。
- 学生只能签到本人；成功记录唯一键仍为 `(session_id, student_id)`。
- 不持久化学生坐标，不将坐标写入审计日志或请求日志。
- 不新增 Cloudflare 产品、依赖或 Cron Trigger；不改真实数据，不部署。
- 本地实现计划本身不提交、推送、创建 PR 或合并；用户随后明确要求推送到隔离 `test` 分支并打开测试网址，该授权不包含生产环境操作。高德配置写入远端测试 Worker Secret 前仍需明确授权。

## Files

- `docs/requirements.md`: 增加定位签到用户规则。
- `docs/architecture.md`: 记录模式、请求流与数据最小化方案。
- `migrations/0012_attendance_geolocation.sql`: 扩充场次与签到记录字段。
- `worker/attendance/domain.ts` / `.test.ts`: 坐标/精度/距离校验及消息规则。
- `worker/attendance/routes.ts` / `.test.ts`: 管理员发布/读取、学生本人查询/签到、权限、时间窗、审计。
- `src/Attendance.tsx` / `.test.tsx`: 明确创建手动点名或发布定位签到；管理端名单显示签到来源。
- `src/AttendanceMap.tsx`、`src/amapCoordinates.ts`: 管理员地图选点、地点搜索、设备当前位置预览、75 米圆圈和 GCJ-02/WGS-84 转换。
- `migrations/0013_attendance_center_label.sql`: 保存已发布签到地点名称。
- `worker/env.d.ts`、`worker/attendance/routes.ts`: 管理员地图配置接口和高德地理编码同域代理；安全码不返回前端。
- `src/StudentAttendance.tsx` / `.test.tsx`: 学生查看开放任务、主动请求定位、提交与失败重试。
- `src/App.tsx` / `.test.tsx`: 学生导航入口。
- `HANDOFF.md`: 更新本阶段范围与验证结果，不宣称已部署。

## Tasks

### Task 1: Persist the confirmed requirement and implementation plan

- [x] Add section 9.3 to requirements.
- [x] Add attendance architecture rules.
- [x] Save this implementation plan.

### Task 2: D1 model and domain validation

- [x] Write domain tests for coordinate validity, range/accuracy thresholds, and accuracy buckets.
- [x] Confirm the new focused tests failed before implementation and passed after.
- [x] Add migration `0012` and apply the complete migration chain locally.
- [x] Implement validated distance and location helpers.
- [x] Run focused domain and migration tests.

### Task 3: Worker routes

- [x] Add route tests for publication, active task privacy, student-only access, low-accuracy rejection, idempotency, and coordinate minimization.
- [x] Implement student open-task lookup and self-check-in using the session identity.
- [x] Preserve manual roll call, replace page-load auto-creation, and safely convert untouched legacy sessions.
- [x] Run focused route tests.

### Task 4: Manager and student UI

- [x] Add component tests for manager mode selection/publication, student navigation, click-triggered location, success, and retryable errors.
- [x] Implement manager controls and student status messages without polling.
- [x] Integrate the location picker and published session map into the existing attendance page; reduce manual coordinate entry to map selection.
- [x] Keep the Amap security code in ignored local Worker vars and add an allowlisted same-origin geocoding proxy.
- [x] Run focused component and role-navigation tests.

### Task 5: Final verification and handoff

- [x] Run the full test suite, typecheck/build, and `git diff --check`.
- [x] Review changed paths; preserve the root worktree `local/` data and avoid student coordinate persistence.
- [x] Update `HANDOFF.md` with the implementation and local verification state.
- [x] Keep production deployment and real-device/real-location acceptance pending; do not touch production Cloudflare resources. Test URL rollout is pending test Worker AMap configuration.
