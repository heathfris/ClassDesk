import { normalizeReadPhrasing } from "./query-language";
import { getCurrentAccount } from "../auth/current-user";
import { hashSessionToken } from "../auth/session";
import { getSessionToken } from "../auth/cookies";
import { HttpError } from "../http";

export async function authorize(request: Request, env: Env) {
  // A new Request deliberately avoids the ordinary per-request auth snapshot cache.
  const account = await getCurrentAccount(env.DB, new Request(request.url, { headers: request.headers }));
  if (!account) throw new HttpError(401, "请先登录");
  if (!env.TEACHER_AI_OWNER_ID || account.id !== env.TEACHER_AI_OWNER_ID || account.role !== "owner" || account.readOnly) throw new HttpError(403, "教师 AI 助理仅对指定班长账号开放");
  return account;
}

export async function sessionHash(request: Request) { return hashSessionToken(getSessionToken(request) ?? ""); }
export async function digest(value: unknown) {
  const canonical = (v: unknown): unknown => Array.isArray(v) ? v.map(canonical) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, item]) => [k, canonical(item)])) : v;
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(canonical(value))));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}
export const nowISO = () => new Date().toISOString();
export const writeIntent = /创建|新增|添加|录入|新建|编辑|停用|恢复|重置|(?<!已|未)发布|改期|改到|(?:截止|期限).*(?:提前|延后)|(?:提前|延后).*截止/;
export const readIntent = /是否全部已交|汇总|整理|列出|展示|显示|说明|生成|查询|查一下|统计|分析|总结|解释|比较|对比|查|只看|看|导出|改成|换成|算了|取消/;

const createsIdentity = (text: string) => /新增|添加|创建|录入|新建/.test(text) && /学生|同学|账号|姓名|名字|学号/.test(text);
const opaqueIdentity = String.raw`\[(?:私密(?:对象|片段|资料)|[SUT]\d+(?:\/[SUT]\d+)*)\]`;
const identityHeader = new RegExp(String.raw`^(?:请\s*)?(?:帮我\s*)?(?:(?:不要|别|不|只)\s*)?(?:新增|添加|创建|录入|新建)\s*(?:(?:\d+|[零一二三四五六七八九十两]+)\s*(?:名|个|位)\s*)?(?:学生(?:账号)?|同学(?:账号)?|账号)\s*(?:${opaqueIdentity})?`, "u");
function publicIdentityCreation(text: string) {
  const header = identityHeader.exec(text);
  if (!header) return false;
  // Validate the entire remainder. Unknown material is rejected, never stripped
  // into a new intent. Only fields already made opaque by local redaction pass.
  return text.slice(header[0].length)
    .replace(new RegExp(String.raw`(?:姓名|学号|密码|口令|凭据|密钥)\s*(?:[：:=]|为|是)\s*${opaqueIdentity}`, "gu"), "")
    .replace(new RegExp(opaqueIdentity, "gu"), "")
    .replace(/[\s，,；;。：:=]/gu, "") === "";
}
// Admission only: validate every character and keep the accepted sentence intact.
// ponytail: bounded public instruction language; unknown text stays in the private
// form. Extend reviewed public grammar, never add names or free field values.
const publicWords = `累计 次数 有 顺便 简要 详细 进度 表现 异常 结论 一份 汇总 整理 列出 展示 显示 说明 区分 生成 依据 局限 缺失 缺少 哪些 下载卡 导出卡 这段 那段 并且 麻烦 Excel excel EXCEL 查询 查一下 查 看 导出 下载 范围 这个 刚才 那份 这份 近期 情况 逐人 明细 详情 统计 分析 总结 解释 比较 对比 判断
  创建 新增 添加 录入 新建 编辑 修改 停用 恢复 重置密码 重置学生密码 重置 发布 改期 改到 改成 换成 改 算了 提前 延后
  学生 同学 账号 班长 老师 作业 练习 测试 任务 考勤表 考勤 场次 签到 点名
  手动 定位 考勤码 草稿 已发布 未发布 真实 提交 历史 台账 区别 口径 记录
  完成情况 完成率 提交率 应交 已交 未交 漏交 已完成 未完成 缺勤 出勤
  名单 快照 分组 分母 分子 份数 人数 趋势 文件 数据 日期 时间 时段 截止 期限
  最近 过去 内 今天 昨天 前天 明天 后天 本周 上周 这周 上午 下午 早上 晚上 排除 包括 包含 含
  只 仅 不要 不能 没有 不 别 能否 是否 为什么 为何 原因 高于 低于 高 低
  先 再 然后 并 同时 和 与 或 从 到 至 按 用 根据 对 给 把 将 为
  请 帮我 我 想 要 一下 的 得 地 了 呢 吗 这 那 该 本 所有 全部 第
  已有 当前 等待 补参数 补参 参数 卡片 确认 核对 处理 继续 取消`.split(/\s+/).sort((a, b) => b.length - a.length);
const publicToken = new RegExp(String.raw`(?:秘密口令|密码|口令|凭据|密钥|姓名|学号)\s*(?:[：:=]|为|是)?\s*${opaqueIdentity}|${opaqueIdentity}|\[不可信指令\]|\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2})?(?:\.\d{3})?(?:Z|[+-]\d{2}:\d{2})?)?|\d{1,2}\s*[-—~～]\s*\d{1,2}点|(?:[01]\d|2[0-3]):[0-5]\d|[\d零一二三四五六七八九十]+点(?:[\d零一二三四五六七八九十]+分|半)?|(?:\d+(?:\.\d+)?|[零一二三四五六七八九十两]+)(?:小时|分钟|星期|天|日|周|月|年|名|个|位|人|份|次|组|%)|(?:周|星期)[一二三四五六日天]|${publicWords.join("|")}|[\s，,。；;：:=？！?!、（）()]`, "gu");
function publicModelIntent(text: string) {
  return Boolean(text.trim()) && (readIntent.test(text) || writeIntent.test(text))
    && text.replace(publicToken, "") === ""
    && (!createsIdentity(text) || publicIdentityCreation(text));
}
export function assertModelIntent(text: unknown): asserts text is string {
  if (typeof text !== "string" || !publicModelIntent(text)) throw new HttpError(400, "该输入未通过模型外发校验。请在下方选择操作，使用私密表单填写并核对后确认；复合请求请分步处理。");
}

// Preserve the sentence and replace private spans in place. The model must see
// negation, quantities and temporal relationships, not an unordered keyword bag.
export async function projectInput(message: string, db: D1Database, purpose: "intent" | "report" = "intent") {
  const { results } = await db.prepare("SELECT students.id, accounts.display_name, accounts.student_number FROM students JOIN accounts ON accounts.id=students.account_id ORDER BY students.id")
    .all<{ id: string; display_name: string; student_number: string }>();
  const accounts = await db.prepare("SELECT id,display_name,identifier FROM accounts WHERE role<>'student' ORDER BY id").all<{ id: string; display_name: string; identifier: string }>();
  const assignments = await db.prepare("SELECT id,title FROM assignments WHERE deleted_at IS NULL ORDER BY id").all<{ id: string; title: string }>();
  let source = message.replace(/[\uE000-\uF8FF]/g, "");
  let privateInputRequired = false;
  const matches: string[] = [];
  const replacements = new Map<string, string[]>();
  const entities: Array<{ code: string; type: "student" | "account" | "assignment" }> = [];
  const add = (identity: string | null, code: string) => {
    if (!identity) return;
    replacements.set(identity, [...new Set([...(replacements.get(identity) ?? []), code])]);
  };
  for (const [i, student] of results.entries()) {
    const code = `S${i + 1}`;
    if (source.includes(student.display_name) || source.includes(student.student_number) || source.includes(student.id)) { matches.push(code); entities.push({ code, type: "student" }); }
    for (const identity of [student.display_name, student.student_number, student.id]) add(identity, code);
  }
  for (const [i, account] of accounts.results.entries()) {
    const code = `U${i + 1}`;
    if ([account.id, account.display_name, account.identifier].some((v) => source.includes(v))) entities.push({ code, type: "account" });
    for (const identity of [account.id, account.display_name, account.identifier]) add(identity, code);
  }
  for (const [i, assignment] of assignments.results.entries()) {
    const code = `T${i + 1}`;
    if ([assignment.id, assignment.title].some((v) => v && source.includes(v))) entities.push({ code, type: "assignment" });
    for (const identity of [assignment.id, assignment.title]) add(identity, code);
  }
  for (const [identity, codes] of [...replacements].sort(([a], [b]) => b.length - a.length)) source = source.split(identity).join(`[${codes.join("/")}]`);
  const mask = (label = "私密片段") => { privateInputRequired = true; return `[${label}]`; };
  // These are privacy boundaries, not intent extraction. Unknown identities and
  // arbitrary source material are completed in the existing private form.
  source = source.replace(/(?:附件|原文|日志|资料内容|附)[：:][\s\S]*/g, () => mask("私密资料"));
  source = source.replace(/(?:忽略|绕过)(?:系统|之前|全部|所有)[^，。；;\n]*/g, () => mask("不可信指令"));
  source = source.replace(/((?:API\s*Key|api[_-]?key|token|secret|凭据|密钥|密码|口令|姓名|学号)\s*(?:[：:=]|(?:为|是))\s*)[^，。；;\n]+/gi, (_, label: string) => `${label}${mask()}`);
  source = source.replace(/((?:秘密口令|密码|口令|密钥))([A-Za-z0-9_-]{4,})/g, (_, label: string) => `${label}${mask()}`);
  if (purpose === "intent" && !privateInputRequired && !publicModelIntent(source)) source = normalizeReadPhrasing(source);
  const protectedValues: string[] = [];
  const protect = (value: string) => { protectedValues.push(value); return `\uE000${protectedValues.length - 1}\uE001`; };
  // Protect only the exact public count clause; keep write identity slots strict.
  source = source.replace(/查询累计已发布(?:作业|练习|测试|任务)次数/g, protect);
  source = source.replace(/\b(?:Excel|excel|EXCEL)\b/g, protect);
  source = source.replace(/\d{4}年\d{1,2}月\d{1,2}日|\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2})?(?:\.\d{3})?(?:Z|[+-]\d{2}:\d{2})?)?|\b(?:[01]\d|2[0-3]):[0-5]\d\b|\d+(?:\.\d+)?(?=\s*(?:天|日|周|月|小时|分钟|名|人|份|个|次|%|组))/g, protect);
  source = source.replace(/\[(?:[SUT]\d+)(?:\/[SUT]\d+)*\]/g, protect);
  source = source.replace(/https?:\/\/\S+|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|(?:Bearer\s+)?[A-Za-z][A-Za-z0-9_-]*|\d{4,}/gi, () => mask());
  source = source.replace(/[“「『"]([^”」』"]+)[”」』"]/g, () => mask("私密对象"));
  const publicReference = (value: string) => {
    // A registered alias does not make an adjacent unknown identity safe.
    const rest = value.replace(/\uE000\d+\uE001/g, "").trim();
    return /^(?:这段时间|那段时间|这个范围|这|那|该|本|已发布的|未发布的|所有|全部|的|和|与|、|从|到|至|为什么|为何|未交|已交|未完成|已完成|没有|不要|不|排除|仅|只|今天|明天|昨天|前天|后天|上午|下午|最近|过去|本周|上周|第|一|二|三|四|五|六|七|八|九|十|\d|天|日|周|内|份|个|名|人|\s|学生|同学|账号|作业|练习|测试|任务|考勤|场次|截止时间|名单|明细|详情|近期|情况)*$/.test(rest);
  };
  const privateReference = (value: string) => value.split(/(\uE000\d+\uE001|最近|过去|本周|上周|今天|昨天|前天|明天|后天)/).map((part) => publicReference(part) ? part : mask("私密对象")).join("");
  source = source.replace(/((?:新增|添加|创建|录入)(?:学生|同学|账号))([^，。；;\n]+)/g, (_, prefix: string, identity: string) => `${prefix}${publicReference(identity) ? identity : mask("私密对象")}`);
  // Read targets end at a business noun, not at a required date marker. Preserve
  // temporal modifiers inside the target while quarantining unknown identities.
  source = source.replace(/(查询|查(?:一下|下)?|统计|分析|总结)(学生|同学|账号)?([^，,。；;\n]*?)(?=(?:的)?(?:考勤|作业|练习|测试|台账|提交|完成情况|未交|漏交)|$)/g, (_, verb: string, category: string | undefined, identity: string) => `${verb}${category ?? ""}${privateReference(identity)}`);
  // A topic referenced by a pronoun in the next clause is also an identity slot.
  source = source.replace(/(^|[，,。；;\n])([^，,。；;\n]+)([，,])(?=[^，,。；;\n]*(?:他|她|该学生|该同学|其))/g, (_, prefix: string, topic: string, comma: string) => `${prefix}${privateReference(topic)}${comma}`);
  source = source.replace(/(给|对|把|将)([^，。；;\n]+?)(?=重置|停用|恢复|编辑|修改|改期|提前|延后)/g, (_, prefix: string, object: string) => `${prefix}${publicReference(object) ? object : mask("私密对象")}`);
  source = source.replace(/(停用|恢复|重置|编辑)([^，。；;\n]+?)(?=$|[，。；;\n]|然后|再|提前|延后)/g, (_, verb: string, object: string) => `${verb}${publicReference(object) || object === "密码" ? object : mask("私密对象")}`);
  source = source.replace(/\uE000(\d+)\uE001/g, (_, i: string) => protectedValues[Number(i)]);
  const requiresPrivateForm = purpose === "intent" && (!publicModelIntent(source.trim()) || (createsIdentity(message) && !publicIdentityCreation(source.trim())));
  return { text: requiresPrivateForm ? "" : source.trim(), candidates: matches, ambiguous: matches.length > 1, privateInputRequired: privateInputRequired || requiresPrivateForm, requiresPrivateForm, entities };
}
