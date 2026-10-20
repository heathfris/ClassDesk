export const actions = ["query", "attendance.create", "student.create", "student.edit", "student.disable", "student.enable", "student.reset_password", "assignment.create", "assignment.publish", "assignment.reschedule"] as const;
export type Action = typeof actions[number];
export type Params = Record<string, unknown>;
export type TaskRow = {
  id: string; owner_id: string; status: string; action: Action | null; params_json: string; missing_json: string;
  revision: number; confirmation_token: string | null; confirmation_digest: string | null; confirmation_expires: string | null;
  target_digest: string | null; summary: string | null; impact: string | null; result_json: string | null; error: string | null;
  attempt: string | null; lease_until: string | null; model_calls: number; tokens: number; active_ms: number;
  created_at: string; updated_at: string;
};
export const labels: Record<Action, string> = {
  query: "区间班务查询", "attendance.create": "创建考勤", "student.create": "新增学生", "student.edit": "编辑学生",
  "student.disable": "停用学生", "student.enable": "恢复学生", "student.reset_password": "重置学生密码",
  "assignment.create": "创建任务草稿", "assignment.publish": "发布任务", "assignment.reschedule": "更改截止时间",
};
