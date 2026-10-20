# 教师AI首次正式发布：最小候选与待授权前置（2026-10-20）

目标是将已在独立TEST发布的e5029ac提升至正式classdesk.date。正式main仍68aa4c1；本次不是仅将最后20个文件覆盖到正式，教师AI完整底座从未上正式，需要一并接入TEST中已验证的5个提交。原工作区无关预览／反馈与local/outputs不带入。

## 实时只读核实

正式Worker classdesk、D1 classdesk、R2 classdesk-submissions、Queue classdesk-feedback；活动版本d934bfe4-e0d3-4ba9-bf3e-2c58d18f1a8a，100%。迁移只有0001–0018，teacher_ai表0个。兼容日期2026-09-14、兼容标志为空；GLM_API_KEY存在、GLM_MODEL为glm-4.5-air，TEACHER_AI_OWNER_ID不存在。只读查询核实唯一在用owner，ID仅在本地进程中用于核验、报告只保留摘要，不输出原值，不猜测账号。

预检只读，10张业务表计数留在outputs/teacher-ai-production-release/preflight.json；未读取密钥值，不触发模型、登录、下载或业务写入。

## 已准备的最小改动

独立发布工作树分支codex/teacher-ai-production-release，基于TEST e5029ac。产品代码与TEST相同；唯一待提交配置差异是wrangler.jsonc加compatibility_flags:[nodejs_compat]，不改日期、域名、资源ID、Queue、Cron或反馈配置。原工作区及TEST分支不动。

需单独明确批准的正式前置：

1. 仅应用缺失的0019_teacher_ai.sql、0020_teacher_ai_daily_work.sql、0021_teacher_ai_workflows.sql、0022_teacher_ai_copilot.sql。新增15张空AI状态／表单／确认／审计／检查点／会话表，0022只给AI工作流加可空来源列；不播种身份、不改旧业务表，不重跑0001–0018。四份实际SQL及SHA已核对，见migration-review.json。
2. 正式启用唯一必要兼容标志nodejs_compat，其他兼容项及资源配置不动。可审阅差异位于.worktrees/teacher-ai-test-release/wrangler.jsonc。
3. 只新增TEACHER_AI_OWNER_ID Secret，绑定已核实的唯一在用班长账号；执行前再核对账号摘要与状态。现有GLM Key直接复用，不读取／复制／重写Key，不设置合成放宽开关。

依据AGENTS.md第56行：云资源的迁移、配置变更和部署均需单独明确授权。用户已授权正式发布代码；这里等待的是此前仅在TEST批准过的迁移与配置在正式环境的独立许可。

## 获批后的顺序

再次只读核对main/test、正式资源、唯一owner及迁移缺口；若漂移或不唯一则停止相应步骤。仅按批准缺口迁移并验证新表为空、旧业务计数不变；配置白名单时不在命令行或日志中输出值，GLM Secret保持不动。推送生产候选分支、创建PR，CI通过后合并main，让既有Cloudflare Workers Builds自动正式部署，不额外手工重复部署。若CI／部署失败，保留失败回执，停止扩大操作；代码回退不删除AI表、审计或业务数据。

部署后只检查health、首页与资源、未登录AI拒绝、活动Worker版本及模型计数；不登录、不触发付费模型、业务确认或下载。正式仍只有指定本人可用，无每日次数配额，保留每任务8次／120秒／单账号一个主动任务及确认／审计保护。新增创建发布的真实GLM理解未实测，不能随发布宣称已通过。

审批前不迁移、不设置正式Secret、不推送／合并main或发布正式。没有复制TEST业务数据、真实资料外发、购买或清理云资源。

## 已完成的候选验证与当前停点

2026-10-20实际：npm test退出0，80文件856项全绿／跳过0（86.71秒）；npm run typecheck与npm run build退出0；node node_modules/wrangler/bin/wrangler.js deploy --dry-run --config dist/classdesk/wrangler.json退出0。核对Vite产物worker=classdesk、main=index.js、assets=../client、正式D1/R2及nodejs_compat，构建无.dev.vars。初次误把Vite源wrangler.jsonc当最终打包配置，因assets.directory缺失导致dry-run失败，原日志保留；改用实际Vite产物后通过，没有为此添加额外源配置。

本地产品代码相对已验收TEST未改变；仅正式compatibility_flags候选和本说明未提交。Git main/test与活动正式版本尚未修改，没有创建PR、推送分支、迁移、设置Secret、生产部署或业务写入；无新增付费模型调用。三项正式前置需明确授权后继续原已授权发布，不需要再次批准同一代码发布范围。

复跑证据outputs/teacher-ai-production-release：preflight.json/log、migration-review.json、tests/typecheck/build/dry-run-built.log、preservation.json。唯一owner原始ID和GLM Key均未写入这些证据。候选新功能的本地浏览器／GLM边界说明仍见docs/teacher-ai-create-chat.md；生产新增创建／发布真实模型理解尚未验收。


## 正式前置已获授权（2026-10-20）

用户明确同意上述三项最小前置。复核正式仍18迁移、0 AI表、同一唯一活跃owner及原Worker版本；GLM Key已存在。执行范围限定0019–0022、nodejs_compat和精确owner Secret；先完成候选CI，再补齐正式前置并合并main触发已有自动部署。保留原待授权文字作为准备历史；实际执行和部署结果完成后在原工作区追加回执，不再次触发部署。
