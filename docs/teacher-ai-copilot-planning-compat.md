# 页面规划双调用兼容修复

2026-10-19。独立验收指出的回退已在本地复现并修复，等待独立复验；本轮没有真实GLM、浏览器、TEST或正式验收。

## 根因与修复范围

新增页面分支在`normalizeWorkflowPlan`前要求`calls.length === 1`，使原入口允许的`plan_summary + plan_attendance_export`无法进入有限组合校验。此前792项通过不覆盖这个协议反例；原第一阶段验收回执保留为历史证据，不能据此继续宣称独立验收通过。

实现只改`worker/teacher-ai/copilot-planning.ts`及`workflow-graph.ts`的页面规划适配。新`normalizeCopilotPlan`接受原协议允许的1或2项规划提案：

1. 检查数量、解析失败标志、每个工具名和严格schema，逐项验证对象/截止/日期范围不得改变服务端确定值。
2. 合并页面扩展字段：未提供表示继承；显式`period:null`清除单时段；一侧提供时保留该patch。`objectSelection:ask`保留对象补参含义。
3. 两个显式时段不同（包括null与单时段）、ask/bound冲突，或与本人明确时段相反时拒绝整次规划，不挑第一项。
4. 将全部已校验提案送入原`normalizeWorkflowPlan`有限组合校验，只允许原有汇总+导出、未交+改期归并；重复/不支持组合、超额意图及未请求的导出/写入仍拒绝。
5. 归并后仍只得到一个工作流意图，由既有LangGraph顺序执行，扩展字段不作为业务工具权限。改期继续等待本人确认，原事务、幂等、日期参数版本及预算不变。

原入口继续使用原校验器，未改业务服务、前端、schema、迁移、依赖、权限或外发策略。成功和拒绝均进入原规划审计；页面审计保留`copilot-stage1-v1`关联。

## 复跑与证据

独立原始用例从外部验收目录按字节恢复到`worker/teacher-ai/independent-copilot-review.test.ts`，作为本轮新增回归保留，未改其期望或HTTP响应。源文件路径及SHA在`outputs/teacher-ai-copilot-planning-compat/independent-source.json`；原外部报告及失败回执未改。

```powershell
node node_modules/vitest/vitest.mjs run worker/teacher-ai/independent-copilot-review.test.ts
node node_modules/vitest/vitest.mjs run worker/teacher-ai/independent-copilot-review.test.ts worker/teacher-ai/copilot-planning-compat.test.ts worker/teacher-ai/copilot.test.ts
$env:TEACHER_AI_EVALUATION_DIR = Join-Path $PWD 'outputs/teacher-ai-copilot-planning-compat/evaluation'
npm test
npm run typecheck
npm run build
git diff --check
```

修复前独立用例2通过/1失败；新增兼容回归17项先为13失败/4通过。修复后以上三文件54项通过，包括原页面34项、原样独立3项、新增17项。只有模型HTTP替换，其余handleRequest、鉴权、SQLite、LangGraph、工具、确认与审计真实运行。

测试检查最终业务表逐行无变化、commit0、导出参数和实际考勤统计与范围一致、单次生成1张下载卡、补参只问对象，以及被拒规划无后续工具步骤。第二个调用的未注册字段、对象/日期篡改、互斥时段、超出2项均不能绕过校验；不只断言HTTP201或聊天文案。

最终全量和保存检查以本轮PROGRESS及`outputs/teacher-ai-copilot-planning-compat/verification.json`为准。所有新增评估写入本轮独立目录，不覆盖旧评估；旧792项测试/脚本保持原字节，原无关差异和发布工作树保留。

## 剩余限制

本轮验证的是离线执行协议兼容性，不是一次新的GLM成功或失败，也不能推算真实双调用频率。未重跑浏览器、Excel或进程停启；此前页面证据只作历史材料。真实理解、真实路径自由文本、跨任务快照、未交Excel、计量改造仍未验证/暂缓。无新增模型预算、付费、提交、推送、部署或云/真实资料操作。下一步交独立会话复验，不自动发布。
