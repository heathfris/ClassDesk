import { useEffect, useState } from "react";

interface AssignmentStatus {
  id: string;
  title: string;
  assignedOn: string;
  kind: "练习" | "作业";
  dueAt: string;
  groups: Array<{
    groupNumber: number;
    members: Array<{ studentId: string; name: string; submittedAt: string | null }>;
  }>;
}

const groupNames = ["零", "一", "二", "三", "四", "五", "六"];

export default function SubmissionStatus() {
  const [assignments, setAssignments] = useState<AssignmentStatus[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    fetch("/api/assignment-submissions", { credentials: "same-origin" })
      .then(async (response) => {
        const body = await response.json() as { assignments?: AssignmentStatus[]; error?: string };
        if (!response.ok) throw new Error(body.error ?? "读取提交情况失败");
        if (active) setAssignments(body.assignments ?? []);
      })
      .catch((reason) => active && setError(reason instanceof Error ? reason.message : "读取提交情况失败"))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, []);

  if (loading) return <p className="module-loading">正在读取提交情况…</p>;
  if (error) return <p className="error" role="alert">{error}</p>;
  const selected = assignments.find(({ id }) => id === selectedId) ?? assignments[0];
  if (!selected) return <section className="module-placeholder"><h2>暂无已发布任务</h2><p>发布任务后，这里会显示全班提交情况。</p></section>;
  const members = selected.groups.flatMap((group) => group.members);
  const submitted = members.filter((member) => member.submittedAt).length;

  return (
    <div className="submission-status">
      <section className="submission-overview">
        <label>选择任务<select aria-label="选择任务" value={selected.id} onChange={(event) => setSelectedId(event.target.value)}>
          {assignments.map((assignment) => <option key={assignment.id} value={assignment.id}>{assignment.title}</option>)}
        </select></label>
        <div><span>提交进度</span><strong>{submitted} / {members.length}</strong><small>截止 {new Date(selected.dueAt).toLocaleString("zh-CN", { hour12: false })}</small></div>
      </section>
      <div className="submission-groups">{selected.groups.map((group) => (
        <section className="group-assignment" key={group.groupNumber}>
          <header><div><span>GROUP {group.groupNumber}</span><h2>{groupNames[group.groupNumber]}组</h2></div><strong>{group.members.filter((member) => member.submittedAt).length} / {group.members.length} 已交</strong></header>
          <table>
            <thead><tr><th>学生</th><th>状态</th><th>提交时间</th></tr></thead>
            <tbody>{group.members.map((member) => <tr key={member.studentId}>
              <td>{member.name}</td>
              <td><span className={`member-state ${member.submittedAt ? "done" : "missing"}`}>{member.submittedAt ? "已交" : "未交"}</span></td>
              <td>{member.submittedAt ? new Date(member.submittedAt).toLocaleString("zh-CN", { hour12: false }) : "—"}</td>
            </tr>)}</tbody>
          </table>
        </section>
      ))}</div>
    </div>
  );
}
