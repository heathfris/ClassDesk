# 教师 AI 独立 TEST 发布

2026-10-19用户确认独立复核通过，并授权仅将本功能提交/推送test及自动发布独立TEST。禁止合并main、部署正式或改变正式资源；本候选不代表云端功能已全量验收。

## 发布目标与配置

入口https://test.classdesk.date；Worker classdesk-test，D1 classdesk-test（aad4d9ff-2129-4ed8-a7b2-876b75cff7ea），R2 classdesk-test-submissions，Queue classdesk-feedback-test。只修改wrangler.test.jsonc，保留2026-09-14兼容日期及全部隔离绑定，增加nodejs_compat，preview_urls保持false。GLM_API_KEY在TEST已存在，不读取或替换其值；GLM_MODEL保持glm-4.5-air。白名单只为已通过TEST数据库核实的活跃owner配置TEACHER_AI_OWNER_ID Secret，未提交凭据或真实资料。

检查迁移登记截至0018，仅缺0019_teacher_ai.sql、0020_teacher_ai_daily_work.sql、0021_teacher_ai_workflows.sql。现有Deploy test environment workflow在test推送后只应用待迁移项再部署；本轮允许的集合仅这3项，若出现其他项停止。追加表结构不复制/清理业务数据，不重跑已登记迁移。

## 提交范围与验证

隔离工作树从origin/test的68aa4c1创建。候选仅教师AI源码/新增回归与合成fixture、0019–0021、LangChain/LangGraph/zod依赖、必要App/index/env/styles接线、考勤共用读取及台账读取导出、此功能说明和交接。原预览/反馈源码及其4项新增回归不纳入；原目录改动、local和outputs保留。验收运行器、报告、截图、Excel、本地库、Key不提交。

发布候选npm test为67文件691项通过、skip0；与原目录695差4项均为排除的无关预览反馈变更，教师AI回归及已提交主线断言保留。npm run typecheck、npm run build及diff检查通过。TEST定向打包预检输出确认DB/R2/Queue均为TEST；本机Wrangler曾输出成功后进程悬挂，远端Secret写入已独立只读API回查，不重复写入。实际自动部署结果以GitHub运行及本地最新HANDOFF回执为准。

## 部署后检查与人工待验

部署后仅检查静态入口/健康、资源版本与兼容配置、迁移登记和零业务变更；不调用付费模型、不创建任务/考勤/学生、不修改或确认业务。

本人后续人工验收清单（不属于本轮自动检查授权）：登录TEST指定账号核对AI入口/普通班务/反馈；其他角色和预览拒绝；合成A汇总口径与下载后重开Excel；合成B未交名单、北京时间/UTC、任务/版本、新旧值及文件影响，修改必须本人确认；连续改口/取消/失效确认；刷新/恢复/冲突/重复确认一次提交；缺Key/额度/超时提示。涉及模型付费及业务写入须另行明确授权，不以本次推送授权自动执行。

本地695及发布候选691为合成离线验证；既有B真实GLM单次验收仅到待确认，2HTTP/2143token，不能据此推断生产成功率或云CPU。TEST部署不等于TEST全功能人工验收，更不构成正式发布许可。

## 故障回查

失败先查部署/任务状态与提交回执，保留迁移、审计和业务历史，不删除表或重建库。需要关闭AI白名单、回退Worker或修正业务时先取得对应授权；代码回退不会撤销已确认写入。禁止用清空数据或重放已完成操作伪造恢复。
