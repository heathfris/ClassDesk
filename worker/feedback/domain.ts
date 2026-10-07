export type Draft = {
  decision: "auto" | "candidate" | "duplicate" | "ignore";
  kind: "bug" | "improvement" | "other";
  title: string;
  observed: string;
  steps: string[];
  expected: string;
  missing: string[];
  reason: string;
  duplicateNumber: number | null;
};

export function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
}

export function redactFeedback(value: string, identities: string[] = []): string {
  let text = value;
  for (const identity of [...new Set(identities)].filter((item) => item.length >= 2).sort((a, b) => b.length - a.length)) text = text.split(identity).join("[身份已隐藏]");
  return text
    .replace(/https?:\/\/[^\s<>]+/gi, "[链接已隐藏]")
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "[邮箱已隐藏]")
    .replace(/\bBearer\s+[^\s]+/gi, "[凭据已隐藏]")
    .replace(/\bcookie\s*[:=：]\s*[\w.-]+\s*=\s*(?:"[^"\r\n]*"|[^;\s]+)(?:[ \t]*;[ \t]*[\w.-]+[ \t]*=\s*(?:"[^"\r\n]*"|[^;\s]+))*/gi, "[凭据已隐藏]")
    .replace(/\b[\w.-]*session[\w.-]*\s*=\s*[^;\s]+/gi, "[凭据已隐藏]")
    .replace(/密码\s*(?:(?:设置|修改|更改|改|设)(?:为|成)|是|为)了?\s*["'“‘]?[^\s，。；;、"'”’]+["'”’]?/g, "[凭据已隐藏]")
    .replace(/(?:cookie|password|密码|token|api[_ -]?key|secret)\s*[:=：]\s*[^\s]+/gi, "[凭据已隐藏]")
    .replace(/\b\d{6,}[\dXx]*\b/g, "[号码已隐藏]")
    .replace(/(?:姓名|学号|电话|手机号|身份证|住址|家庭地址)\s*[:：=]\s*[^\s，。；;]+/g, "[个人信息已隐藏]")
    .replace(/@[\w-]+/g, "[提及已隐藏]")
    .replace(/<[^>]*>/g, "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
}

function field(value: unknown, max: number, required = false, identities: string[] = []): string {
  if (typeof value !== "string" || value.length > max || (required && !value.trim())) throw new Error("invalid_draft");
  return redactFeedback(value.trim(), identities);
}

function list(value: unknown, identities: string[]): string[] {
  if (!Array.isArray(value) || value.length > 8) throw new Error("invalid_draft");
  return value.map((item) => field(item, 300, true, identities));
}

function safeMissingDetails(details: string[]): string[] {
  return details.filter((detail) => !/密码|口令|密钥|秘钥|凭据|验证码|学号|姓名|手机号|电话|邮箱|身份证|住址|家庭地址|账号|账户|用户名|password|cookie|token|secret|authorization|api[_ -]?key|session|credential/i.test(detail));
}

export function parseDraft(content: string, duplicateNumbers: number[], identities: string[] = []): Draft {
  if (content.length > 12000) throw new Error("invalid_draft");
  const value = JSON.parse(content) as Record<string, unknown>;
  if (!value || !["auto", "candidate", "duplicate", "ignore"].includes(String(value.decision)) || !["bug", "improvement", "other"].includes(String(value.kind))) throw new Error("invalid_draft");
  const draft: Draft = {
    decision: value.decision as Draft["decision"], kind: value.kind as Draft["kind"],
    title: field(value.title, 80, true, identities).replace(/[\r\n]/g, " "), observed: field(value.observed, 1200, false, identities),
    steps: list(value.steps, identities), expected: field(value.expected, 600, false, identities), missing: safeMissingDetails(list(value.missing, identities)), reason: field(value.reason, 400, true, identities),
    duplicateNumber: value.duplicateNumber === null ? null : Number(value.duplicateNumber),
  };
  if (draft.decision === "duplicate" && (!Number.isInteger(draft.duplicateNumber) || !duplicateNumbers.includes(draft.duplicateNumber!))) throw new Error("invalid_duplicate");
  if (draft.decision !== "duplicate" && value.duplicateNumber !== null) throw new Error("invalid_duplicate");
  if (draft.decision === "auto" && (draft.kind !== "bug" || !draft.steps.length || !draft.observed || !draft.expected || /待补充|不明确|未知/.test(draft.observed + draft.expected))) draft.decision = "candidate";
  return draft;
}

export function buildIssueBody(draft: Draft, page: string, id: string): string {
  const missing = safeMissingDetails(draft.missing);
  return [
    "用户反馈，尚未复现核实。", `所在功能：${page || "工作台"}`,
    "", "## 反馈现象", draft.observed || "待补充",
    "", "## 用户提供的操作步骤", draft.steps.length ? draft.steps.map((step, index) => `${index + 1}. ${step}`).join("\n") : "待补充",
    "", "## 期望结果", draft.expected || "待补充",
    "", "## 待补充信息", missing.length ? missing.map((item) => `- ${item}`).join("\n") : "暂无；仍需复现核实。",
    "", `匿名反馈编号：${id}`, `<!-- classdesk-feedback:${id} -->`,
  ].join("\n");
}

async function signingKey(secret: string) {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function reviewToken(secret: string, id: string, expires: string): Promise<string> {
  const signed = await crypto.subtle.sign("HMAC", await signingKey(secret), new TextEncoder().encode(`${id}\n${expires}`));
  return [...new Uint8Array(signed)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function verifyReviewToken(secret: string, id: string, expires: string, token: string): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/.test(token)) return false;
  const signature = Uint8Array.from(token.match(/../g)!, (byte) => parseInt(byte, 16));
  return crypto.subtle.verify("HMAC", await signingKey(secret), signature, new TextEncoder().encode(`${id}\n${expires}`));
}
