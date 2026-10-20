import { z } from "zod";
import { dailyParams } from "./daily-policy";
export const workflowKinds = ["summary_export", "missing_reschedule", "missing", "attendance_export", "summary", "reschedule", "assignment_create", "assignment_publish"] as const;
export type WorkflowKind = typeof workflowKinds[number];
export const workflowParams = dailyParams.extend({ dueAt: z.string().max(40).optional() });
export const resolutionParams = workflowParams.extend({ period: z.enum(["morning", "afternoon"]).nullable().optional() });
export type WorkflowParams = z.infer<typeof workflowParams>;
export type Workflow = {
  id: string; owner_id: string; session_id: string; graph_thread_id: string; generation: number;
  kind: WorkflowKind | null; request_safe: string; params_json: string; refs_json: string; needs_json: string;
  created_at: string; updated_at: string;
  copilot_context_id?: string | null;
};
export type WorkflowStep = { id: string; workflow_id: string; generation: number; ordinal: number; tool: string; label: string; status: string; cache_key: string; params_json: string; result_json: string | null; artifact_task_id: string | null; export_id: string | null };
