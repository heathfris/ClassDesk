# 规划参数整改后的两轮GLM复验（2026-10-19）

本次用户已明确授权一次验收运行：仅隔离合成数据，原Key/端点/glm-4.5-air，最多3次HTTP、累计18,000 token，失败即停，不最终确认、不下载、不发布。准备离线自检通过后直接执行，不需再次询问。旧七案例与所有真实失败回执保持原样。

## 专用运行器与边界

新建copilot-two-turn-cases.mjs、copilot-two-turn-boundary.mjs、copilot-two-turn-run.mjs及16项边界测试。运行器没有导入、过滤或调用旧七案例运行器；只复用已有daily-local.mjs合成建库代码，状态目录必须全新，拒绝既有DB/config路径。新边界基于已测独立Node传输实现，固定本次预算和新批准标识，旧批准标识不能开启；没有Worker/客户端改动或生产隐私开关。

固定原话（包含句号）：

1. 引用合成作业：“帮我瞅瞅这份还差谁没交呀。”
2. 同一任务续办：“把这份延到2026-10-27晚上八点。”

预计3次HTTP：查询规划1、续办规划1、改期提案1。每轮分别最多1/2次；全批最多3次、18,000 provider total_tokens。发送前以请求UTF8字节+4096+1600预留；剩余额度不足不发送，收到usage只累计一次，不叠加cached token。未知usage、隐私命中、异常补参、协议/应用校验错误、超时或预算上限立即停止；无重试、切模型、响应修正或失败后继续付费。

端点固定https://open.bigmodel.cn/api/paas/v4/chat/completions，模型glm-4.5-air。跨日或固定日期已到停止，不自行换日期。默认命令及旧批准标识在配置/Key/新状态初始化前拒绝。实连在读取Key前以wx创建outputs/teacher-ai-two-turn-live-once.lock；同一授权不能重用，包含零调用失败。该锁为本地验收产物，不提交。

Key仅在专用Node进程读取并设置provider Authorization；Worker仍拿虚构Key、.invalid端点和现有严格服务端合成fixture能力。普通路径projectInput/assertModelIntent、页面来源校验、白名单、日期与版本、预算、确认、事务、幂等及审计保持原样。客户端无模式开关。全新合成账号、学生、任务、快照、提交及考勤由冻结本地seeder创建，不读取/复制既有真实资料。

路由白名单只有合成登录、页面引用、工作流创建/continue，没有confirm/resume/下载接口。每轮比较登录后十张业务表逐行指纹及commit0；核对已选对象、未交统计、规划返回字段、新旧截止、文件过期影响、应交快照说明，以及规划context/提案context/持久化结果的版本相同。模型可省略引用表示本次固定引用，回执明确记录是否实际提供；不把省略说成模型回显。时间须为2026-10-27 20:00 Asia/Shanghai＝2026-10-27T12:00:00.000Z。

原响应字节及HTTP状态原样交应用。证据保留必要脱敏请求、工具参数、provider model/usage、请求/响应SHA256、耗时、失败及业务指纹；不保存Cookie、确认token/digest、Authorization、Key、隐藏推理或content。未知响应字段仅留散列/省略数量；用于业务的响应不做过滤或纠正。敏感哨兵在外联前阻断，检查结果不能扩大为穷尽隐私证明。

## 准备与实际命令

准备阶段所有Vite命令使用planning-offline-guard.mjs，阻止.dev.vars/.env读取、关闭dotenv回退及Wrangler metrics；没有复现上一轮Vite自动加载凭据的问题。

```powershell
$env:NODE_OPTIONS = '--import=file:///D:/project_codex/260912_classdesk_flow_schoolwork/worker/teacher-ai/planning-offline-guard.mjs'
$env:CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV = 'false'
$env:WRANGLER_SEND_METRICS = 'false'
$env:TEACHER_AI_OFFLINE_GUARD_DIR = "$PWD/outputs/teacher-ai-two-turn-prep"
node node_modules/vitest/vitest.mjs run worker/teacher-ai/copilot-two-turn.test.ts
node worker/teacher-ai/copilot-two-turn-run.mjs --offline-check --output outputs/teacher-ai-two-turn-prep/offline-r1
```

默认关闭的CLI实际检查在16项测试中包含无批准与旧批准标识两种子进程；均在读取配置前退出1，输出为空。IO边界检查证明配置读取及发送函数均调用0。离线完整两轮通过，3次HTTP替身、Key读取0、providerNetworkCalls0、十表一致、commit0；确认卡原截止2026-10-24 18:00，新截止2026-10-27 20:00，文件原过期2026-10-27 06:00→2026-10-29 08:00。初版测试参数表展开错误和TS声明错误保留为boundary.log/typecheck-1.log，未改应用或旧测试。

实连只执行以下命令一次，**不加载离线preload**；其进程环境与准备命令分离：

```powershell
node worker/teacher-ai/copilot-two-turn-run.mjs --live-glm --authorization copilot-two-turn-3-http-18000-v1 --output outputs/teacher-ai-two-turn-live-r1
```

## 验收结果

本次唯一真实运行通过，范围止于等待本人确认。实连命令退出0，未再次尝试；本次授权已由本地once.lock消耗，不能继续用剩余token再跑。

| 实际HTTP | 阶段／模型返回 | prompt / completion / total | 结果 |
| --- | --- | --- | --- |
| 1 | plan_missing，T2、objectSelection=bound | 1612 / 38 / 1650 | 应交3、已交1、未交2，与隔离库一致 |
| 2 | plan_reschedule，T2、bound、parameterVersion | 1679 / 111 / 1790 | 只有对象/参数引用，无from/to/period/dueAt |
| 3 | propose_reschedule，T2、parameterVersion | 619 / 68 / 687 | 版本与第二次请求/持久化提案相同，待本人确认 |

三次HTTP均200，实际响应模型均glm-4.5-air；累计**4,127 token**，provider usage完整，cached token已包含在prompt中，不额外计入。原响应字节未修正或替换，modelResponseSubstituted=false。没有异常补参、重试、切模型、额外分析调用或失败回执被覆写。本次无失败；此前实连失败和准备过程的测试失败全部保留。

服务端核验对象为“合成近期作业 · 2026-10-19”，公开代号T2；实际库目标仍是本次新建的synthetic-daily-assignment。确认卡字段：原截止2026-10-24 18:00→新截止2026-10-27 20:00；原文件过期2026-10-27 06:00→2026-10-29 08:00，保留原应交/组别快照，实际回收站从移入起36小时。新截止UTC12:00，模型未生成日期；规划与提案两次响应实际都提供了相同parameterVersion，不只是使用省略引用的兼容路径。

关闭Worker/Miniflare后，另用Node SQLite只读连接复核：十业务表所有行的计数/SHA与登录后基线一致，整体SHA均为`0a5b97513cddf6b1c764d4f86d6f28bd7526c8fabb4c90c41e02923e8230d73c`。目标业务截止仍为2026-10-24T10:00:00.000Z；teacher_ai_commits=0、teacher_ai_exports=0，confirmation.accepted/execution.succeeded/export.authorized事件0。任务持久化为awaiting_confirmation，model_calls=3、tokens=4127；AI任务/检查点/审计按正常流程保存，不称整个数据库零写入。

运行时外发前已校验真实Key及合成隐私哨兵；额外只读检查按隔离库账户、姓名、学号、内部对象ID、任务标题及虚构凭据扫描三个实际请求，命中0。报告不输出这些资料或Key。请求body SHA及未省略工具arguments SHA可从证据重算；完整response SHA为当时收到原字节的散列，隐藏推理/content未保存，不能从脱敏证据重建完整provider响应。

## 检查命令与独立复核材料

准备阶段实际执行：相关16项通过；`npm test`退出0、79文件875项通过/skip0（保留原859项）；`npm run typecheck`、`npm run build`、`git diff --check`退出0。构建保留已有大包/无效动态import提示，dist/classdesk/.dev.vars不存在。337项基线在实连前字节一致，旧业务代码、旧测试、旧七案例运行器和失败回执均未更改。

准备的Vite进程保护有一份辅助guard-17892.json为空，未把它算作零读取或完整证明；原文件保留。换用单独且正常退出的两个严格preload子进程，default-closed-guard.json/old-grant-guard.json均完整记录Key读取尝试0/外联尝试0；无授权/旧授权命令均预期退出1。完整报告preflight.json明确列出该不完整辅助记录，不吞错误。

实连后只读命令已执行并退出0：

```powershell
node outputs/teacher-ai-two-turn-prep/verify-evidence.mjs
```

该脚本不读取Key、不联网、不写业务库；验证构建9个JS模块与专用运行器散列、334项受保护旧文件、十表逐行指纹、真实usage/服务端计量、对象/版本/日期/卡片影响及零确认/提交/导出。它仅新增本地核验JSON，不冒充另一会话独立复核。再次执行可作为独立会话的只读起点。

材料路径：

- outputs/teacher-ai-two-turn-live-r1：原始manifest、脱敏receipt、business-before/after及本次隔离数据库。
- outputs/teacher-ai-two-turn-prep：boundary初版/green、default-closed/old-grant及完整guard、offline-r1、tests/typecheck/build、preflight（完整bundle/runner SHA）、live-command.log、verify-evidence.mjs、readonly-verification.json及最终preservation/verification。
- outputs/teacher-ai-two-turn-live-once.lock：本次已使用授权的本地标记，保留，不删除后重跑。

本轮仅新增验收脚本/测试/文档及本任务进度追加，不提交本地数据库、证据或锁。HEAD未动，用户无关差异/local/outputs保留；无提交/推送/云配置/发布或真实资料操作。未新增浏览器渲染、最终确认写入、下载、进程重启或云端验收。本次成功仅覆盖获批两句、一次真实样本与待确认停点，不推断模型成功率、其他场景或生产可用。
