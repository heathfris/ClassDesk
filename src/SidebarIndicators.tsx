import { useEffect, useState } from "react";
import type { Assignment } from "./Assignments";
import type { CheckInTask } from "./StudentAttendance";

export function StatusRing({ status, startedAt = 0, tasks }: { status?: "idle" | "sending" | "sent" | "failed"; startedAt?: number; tasks?: CheckInTask[] }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    setNow(Date.now());
    if (status !== "sending" && !tasks?.length) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [status, tasks]);
  const task = tasks?.filter((item) => !item.checkedIn && Date.parse(item.opensAt) <= now && Date.parse(item.closesAt) > now)
    .sort((a, b) => Date.parse(a.closesAt) - Date.parse(b.closesAt))[0];
  if (!task && (!status || status === "idle")) return null;
  const progress = task ? Math.max(0, Math.min(1, (now - Date.parse(task.opensAt)) / Math.max(1, Date.parse(task.closesAt) - Date.parse(task.opensAt))))
    : status === "sending" ? Math.max(.08, Math.min(.95, 1 - Math.exp(-(now - startedAt) / 6000))) : 1;
  const remaining = task ? Math.max(0, Math.ceil((Date.parse(task.closesAt) - now) / 1000)) : 0;
  const label = task ? `签到剩余 ${Math.floor(remaining / 60)} 分 ${remaining % 60} 秒` : status === "sending" ? "反馈发送中，等待服务器确认" : status === "sent" ? "反馈已发送" : "反馈发送未确认或失败，点击查看记录";
  return <span className={`nav-status-ring ${status ?? "countdown"}`} role="img" aria-label={label} title={label}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><circle className="ring-track" cx="12" cy="12" r="9" /><circle className="ring-fill" cx="12" cy="12" r="9" pathLength="100" strokeDasharray="100" strokeDashoffset={100 * (1 - progress)} />
      {status === "sent" && <path className="ring-mark" d="m7.5 12 3 3 6-6" />}
      {status === "failed" && <path className="ring-mark" d="m8.5 8.5 7 7m0-7-7 7" />}
    </svg>
  </span>;
}

export function TaskDot({ assignments, kind }: { assignments: Assignment[]; kind: Assignment["kind"] }) {
  const [now, setNow] = useState(Date.now());
  const pending = assignments.filter((task) => task.kind === kind && task.bucket === "pending" && !task.submission && Date.parse(task.dueAt) > now);
  useEffect(() => {
    if (!pending.length) return;
    const nextDeadline = Math.min(...pending.map((task) => Date.parse(task.dueAt)));
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(2_147_483_647, Math.max(1, nextDeadline - Date.now())));
    return () => window.clearTimeout(timer);
  }, [assignments, kind, now]);
  return pending.length ? <span className="nav-task-dot" role="img" aria-label={`${pending.length} 项待提交${kind}`} title={`${pending.length} 项待提交${kind}`} /> : null;
}
