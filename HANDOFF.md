# ClassDesk 当前接手文档

## 2026-10-06 登录卡片动效

- 基线 `test@2bba6fc`。卡片标题精简为“登录”，移除欢迎文案；左上角 ClassDesk 左侧显示来自 `package.json` 的 `v0.1.2`。
- 卡片局部鼠标倾斜（最大 5°/7°）和彩色渐变反光；使用稳定外层计算坐标、CSS 变量更新，不触发 React 状态渲染或网络请求。移出鼠标/取消指针时复位，触屏与减少动态效果保持静态。
- 仅修改登录 JSX 与样式，保留表单字段、自动填充、提交和认证逻辑。类型检查、构建和 diff 检查通过，本地浏览器检查倾斜、彩色反光与移出复位；未运行测试套件。

## 2026-10-06 直接下载补充

- 基线 `test@c9641b9`。移除考勤导出的文件选择器及更换模板操作，点击导出直接下载；默认全部记录、日期筛选、缺失时段 `null` 保持。
- `attendanceTemplateFormat.json` 仅包含从原 Excel 提取的 22 种样式、行高、列宽和打印设置，没有名单、单元格数据、原工作簿或个人资料。
- 导出接口新增一次批量学生名单读取，按考勤序号生成身份列，免考勤学生集中在底部、保留黄色格式且考勤留空。导出不再更新免考勤配置，已有配置仍被读取。
- 类型检查与构建通过；生成并重新打开匿名演示 Excel 核对文件名、上午缺勤、下午 `null`、免考勤空白/黄色、合并区域和动态打印范围。此次未运行测试套件。
- 仅推送测试环境，不修改生产或导入真实名单。

## 2026-10-06 本次修改

- 测试分支基线 `1236337`；仍在隔离 worktree `codex/attendance-geolocation` 修改，仅交付 `test`。
- 天一楼默认签到中心可调整；发布场次的旧中心保留。
- 增加管理员考勤 Excel 导出：默认全部记录、可筛选日期、缺失时段 `null`、实际日期文件名、原模板副本与超过五日的列扩展。模板仅浏览器处理；黄色名单从同步日起免考勤，配置复用 `app_settings`，无新迁移。
- 登录居中与小号品牌；工作台、任务管理、学生管理、完成率台账统一 iOS 浅色样式，业务逻辑保持。
- 原模板只读验收使用临时匿名化内存副本：36 行、12 个黄色姓名，身份列、黄色填充、列宽、行高、合并区域保持；缺失下午为 `null`。测试账号与真实模板学号不匹配时明确拒绝导出；未导入真实名单。
- 验证：最终全套 29 文件 / 201 项测试通过，包含模板不匹配及空合并分隔行回归。构建/类型检查通过；隔离本地 D1 验证管理员导出、日期筛选、免考勤与学生权限；本地浏览器核对登录、任务管理、学生管理和有数据的完成率台账。
- 无生产数据库、R2 或账号改动。导出使用两次批量查询，在浏览器生成文件；ExcelJS 为现有按需依赖。

## 当前基线

- 当前功能基线：`origin/main@836a29a`，版本 `v0.1.2`；本地 `codex/attendance-geolocation` 分支在此基线上增加尚未部署的定位签到。
- Issue #11 已同步到本地与远端 `main`；测试预览已验证。
- 2026-09-20 新增完成率台账：迁移 `0011_completion_ledger.sql` 已应用到生产与测试 D1；生产 Worker 部署为版本 `f9361cc0`；模板历史 9月7–9月18 已导入为 `source='import'` 块，之后由 Cron 自动物化过期任务。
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
- 2026-09-28：定位签到需求写入 `docs/requirements.md` 第 9.3 节；管理员地图搜索/选点、当前位置预览、75 米范围和学生签到已随 `9faebce` 推送到 `test`，测试部署 Actions `36430327655` 成功，测试 D1 的 `0012`、`0013` 已应用。高德凭据配置为测试 Worker Secrets，未提交到 Git；正式环境未部署此功能。
- 2026-09-28：新增管理员“删除本次考勤”，确认后通过 `DELETE /api/attendance/:id` 删除单个场次；现有外键级联删除其全部考勤记录，事务内保留审计事件。学生无权限，跨来源请求被拒绝；无需新数据库迁移。
- 删除功能验证：`src/Attendance.test.tsx` 与 `worker/attendance/routes.test.ts` 共 23 项测试通过，`npm run build` 通过；内存 SQLite 验证关联记录级联删除且另一场次及其记录保留。交付沿用 `test` 分支自动部署流程。
- 2026-09-29：学生签到改为最多 8 秒短时定位，精度满足 75 米要求即停止并提交，等待时显示最小定位误差；提交阶段最多 2 秒，超时提示结果待确认，支持刷新和幂等重试。成功、出错、超时、组件卸载均停止位置更新；无新依赖、无数据库迁移或 Worker 接口变化。`src/checkInLocation.test.ts`、`src/StudentAttendance.test.tsx` 共 10 项相关测试通过，构建通过；约 10 秒为前台尝试目标，实际设备精度及首次授权交互仍需用户手机验收。
- 2026-09-29（用户后续调整）：允许定位误差从 75 米放宽至 150 米，前端等待目标、Worker 校验及页面提示同步更新；签到半径仍为 75 米，8 秒定位/2 秒提交预算不变。34 项相关测试通过（含 150 米接受、151 米拒绝及范围限制），构建通过；无需迁移，沿用 `test` 自动部署。
- 2026-09-29（管理员地图排查）：只读核对测试 D1 已保存的选点，地图 GCJ02 → 发布 WGS84 → 预览 GCJ02 链路未发现坐标颠倒或重复转换；坐标一致性不等于实地中心已验证。修复切换场次未对准中心、点击选点未放大及未选中心仍残留旧范围的问题。蓝色 75 米范围加深、显式挂载并允许点击微调；新增“查看签到范围”、设备定位误差及蓝/绿图例，发布后也可查看设备位置但不修改中心。41 项相关测试与构建通过；无需迁移，仅发布到 `test`，实地浏览器仍需用户核对目标楼房。
- 定位坐标仅在 Worker 请求中校验，D1 不保存学生坐标；签到记录保存来源、服务器时间和精度等级。功能复用现有 Worker + D1，不新增 Cloudflare 产品、Cron 或轮询；安全码代理需配置在测试 Worker Secret 后才能在线使用，位置真实精度仍需在教学楼使用手机/电脑实测。
- `2026-09-14` 起考公考研学生不生成新的考勤记录，历史考勤保持不变；当前实现以学生 `exam_preparation` 属性判断。
- 完成率台账：`练习`/`作业`任务截止后按布置日期自动写入日期块并给已交学生打勾；`测试`与未过期任务不计入。管理员可在网页查看并在浏览器导出与 `23 数媒春-学术指标作业完成率.xlsx` 同版式的 Excel（`总计`/`完成率`仅保留表头）。学生新增 `in_completion_ledger`（是否入表）与 `ledger_blank_from`（该日及之后记为空值）两个字段。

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

## 2026-09-20 完成率台账

- 迁移 `0011_completion_ledger.sql`：新增 `app_settings`、`completion_ledger_blocks`、`completion_ledger_marks`，并为 `students` 增加 `in_completion_ledger`、`ledger_blank_from`。
- 生产 D1 与 `classdesk-test` 均已应用 `0011`；生产 Worker 部署为版本 `f9361cc0`；生产首页与 `/api/health` 返回 200，未登录访问 `/api/completion-ledger` 返回 401。
- 历史导入：模板 `23 数媒春-学术指标作业完成率.xlsx` 的 9月7–9月18 已导入为 10 个 `source='import'` 块、331 条标记（练习 161 + 作业 164 `submitted`、6 条 `null`），25 人 `in_completion_ledger=1`，1 人 `ledger_blank_from=2026-09-15`。导入前后 `students` 46、`submissions` 65、`assignments` 12 未变。
- 脏数据修复：生产存在一条 `assigned_on=2026-09-20` 但 `due_at=2026-09-18` 的历史异常任务，曾生成 `2026-09-20` 的 `auto` 块。现按“布置日期不得晚于截止日期（北京时间）”过滤，并自愈删除不再匹配的 `auto` 块；`import` 块永不删除。异常块已删除，生产现存 10 个块全部为 `import`。
- 导入脚本 `dev/import-completion-ledger.mjs` 只接受本地模板路径，输出 SQL 到临时目录，不把真实姓名与模板写进仓库。
- 验证：全量测试 155 项通过；`tsc -b`、生产构建、`git diff --check` 均通过。

## 仍未完成或未完成验收

- 正式跨日期请假记录和两类 Excel 尚未实现完整业务闭环；本次“请假”仅是单个考勤场次状态。完成率台账已实现（见上节），但完成率 Excel 的列顺序按 `attendance_order` 排列，与模板原始列序不同，需人工验收。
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
2. 配置隔离测试 Worker 的 `AMAP_JS_API_KEY` 与 `AMAP_JS_API_SECURITY_CODE` Secrets，并将 `0012`、`0013` 应用于隔离测试 D1；之后完成手机和电脑浏览器验收，记录不同设备的定位精度与 75 米门槛表现。
3. 对“今日考勤”完成脱敏真实浏览器验收；原始模板位于 `E:\work_short\考勤`，不得直接修改。
4. 在只读边界内核对 Cloudflare Worker 版本、Cron、D1 清理队列和 R2 对象；发现冲突就停止云端写操作。
5. 补齐正式跨日期请假与每周考勤 Excel；完成率台账已落地，按 `docs/requirements.md` 与模板完成人工验收。
6. 使用脱敏测试数据完成分角色浏览器验收，再由用户决定是否进行真实数据初始化、部署或发布。
7. 继续使用 `test` 分支和合成数据做功能验收；不得把测试网址当作生产环境，也不得向测试环境导入真实学生资料。

## 接手检查清单

1. 阅读 `AGENTS.md`、本文、`docs/requirements.md`、`docs/architecture.md` 及适用的目录级 `AGENTS.md`。
2. 检查 `git status --short --branch`、当前提交、远端状态和 worktree。
3. 明确本次验收条件与文件范围；行为改动先补最小测试。
4. 云资源、部署、真实数据写入/删除、Git commit、push、合并、PR 均需单独明确授权。
