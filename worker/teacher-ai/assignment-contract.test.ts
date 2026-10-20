import { expect, it } from "vitest";
import { planningSchema } from "./planning-tools";
import { normalizeWorkflowPlan } from "./workflow-planning";
import { workflowDue } from "./workflow-time";

it("offers disjoint strict create and publish contracts with no model-generated form or dates", () => {
  for (const page of [true, false]) {
    expect(planningSchema("assignment_create", page).parse({})).toEqual({});
    expect(planningSchema("assignment_publish", page).parse({objectCode:"T1"})).toEqual({objectCode:"T1"});
    for (const field of ["from","to","dueAt","title","note","targetStudentIds","parameterVersion","objectSelection","unknown"]) {
      expect(planningSchema("assignment_create", page).safeParse({[field]:"deny"}).success).toBe(false);
      expect(planningSchema("assignment_publish", page).safeParse({objectCode:"T1",[field]:"deny"}).success).toBe(false);
    }
  }
});
it("detects a missing creation or publication intent instead of marking a query complete", () => {
  for (const name of ["plan_summary", "plan_missing", "decline_workflow"]) expect(()=>normalizeWorkflowPlan([{name,args:{}}],false,"创建作业草稿",{},[],null)).toThrow(/incomplete_request/);
  expect(()=>normalizeWorkflowPlan([{name:"plan_assignment_create",args:{}}],false,"发布这个草稿",{objectCode:"T1"},["T1"],null)).toThrow(/incomplete_request/);
  expect(normalizeWorkflowPlan([{name:"plan_assignment_create",args:{}}],false,"发布明天早上7-9点的任务",{},[],null).name).toBe("plan_assignment_create");
});
it("rejects mixed new writes, unrelated fields, local object conflicts and negation", () => {
  expect(()=>normalizeWorkflowPlan([{name:"plan_assignment_create",args:{}},{name:"plan_assignment_publish",args:{}}],false,"创建作业并发布",{},[],null)).toThrow();
  expect(()=>normalizeWorkflowPlan([{name:"plan_assignment_publish",args:{objectCode:"T2"}}],false,"发布这个草稿",{objectCode:"T1"},["T1","T2"],null)).toThrow(/conflict/);
  expect(()=>normalizeWorkflowPlan([{name:"plan_assignment_create",args:{title:"deny"}}],false,"创建作业",{},[],null)).toThrow(/invalid_arguments/);
  expect(()=>normalizeWorkflowPlan([{name:"plan_assignment_publish",args:{}}],false,"不要发布草稿",{},[],null)).toThrow(/unrequested_write/);
});
it("does not select one endpoint of a time window or competing times", () => {
  for (const text of ["明天早上7-9点","明天早上七到九点","明天07:00至09:00","明天早上7点到9点","明天7点或者9点"]) expect(workflowDue(text,"2098-10-20")).toBeUndefined();
  expect(workflowDue("明天早上9点","2098-10-20")).toBe("2098-10-21T01:00:00.000Z");
  expect(workflowDue("2098-10-21T20:00:00+08:00")).toBe("2098-10-21T12:00:00.000Z");
});
