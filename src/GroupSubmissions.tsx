import { useEffect, useState } from "react";

interface GroupAssignment {
  id: string;
  assignedOn: string;
  kind: "练习" | "作业";
  dueAt: string;
  members: Array<{ studentId: string; name: string; submittedAt: string | null }>;
}

export default function GroupSubmissions() {
  const [assignments, setAssignments] = useState<GroupAssignment[]>([]);
  const [groupNumber, setGroupNumber] = useState<number>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    fetch("/api/group-submissions", { credentials: "same-origin" })
      .then(async (response) => {
        const body = await response.json() as { groupNumber?: number; assignments?: GroupAssignment[]; error?: string };
        if (!response.ok) throw new Error(body.error ?? "读取本组提交情况失败");
        if (active) {
          setGroupNumber(body.groupNumber);
          setAssignments(body.assignments ?? []);
        }
      })
      .catch((reason) => active && setError(reason instanceof Error ? reason.message : "读取本组提交情况失败"))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, []);

  if (loading) return <p className="module-loading">正在读取本组提交情况…</p>;
  if (error) return <p className="error" role="alert">{error}</p>;
  return (
    <div className="group-submissions">
      <div className="group-summary"><span>{groupNumber}组</span><p>仅显示姓名、提交状态和最后提交时间。</p></div>
      {assignments.length ? assignments.map((assignment) => {
        const submitted = assignment.members.filter((member) => member.submittedAt).length;
        return (
          <section className="group-assignment" key={assignment.id}>
            <header><div><span>{assignment.kind}</span><h2>{Number(assignment.assignedOn.split("-")[1])}.{Number(assignment.assignedOn.split("-")[2])}{assignment.kind}</h2></div><strong>{submitted} / {assignment.members.length} 已交</strong></header>
            <table>
              <thead><tr><th>组员</th><th>状态</th><th>提交时间</th></tr></thead>
              <tbody>{assignment.members.map((member) => (
                <tr key={member.studentId}>
                  <td>{member.name}</td>
                  <td><span className={`member-state ${member.submittedAt ? "done" : "missing"}`}>{member.submittedAt ? "已交" : "未交"}</span></td>
                  <td>{member.submittedAt ? new Date(member.submittedAt).toLocaleString("zh-CN", { hour12: false }) : "—"}</td>
                </tr>
              ))}</tbody>
            </table>
          </section>
        );
      }) : <section className="module-placeholder"><h2>暂无任务</h2><p>当前没有需要查看的本组提交记录。</p></section>}
    </div>
  );
}
