/// <reference types="node" />
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fixture } from "./fixture";
import { projectInput } from "./security";

describe("teacher AI preserves sanitized request semantics", () => {
  let f: Awaited<ReturnType<typeof fixture>>;
  beforeEach(async () => { f = await fixture(); });
  afterEach(() => f.sqlite.close());
  it("keeps negation instead of equating opposite requests", async () => {
    const no = await projectInput("不要发布作业", f.db);
    const yes = await projectInput("发布作业", f.db);
    expect(no).not.toEqual(yes);
    expect(no).toHaveProperty("text", "不要发布作业");
    expect(yes).toHaveProperty("text", "发布作业");
  });
  it("retains quantities, relative ranges and movement direction", async () => {
    const three = await projectInput("查询最近3天的考勤", f.db);
    const seven = await projectInput("查询最近7天的考勤", f.db);
    expect(three).not.toEqual(seven);
    expect(three).toHaveProperty("text", "查询最近3天的考勤");
    for (const text of ["把作业截止时间提前2天", "把作业截止时间延后2天", "只恢复1名学生，不要重置密码"]) expect(await projectInput(text, f.db)).toHaveProperty("text", text);
  });
  it("keeps private object references while removing identities and credentials", async () => {
    const projected = await projectInput("不要停用合成同名，给20990003重置密码；API Key=synthetic-secret-999，密码：私密口令", f.db);
    const serialized = JSON.stringify(projected);
    for (const secret of ["合成同名", "20990003", "synthetic-secret-999", "私密口令"]) expect(serialized).not.toContain(secret);
    expect(projected).toMatchObject({ candidates: ["S1", "S2", "S3"], ambiguous: true });
    expect(serialized).toContain("不要停用"); expect(serialized).toContain("S3");
  });
  it("quarantines unregistered identity slots for private form completion", async () => {
    const projected = await projectInput("给未登记姓名甲重置密码，延后2天再处理", f.db);
    expect(JSON.stringify(projected)).not.toContain("未登记姓名甲");
    expect(projected).toMatchObject({ privateInputRequired: true });
    expect(JSON.stringify(projected)).toContain("延后2天");
  });
  it("does not send new identities or mixed registered/unregistered object slots", async () => {
    for (const request of ["新增学生陌生甲", "查询陌生甲最近7天的考勤", "把陌生甲和合成学生三停用"]) {
      const projected=await projectInput(request,f.db);
      expect(JSON.stringify(projected)).not.toContain('陌生甲');
      expect(projected).toMatchObject({privateInputRequired:true});
    }
  });
  it("quarantines identity subjects without requiring dates or an object preposition", async () => {
    for (const request of ["查询陌生甲的考勤", "查询学生陌生甲的考勤", "查询同学陌生甲最近7天的考勤", "查一下陌生甲昨天的考勤", "陌生甲，请帮他重置密码"]) {
      const projected = await projectInput(request, f.db);
      expect(JSON.stringify(projected)).not.toContain("陌生甲");
      expect(projected.privateInputRequired).toBe(true);
      if (request.includes("昨天")) expect(projected.text).toContain("昨天");
    }
  });
  it("retains query filters and question words while quarantining identity slots", async () => {
    for (const text of ["查询最近3天未交作业", "分析为什么2098-10-16到2098-10-18的作业完成率低", "查询过去3天的考勤"]) {
      expect((await projectInput(text, f.db)).text).toBe(text);
    }
  });
});
