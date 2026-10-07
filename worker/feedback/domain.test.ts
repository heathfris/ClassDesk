import { describe, expect, it } from "vitest";
import { buildIssueBody, parseDraft, redactFeedback, reviewToken, verifyReviewToken } from "./domain";

const draft = { decision: "auto", kind: "bug", title: "手机上传后进度一直停留在处理中", observed: "上传压缩包后进度没有结束。", steps: ["在手机上选择压缩包并上传"], expected: "上传完成后显示提交结果。", missing: ["手机型号和浏览器", "发生时间"], reason: "描述了明确的故障现象", duplicateNumber: null };

describe("feedback issue drafts", () => {
  it("keeps a concrete bug automatic but sends improvements to review", () => {
    expect(parseDraft(JSON.stringify(draft), []).decision).toBe("auto");
    expect(parseDraft(JSON.stringify({ ...draft, kind: "improvement" }), []).decision).toBe("candidate");
    expect(parseDraft(JSON.stringify({ ...draft, steps: [] }), []).decision).toBe("candidate");
  });
  it("rejects malformed output and duplicate numbers outside the supplied issues", () => {
    expect(() => parseDraft('{"decision":"auto"}', [])).toThrow();
    expect(() => parseDraft(JSON.stringify({ ...draft, decision: "duplicate", duplicateNumber: 999 }), [12])).toThrow();
    expect(parseDraft(JSON.stringify({ ...draft, decision: "duplicate", duplicateNumber: 12 }), [12]).duplicateNumber).toBe(12);
  });
  it("redacts roster identities, contact details, URLs and secrets before publication", () => {
    const raw = "学生甲 2099000123 手机13900000000 联系a@example.test 地址https://host.test/?token=abc Bearer secret123 Cookie: classdesk_session=secret 请修复上传卡住";
    const safe = redactFeedback(raw, ["学生甲", "2099000123"]);
    for (const sensitive of ["学生甲", "2099000123", "13900000000", "a@example.test", "host.test", "secret123", "classdesk_session=secret"]) expect(safe).not.toContain(sensitive);
    expect(safe).toContain("请修复上传卡住");
  });
  it("renders missing details without inventing a cause or claiming reproduction", () => {
    const body = buildIssueBody(parseDraft(JSON.stringify(draft), []), "任务", "feedback-1");
    expect(body).toContain("手机型号和浏览器");
    expect(body).toContain("用户反馈，尚未复现核实");
    expect(body).toContain("<!-- classdesk-feedback:feedback-1 -->");
    expect(body).not.toContain("根因");
  });
  it("keeps useful diagnostics without asking for credentials or personal details", () => {
    const missing = ["修改前的旧密码", "修改后的新密码", "Cookie 和 Session", "API Key", "Authorization token", "账号名称与学号", "姓名、邮箱和手机号", "身份证和家庭地址", "手机型号和浏览器", "发生时间"];
    const parsed = parseDraft(JSON.stringify({ ...draft, missing: missing.slice(0, 8) }), []);
    expect(parsed.missing).toEqual([]);
    expect(parsed.decision).toBe("auto");
    const safe = parseDraft(JSON.stringify({ ...draft, missing: [missing[0], ...missing.slice(8)] }), []);
    expect(safe.missing).toEqual(["手机型号和浏览器", "发生时间"]);
  });
  it("also removes sensitive requests when rendering an already stored draft", () => {
    const body = buildIssueBody({ ...draft, decision: "candidate", kind: "bug", missing: ["修改前的旧密码", "修改后的新密码", "发生时间"] }, "账号设置", "feedback-stored");
    expect(body).not.toContain("旧密码");
    expect(body).not.toContain("新密码");
    expect(body).toContain("发生时间");
  });
  it("filters credential key names in both new and already stored drafts", () => {
    const missing = ["请提供 classdesk_session 的值", "请提供 access_token", "发生时间"];
    expect(parseDraft(JSON.stringify({ ...draft, missing }), []).missing).toEqual(["发生时间"]);
    const body = buildIssueBody({ ...draft, decision: "candidate", kind: "bug", missing }, "账号设置", "feedback-stored-keys");
    expect(body).not.toContain("classdesk_session");
    expect(body).not.toContain("access_token");
    expect(body).toContain("发生时间");
  });
  it("redacts passwords expressed in natural language before external processing", () => {
    for (const raw of ["我把密码改为 Abcd1234 后无法登录", "我把密码改为了 Abcd1234 后无法登录", "密码修改为 Abcd1234 后无法登录", "初始密码是 1234，登录失败", "密码设置为 abcXYZ123 后无法登录"]) {
      const safe = redactFeedback(raw);
      for (const secret of ["Abcd1234", "1234", "abcXYZ123"]) expect(safe).not.toContain(secret);
      expect(safe).toContain("登录");
    }
  });
  it("redacts all cookie fields while preserving the following problem description", () => {
    const raw = "Cookie: theme=light; classdesk_session=syntheticcredential; other_session=anothercredential\n反馈：上传失败";
    const safe = redactFeedback(raw);
    expect(safe).not.toContain("syntheticcredential");
    expect(safe).not.toContain("anothercredential");
    expect(safe).toContain("上传失败");
    expect(redactFeedback("Cookie: classdesk_session=secret 请修复上传卡住")).toContain("请修复上传卡住");
  });
  it("binds review signatures to one feedback and its expiration", async () => {
    const token = await reviewToken("a".repeat(32), "id-1", "2026-10-14T00:00:00.000Z");
    expect(await verifyReviewToken("a".repeat(32), "id-1", "2026-10-14T00:00:00.000Z", token)).toBe(true);
    expect(await verifyReviewToken("a".repeat(32), "id-2", "2026-10-14T00:00:00.000Z", token)).toBe(false);
    expect(await verifyReviewToken("a".repeat(32), "id-1", "2026-10-15T00:00:00.000Z", token)).toBe(false);
  });
});
