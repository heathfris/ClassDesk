import { z } from "zod";
import { HttpError } from "../http";
import { digest } from "./security";
import { workflowAccess } from "./workflow-services";
import { workflowParams } from "./workflow-types";
import { workflowInstant } from "./workflow-time";
import type { References } from "./daily-data";

// Model proposes intent by reference; the server owns the deadline.
export const proposalReference = z.object({ objectCode: workflowParams.shape.objectCode, parameterVersion: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict();
// Legacy dates are checked, never used as data sources.
export const legacyProposal = proposalReference.extend({ dueAt: z.string().max(40).optional() }).strict();
export async function proposalSnapshot(env: Env, request: Request, id: string, expectedVersion?: string) {
  const { w } = await workflowAccess(env, request, id, true);
  const p = workflowParams.parse(JSON.parse(w.params_json)), refs: References = JSON.parse(w.refs_json);
  const target = p.objectCode && refs[p.objectCode], dueAt = p.dueAt && workflowInstant(p.dueAt);
  if (!p.objectCode || !target || target.kind !== "assignment" || !dueAt) throw new HttpError(409, "请重新明确任务和截止日期、时间及时区");
  const parameterVersion = await digest({ workflow: w.id, owner: w.owner_id, session: w.session_id, thread: w.graph_thread_id, generation: w.generation, target: target.id, objectCode: p.objectCode, dueAt });
  if (expectedVersion && expectedVersion !== parameterVersion) throw new HttpError(409, "改期参数版本已改变，请重新核对");
  return { objectCode: p.objectCode, dueAt, parameterVersion };
}
