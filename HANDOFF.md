# ClassDesk 当前接手文档

## 当前基线

- 当前功能基线：`origin/main@d5679f6`，版本 `v0.1.2`，已合并今日考勤场次与点名、Issue #11 的`测试`任务类型及本次安全与质量修复。
- Issue #11 已同步到本地与远端 `main`；测试预览已验证。
- Issue #12：远端 D1 已于 `2026-09-18 08:03:37` UTC 应用 `0009_assignment_test_kind.sql`；修复提交已合并到 `main`（`0f2c024`），远端迁移、结构对账和 Preview 功能验收均已完成。
- 预览地址暴露面已于 2026-09-20 处置完毕：`wrangler.jsonc` 增加并提交 `"preview_urls": false`（test 分支 `3defc67`），生产重新部署为版本 `1ca01db3`；抽样历史预览地址返回 Cloudflare 空页（失效），`classdesk.date` 与 workers.dev 回退入口均正常。
- 2026-09-20 起新增隔离测试环境（用户授权）：独立 Worker `classdesk-test` + 独立 D1 `classdesk-test`（`aad4d9ff-2129-4ed8-a7b2-876b75cff7ea`）+ 独立 R2 桶 `classdesk-test-submissions`，入口 `https://test.classdesk.date`，与生产零共享；详见 `docs/superpowers/plans/2026-09-20-test-environment.md`。
- 正式 D1/R2 已在真实使用中（2026-09-18 16:17–16:39 连续 `submission.create`）。
- `CHANGELOG.md` 按版本记录变更；主工作区的 `outputs/` 未删除或纳入本功能分支。
- 当前架构：一个 Cloudflare Worker + Static Assets + D1 + 私有 R2 + Cron。正式入口为 `https://classdesk.date`，`workers.dev` 仅作回退入口。
- 腾讯云迁移已中止，仅保留 `codex/archive/tencent-cloudbase-migration` 历史归档。

## 已实现

- 账号登录、HttpOnly 会话、角色授权和退出登录。
- 所有角色自助修改密码；新密码至少 8 个字符；初始/管理员重置密码仍为学号后四位。
- 班长/教师学生管理：创建、编辑姓名/学号/性别/组别/组长标记/默认应交状态/原因/考勤序号，启用/停用账号，重置为学号后四位。
- 任务草稿、发布、编辑、回收站、恢复、永久删除和任务名称序号。
- 任务类型支持`练习`、`作业`和`测试`；`测试`在管理员、学生和组长端沿用既有提交、状态与 ZIP 导出流程。
- 发布时保存应交学生与组别快照，避免后续学生资料变化改写历史任务。
- 学生上传 `.zip`、`.rar`、`.7z`，支持截止前重新提交；文件存入私有 R2，提交状态写入 D1。
- 组长查看本组提交状态和时间；管理员查看全班提交、下载文件并在浏览器导出 ZIP。
- 截止任务进入回收站，按 48 小时保留规则执行清理路径。
- “今日考勤”入口、上午/下午考勤场次、到课/未到/请假状态、完成点名和批量保存已实现；状态变更写入现有审计事件。
- `2026-09-14` 起考公考研学生不生成新的考勤记录，历史考勤保持不变；当前实现以学生 `exam_preparation` 属性判断。

## 远端 D1 迁移与核对证据（2026-09-18）

- `d1_migrations` 已记录 `0009_assignment_test_kind.sql`，`applied_at` 为 `2026-09-18 08:03:37` UTC。
- `assignments.kind` 约束为 `CHECK (kind IN ('练习', '作业', '测试'))`。
- `PRAGMA foreign_key_check` 返回空。
- `submissions_eligibility_insert`、`submissions_eligibility_update` 触发器均已重建。
- 迁移后数据保留：`assignments` 11、`assignment_targets` 104、`submissions` 47、`submission_uploads` 0；`kind='测试'` 记录为 0，尚未创建。
- 本地带数据对比（SQLite）：原版 `0009` 执行失败于 `FOREIGN KEY constraint failed`；修正版成功且外键校验通过。
- Preview 验收：`测试`任务创建返回 201，编辑和发布返回 200，详情状态为`published`且标题更新生效；`练习`、`作业`创建回归均返回 201。
- 所有验收任务均在确认无上传和提交后精确清理，测试任务及目标快照剩余 0；审计事件按系统规则保留。
- 本次安全与质量修复验证：20 个测试文件、119 个测试全部通过；TypeScript、生产构建和 `git diff --check` 均通过。

## 2026-09-20 隔离测试环境（test 分支）

- 云端资源（用户授权创建）：D1 `classdesk-test`、R2 `classdesk-test-submissions`、Worker `classdesk-test`（无 Cron、`preview_urls: false`）。
- 测试库已应用 `0001`–`0009` 全部迁移并播种 `dev/seed.sql` 合成数据（2 管理员 + 5 合成学生，无任何真实资料）。
- 验证：`test.classdesk.date` 登录页 200；合成管理员 `owner@classdesk.test` 登录 200；`/api/students` 仅返回合成学生；生产 Worker 版本仍为 `1ca01db3`，生产 D1/R2 未动。
- CI：`.github/workflows/deploy-test.yml` 在 push 到 `test` 分支时自动迁移 + 部署测试环境；GitHub Secret `CLOUDFLARE_ACCOUNT_ID` 已写入。
- 两项凭证配置已于 2026-09-20 补齐：用户在 Dashboard 创建令牌后写入 GitHub Secrets（`CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`）与测试 Worker secrets（`R2_ACCOUNT_ID`、`R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY`）。CI 手动触发全绿（run 35487112034，29s）。端到端验证通过：班长建`练习`任务并发布 → 合成学生预签名上传 → R2 对象取回解压内容一致 → `complete` 返回提交记录。桌面明文凭证文件已于 2026-09-20 删除并核验不存在。
- 本地 `test` 分支已推送 `origin/test`（`48f8124`）；随后已合并并推送到 `origin/main`（`d5679f6`），未强推。

## 仍未完成或未完成验收

- 正式跨日期请假记录、完成率台账和两类 Excel 尚未实现完整业务闭环；本次“请假”仅是单个考勤场次状态。
- 审计日志已有部分写入路径，但班长查看/导出界面尚未完成全量验收。
- 正式库 36 名学生、教师和班长账号的初始化状态，需要在用户授权下通过真实数据和真实浏览器复核，不能仅凭代码或旧交接材料确认。
- Cloudflare Preview 已通过 PR 验证；正式 Worker、Cron、D1 清理队列和 R2 实物对象仍未完成独立云端验收，不据此声称 V1 正式完成。
- `0009_assignment_test_kind.sql` 已在远端 D1 应用并复核通过；Preview 的`测试`创建、显示、编辑、发布及`练习`、`作业`回归均已完成。
- PR #13 已合并；`0009_assignment_test_kind.sql` 的旧版外键风险已由合并后的迁移脚本处理，新环境使用当前迁移链。

## 当前风险

- R2 物理清理必须同时核对 D1 状态、清理队列、Cron 运行记录和对象实物。若互相矛盾，停止写操作，不手工批量删除。
- 初始/重置密码为学号后四位；失败登录限速已在代码中实现，生产部署后仍需用脱敏账号完成真实浏览器验收。
- 角色权限需要用真实浏览器分别验证：班长、教师、普通学生和组长不能越权访问页面或 API。
- `docs/requirements.md` 的 V1 验收仍未全部完成；当前是可继续开发和测试的基线，不是全班正式启用结论。
- 主工作区的 `AGENTS.md`、`HANDOFF.md` 曾被标记 `skip-worktree` 并在工作区保留旧版改动。该标记已清除，本地旧版本备份于 `.workbuddy/backup-20260918/`，必要时可对比。
- 本仓库当前无法在本地创建带 `/` 的分支名：`.git/refs/heads/codex/` 目录缺失且创建失败，`git branch codex/*` 会静默失败、提交后分支 ref 会回退到旧值并让改动退回暂存态。继续使用 `codex/*` 分支时应以 `git push <sha>:refs/heads/<branch>` 直接推提交对象，或先修复 refs 目录。
- `npm test` 在本机被安全策略拦截（npm shim 试图拉起 `wsl.exe`）；改用 `node node_modules/vitest/vitest.mjs run` 可正常执行。

## 建议下一步

1. ~~合并 PR #13~~（已合并，`0f2c024`）；~~关闭预览地址暴露面~~（2026-09-20 已完成，见上文测试环境一节）；本次修复已合并到 `main`（`d5679f6`）。
2. 对“今日考勤”完成脱敏真实浏览器验收；原始模板位于 `E:\work_short\考勤`，不得直接修改。
3. 在只读边界内核对 Cloudflare Worker 版本、Cron、D1 清理队列和 R2 对象；发现冲突就停止云端写操作。
4. 补齐正式跨日期请假、完成率台账和 Excel，严格按 `docs/requirements.md` 与模板验收。
5. 使用脱敏测试数据完成分角色浏览器验收，再由用户决定是否进行真实数据初始化、部署或发布。
6. 继续使用 `test` 分支和合成数据做功能验收；不得把测试网址当作生产环境，也不得向测试环境导入真实学生资料。

## 接手检查清单

1. 阅读 `AGENTS.md`、本文、`docs/requirements.md`、`docs/architecture.md` 及适用的目录级 `AGENTS.md`。
2. 检查 `git status --short --branch`、当前提交、远端状态和 worktree。
3. 明确本次验收条件与文件范围；行为改动先补最小测试。
4. 云资源、部署、真实数据写入/删除、Git commit、push、合并、PR 均需单独明确授权。
