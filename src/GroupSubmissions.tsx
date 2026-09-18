import { useEffect, useState } from "react";

interface GroupAssignment {
  id: string;
  title: string;
  assignedOn: string;
  kind: "练习" | "作业" | "测试";
  dueAt: string;
  members: Array<{ studentId: string; name: string; submittedAt: string | null }>;
}

function AssignmentCard({ assignment }: { assignment: GroupAssignment }) {
  const submitted = assignment.members.filter((member) => member.submittedAt).length;
  const closed = new Date(assignment.dueAt).getTime() <= Date.now();
  return (
    <section className="group-assignment">
      <header><div><span>{assignment.kind}</span><h3>{assignment.title} {closed && <em className="task-state closed">已截止</em>}</h3></div><strong>{submitted} / {assignment.members.length} 已交</strong></header>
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
}

export default function GroupSubmissions() {
  const [assignments, setAssignments] = useState<GroupAssignment[]>([]);
  const [groupNumber, setGroupNumber] = useState<number>();
  const [kindTab, setKindTab] = useState<"作业" | "练习" | "测试">("作业");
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
  const sections = (["作业", "练习", "测试"] as const).map((kind) => ({
    kind,
    title: `${kind}提交情况`,
    assignments: assignments
      .filter((assignment) => assignment.kind === kind)
      .sort((left, right) => new Date(right.dueAt).getTime() - new Date(left.dueAt).getTime()),
  }));
  const selectedSection = sections.find((section) => section.kind === kindTab) ?? sections[0];
  return (
    <div className="group-submissions">
      <div className="group-summary"><span>{groupNumber}组</span><p>仅显示姓名、提交状态和最后提交时间。</p></div>
      {assignments.length ? <>
        <div className="group-submission-tabs" role="tablist" aria-label="本组提交情况分类">
          {sections.map((section) => <button key={section.kind} type="button" role="tab" aria-selected={kindTab === section.kind} onClick={() => setKindTab(section.kind)}>{section.title}</button>)}
        </div>
        <section className="group-submission-section">
          <h2>{selectedSection.title}</h2>
          {selectedSection.assignments.length
            ? selectedSection.assignments.map((assignment) => <AssignmentCard assignment={assignment} key={assignment.id} />)
            : <p className="group-empty">当前没有{selectedSection.kind}提交记录。</p>}
        </section>
      </> : <section className="module-placeholder"><h2>暂无任务</h2><p>当前没有需要查看的本组提交记录。</p></section>}
    </div>
  );
}
