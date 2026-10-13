# 学生完成详情 Implementation Plan

## 2026-10-13 v0.3.6 发布阶段修订

- 用户后续明确要求读取台账历史，随后验收 TEST 并授权正式发布、版本 +0.02、CI／PR／合并和三端／文档同步；以下初始计划中的“不接入台账／不发布”仅描述最初阶段。
- [x] 正式原始接口只读补齐 import 历史，遵守名单／豁免／null 和同日同类型去重；未知真实时间为空，TEST 快照保持独立。
- [x] 包版本和更新公告改为 v0.3.6；全量 412 项、构建、独立审查及发布准备核对通过。
- [x] 完成 PR／CI／合并、正式与 TEST 部署、脱敏线上验收，再同步本地主线并保留原有预览反馈改动。
- [x] 记录最终发布回执并同步 AGENTS、需求、架构、CHANGELOG、设计与本计划；证据见 HANDOFF.md 的 v0.3.6 章节。

**Goal:** 管理员按人、按任务查看发布任务的最终完成情况并切换日期图表。

**Architecture:** 一个只读统计 GET 返回必要学生资料、已发布任务及每任务的应交快照和最后成功提交时间。前端用纯函数计算筛选后的份数、名单及日期统计，React/SVG 绘图；不读取台账或审计，不改上传和清理。

**Tech Stack:** 现有 TypeScript、React、Worker、D1、Vitest、node:sqlite。

## Global Constraints

- 用户已经确认本地方案；不提交、推送、合并、部署、迁移或修改真实记录。
- 保留原有预览反馈改动，串行修改同文件。排除 dev/seed.sql 的五个已知历史合成学生；不按姓名或学号猜测测试账号。
- 不新增依赖。保留已发布但逻辑删除的任务和提交；只按发布应交快照计数。
- 本轮按 subagent-driven-development 分工：后端和前端文件范围独立，主 agent 复核实现及最终验证。

## 固定接口

`GET /api/student-completion` -> `CompletionData`，定义位于 `src/completionStatistics.ts`：

```ts
interface CompletionStudent { studentId: string; name: string; groupNumber: number; attendanceOrder: number; defaultExpected: boolean }
interface CompletionTarget { studentId: string; name: string; groupNumber: number; submittedAt: string | null }
interface CompletionAssignment { id: string; title: string; kind: "练习" | "作业" | "测试"; status: "published" | "trashed"; assignedOn: string; publishedAt: string; dueAt: string; deletedAt: string | null; targets: CompletionTarget[] }
interface CompletionData { students: CompletionStudent[]; assignments: CompletionAssignment[]; generatedAt: string }
```

## Task 1：只读数据与权限

- [x] 新增 `worker/student-completion/routes.test.ts`，用完整迁移链的内存 SQLite 验证管理员 200、匿名 401、学生与组长 403、预览脱敏和零业务写入。
- [x] 先运行 `node node_modules/vitest/vitest.mjs run worker/student-completion/routes.test.ts`，确认新路由不存在导致失败。
- [x] 新增 `worker/student-completion/routes.ts`，在 `worker/index.ts` 接线及 `worker/preview.ts` GET 白名单；只 SELECT，不访问 R2、台账、审计或清理方法。
- [x] 测试草稿排除、同日多任务独立、清理后结果保留、重提最后时间、免交目标排除、已知合成学生排除；复核 SQL 没有依赖当前文件可下载状态。

## Task 2：统计与页面

- [x] 新增 `src/completionStatistics.test.ts`，验证每人分母、分类共计、去重人数与份数区别、时区及日期补零、重提和无任务完成率。
- [x] 新增 `src/completionStatistics.ts` 类型及纯函数；新增 `src/StudentCompletion.test.tsx` 验证学生与任务明细、日期图切换、筛选、空状态和重试。
- [x] 新增 `src/StudentCompletion.tsx` 和 `src/StudentCompletion.css`；沿用工作台深蓝、白色面板、低饱和绿完成进度和数字对齐，不改变其他页面样式。
- [x] 在 `src/App.tsx` 导航“完成率台账”前接入“学生完成详情”；补管理员和学生导航测试。
- [x] 折线／柱状／面积共用同一日期数据，点击或键盘选中日期显示人数与姓名；任务明细使用按钮／可展开区域，手机表格在容器内滚动。

## Task 3：集成与交付

- [x] 执行相关测试、全量测试、`npm.cmd run build`、`git diff --check`。
- [x] 合成数据桌面及 390px 浏览器验收：导航、份数、姓名、三类图、过滤、窄屏溢出；只读审查权限和预览身份关联。
- [x] 更新设计最终口径、requirements、architecture、HANDOFF 证据；保持本地未提交，记录未做线上发布。
