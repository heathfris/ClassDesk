import { HttpError } from "../http";
import { validRange } from "./daily-data";
import type { WorkflowParams } from "./workflow-types";

import type { PublicationKind } from "./query-language";

export type PublicationCountReport = {
  publicationCount: { kind: PublicationKind; total: number; scope: "range" | "retained"; from?: string; to?: string };
  summary: string; basis: string; limitations: string[];
};
export async function readPublicationCount(db: D1Database, kind: PublicationKind, p: WorkflowParams, unbounded: boolean): Promise<PublicationCountReport> {
  if (!unbounded) validRange(p);
  else if (p.from || p.to) throw new HttpError(409, "累计范围与旧日期冲突，请重新核对需求");
  const range = unbounded ? "" : " AND date(datetime(published_at,'+8 hours')) BETWEEN ? AND ?";
  const args = [kind, kind, ...(!unbounded ? [p.from!, p.to!] : [])];
  const row = await db.prepare(`SELECT count(*) AS total FROM assignments WHERE published_at IS NOT NULL AND (?='任务' OR kind=?)${range}`).bind(...args).first<{ total: number }>();
  const total = Number(row?.total ?? 0);
  return {
    publicationCount: { kind, total, scope: unbounded ? "retained" : "range", ...(!unbounded ? { from: p.from, to: p.to } : {}) },
    summary: unbounded ? `当前保留的已发布${kind}共${total}次。` : `${p.from}至${p.to}（北京时间）发布、且当前仍保留的${kind}共${total}次。`,
    basis: "按记录中已发布过的任务计数，每条任务计一次；不含未发布草稿。包含仍保留记录的回收站及逻辑删除任务；恢复同一任务不重复计次。日期筛选按北京时间的实际发布时间，不按布置日期。",
    limitations: ["已彻底清理的历史无法追溯，当前结果不能当作完整历史累计发布次数。", "历史台账格数、学生提交文件数及同一任务的重复发布操作均不作为发布次数。"],
  };
}
