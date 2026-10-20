# 规划工具职责与参数契约整改（2026-10-19）

本轮仅离线整改。用户随后明确授权旧入口同步采用新契约，并调整直接受影响的测试；不继承真实GLM调用或发布授权。

## 原因与最小改动

原调用链：workflow路由保存本地识别参数 → LangGraph operationPlanner → LangChain注册六个工具 → 模型返回 → 规划归并 → 查询/补参/提案 → 原确认与业务服务。旧入口六工具都声明workflowParams；页面入口六工具都声明它的扩展，均向改期工具提供from/to/period/dueAt。字段“在schema里合法”与“该工具应当接收”不一致。

真实失败原句“把这份延到2026-10-27晚上八点”，响应为plan_missing_reschedule，原arguments字节：

```json
{"objectCode":"T2","from":"2026-10-19","to":"2026-10-27","objectSelection":"bound"}
```

服务端dueAt已经是2026-10-27T12:00Z，但模型从今天/截止日生成查询范围，页面校验拒绝。本轮原样保留响应、usage和失败回执，不把该响应改造成成功。

最小改动仅在规划声明、校验、引用接线与规划缓存键，不改模型传输、权限、业务服务、确认或数据库结构：

| 工具 | 允许参数 | 行为 |
| --- | --- | --- |
| plan_summary | from、to、period | 查询统计；需汇总时复用原分析节点，保留累计发布数查询 |
| plan_attendance_export | from、to、period | 准备考勤下载卡 |
| plan_summary_export | from、to、period | 同一范围查询→分析→准备下载卡 |
| plan_missing | objectCode | 按任务应交快照查询未交 |
| plan_reschedule | objectCode、parameterVersion | 引用服务端已确定的任务及改期参数，等待确认 |
| plan_missing_reschedule | objectCode、parameterVersion | 同一任务查询未交→引用改期参数→等待确认 |
| decline_workflow | 无 | 不执行 |

只有页面作业工具额外接收objectSelection（bound/ask）；页面范围工具保留period:null以清除旧筛选。全部声明严格拒绝额外字段。旧入口与页面入口均使用按工具职责的schema，均无dueAt工具参数；人类补参表单和服务端存储仍使用原领域schema，二者不混淆。

对象、范围、截止仍由本地规则/本人卡片确定，模型不得更改。任务与截止均明确时，复用proposalSnapshot签发绑定owner/session/thread/generation/target/dueAt的parameterVersion；规划模型可引用或省略表示本次固定引用。引用不符直接拒绝；返回后再次读取服务端版本，防止模型等待期间参数被改。没有日期或对象时不签发版本，走原补参节点，不让模型补造。提案节点继续原协议，最终写入仍须本人确认。

两个合法规划仍先逐个校验，再经原有限组合归并为一个图意图。日期/对象/时段/版本冲突、未知工具、未知字段均拒绝；不取第一项、不并行执行、不忽略多余字段。明确“查未交并改期”仍检查请求完整性，单读规划不能漏掉写提案，否定修改仍只读。

## 显式协议迁移与测试证据

原5份直接相关测试逐字节归档于outputs/teacher-ai-planning-parameters/original-tests，旧行为日志tests.log保留（过渡版本854全绿）；这份过渡版本随后按用户新授权移除了旧入口宽解析，不能当作最终整改验收。

旧入口曾允许plan_missing携带from/to并丢弃这些范围，或允许plan_reschedule携带dueAt；新版这些字段与职责无关，均在规划校验阶段拒绝。保留原样坏响应作为拒绝用例；新版成功夹具独立构造对象/版本引用，绝不改写历史真实响应。原workflow-cases.ts领域案例与SHA不变，评估HTTP替身按新协议生成引用，原数据库、确认、权限及幂等断言不变。

原首次新增回归24项9失败/15通过（red.log）；页面阶段相关52项通过。全入口切换后原5文件122项中37失败/85通过（legacy-protocol-red.log），直接证明协议收紧可被旧夹具检测。所有失败日志保留。最终结果以本节后续实测记录及verification.json为准。

最终实测：新增planning-parameters.test.ts **28项全绿**；直接相关旧5文件123项（原122＋新增旧样本拒绝1项），原业务断言保留。全量`npm test` **78文件859项通过、skip0、退出0、74.94秒**；`npm run typecheck`、`npm run build`与`git diff --check`均退出0。构建保留原大包/无效动态import提示，dist/classdesk/.dev.vars不存在。

实际新构建运行固定七案例的原离线运行器：`node worker/teacher-ai/copilot-glm-run.mjs --offline-check --output outputs/teacher-ai-planning-parameters/offline-chain-v2`，退出0；7案例通过、9次HTTP替身、realGLM=false、Key读取0、providerNetworkCalls=0。真实鉴权/业务路由/LangGraph/Miniflare本地D1；十表指纹相同、commit0、没有confirm/下载请求。该证据覆盖自然合成原句续办、否定回只读、考勤下载卡、对象歧义及双规划；不能称真实GLM通过。

最终日志：parameters-final.log、tests-final.log、typecheck-final.log、build-final.log、offline-chain-v2/receipt.json；源文件与原测试保护见preservation.json。初轮focused-1的续办代次断言问题、类型推断错误、contract-v2-focused残余旧夹具和恢复用例失败均保留，没有吞掉失败。

## 已保存任务的恢复规则

不迁移或重写任何历史响应、检查点和已提交步骤。存储中的领域参数含dueAt仍合法，与模型工具输入不同。

已经到达补参/确认的任务继续读取已有领域状态，重新鉴权并沿用现有来源/对象/有效期/确认摘要检查；不为了升级工具schema重新解释旧响应。已经提交的操作仍回查，不能重放。若原对象、日期或来源失效，沿用原冲突/重新确认规则。

需要重新进入规划节点的失败/续办任务按新契约重新规划。规划步骤缓存键加入planning-tools-v2，旧成功规划不能作为新调用契约的缓存命中；旧失败响应不会自动加工、重新归并为成功。原卡片无法继续时应显式纠正/补参或新建任务，不能静默改日期/对象。

新增隔离SQLite文件测试模拟旧格式缓存并关闭/重开连接：读取待确认任务不调用模型、不改旧缓存，随后仅在测试中以本人确认，重复/并发确认只提交一次；这是离线持久化/事务验证，不是真实GLM或浏览器停启验收。

恢复用例曾因固定Date=2026-10-19T04:00而SQLite真实时钟已到12:55导致租约过期；整组连续失败后改用单例诊断与独立SQL时钟核验（sqlite-wall-clock.json），再修正该执行夹具为既有2098未来时间。没有修改事务SQL墙钟保护或放松成功断言。真实失败回归仍固定原2026日期与原arguments，未被这一夹具修正影响。

## 离线执行与边界偏差

本轮没有调用真实GLM，没有手动读取或打印Key，没有提交/推送/部署或操作真实资料。但最初未加preload的红测及首轮相关测试启动时，Vite插件自动读取了.dev.vars（日志Using secrets defined in .dev.vars）；因此不能声称本轮绝对零凭据文件读取。模型HTTP均已替身隔离，该偏差已在对话说明。

发现后所有Vite测试/构建使用planning-offline-guard.mjs：在文件读取前以ENOENT拦截.dev.vars/.env，关闭dotenv回退和Wrangler metrics；原文件不移动、不修改。每进程guard报告记录阻止次数、实际凭据字节0及外部fetch拦截。离线模型HTTP只使用合成Key和.invalid地址，不加载真实运行器。

复跑前在PowerShell设置：

```powershell
$env:NODE_OPTIONS = '--import=file:///D:/project_codex/260912_classdesk_flow_schoolwork/worker/teacher-ai/planning-offline-guard.mjs'
$env:CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV = 'false'
$env:WRANGLER_SEND_METRICS = 'false'
$env:TEACHER_AI_OFFLINE_GUARD_DIR = "$PWD/outputs/teacher-ai-planning-parameters"
$env:TEACHER_AI_EVALUATION_DIR = "$PWD/outputs/teacher-ai-planning-parameters/evaluation-recheck"
```

然后运行相关vitest、npm test、npm run typecheck、npm run build、git diff --check。输出目录必须存在，评估目录独立，保留所有旧证据；不要设置真实模型批准标识。构建结束检查dist/classdesk/.dev.vars不存在。

## 仅受影响场景的真实复验预案，尚未授权

拟用glm-4.5-air原端点https://open.bigmodel.cn/api/paas/v4/chat/completions，仅新建隔离合成账号/作业/D1；不复制旧库。固定两轮：引用合成作业后“帮我瞅瞅这份还差谁没交呀”，接着“把这份延到2026-10-27晚上八点”。第一轮核对未交统计；第二轮核对对象、参数版本、北京时间20:00/UTC12:00、原新截止及文件影响，停在待本人确认。

预计且最多3次HTTP（查询规划1＋续办规划1＋引用提案1），拟累计18,000 token上限。离线新契约同链实际请求约5841/5978/2274 UTF8字节，输出各限1600；不是provider token。真实用量暂估约5千–7千token；保守准入按每请求字节＋4096＋1600预留，剩余不足不发送；provider usage只累计一次。此预算按本次链路拟定，不继承先前额度。

失败、补参不符合预期、未知usage、超时、隐私哨兵、参数冲突或预算上限即停，不重试/换模型/修响应。不发送confirm、resume或下载接口；核对业务十表指纹和提交0，保留脱敏请求、实际响应字段、usage及SHA。固定日期已到或配置不符则读取Key前/发送前停止并重审，不静默换日期。

这是待批准方案，本轮不执行、不读取Key。原7案例运行器没有子集开关，不能用它冒充3HTTP小范围复验；若后续获批，先准备独立的两轮专用运行器并离线自检，再按本次新批准标识运行。其余考勤、否定、歧义和双规划仍未获得新增真实模型验收；不因本轮离线绿而宣称生产可用。
