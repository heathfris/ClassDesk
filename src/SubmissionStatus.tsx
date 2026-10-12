import { useEffect, useState } from "react";
import { createZipBlob } from "./zipExport";

interface AssignmentStatus {
  id: string;
  title: string;
  assignedOn: string;
  kind: "练习" | "作业" | "测试";
  dueAt: string;
  groups: Array<{
    groupNumber: number;
    members: Array<{ studentId: string; name: string; submittedAt: string | null; submissionId: string | null }>;
  }>;
}

const groupNames = ["零", "一", "二", "三", "四", "五", "六"];

export default function SubmissionStatus({ readOnly = false }: { readOnly?: boolean }) {
  const [assignments, setAssignments] = useState<AssignmentStatus[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [archiveTemplate, setArchiveTemplate] = useState("{taskName}.zip");
  const [groupTemplate, setGroupTemplate] = useState("{groupName}");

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

  async function exportZip() {
    setExporting(true); setError("");
    try {
      const manifestResponse = await fetch(`/api/assignments/${selected.id}/export-manifest`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ archiveNameTemplate: archiveTemplate, groupDirectoryTemplate: groupTemplate }) });
      const manifest = await manifestResponse.json() as { archiveFilename: string; rootDirectory: string; entries: Array<{ submissionId: string; groupDirectory: string; exportFilename: string }> ; error?: string };
      if (!manifestResponse.ok) throw new Error(manifest.error ?? "创建导出清单失败");
      const entries = (async function* () {
        for (const entry of manifest.entries) {
          const response = await fetch(`/api/submissions/${entry.submissionId}/download`, { credentials: "same-origin" });
          if (!response.ok) throw new Error(`读取 ${entry.exportFilename} 失败`);
          yield { path: `${manifest.rootDirectory}/${entry.groupDirectory}/${entry.exportFilename}`, response };
        }
      })();
      const url = URL.createObjectURL(await createZipBlob(entries));
      const link = document.createElement("a"); link.href = url; link.download = manifest.archiveFilename; link.click(); URL.revokeObjectURL(url);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "导出失败"); }
    finally { setExporting(false); }
  }

  return (
    <div className="submission-status">
      <section className="submission-overview">
        <label>选择任务<select aria-label="选择任务" value={selected.id} onChange={(event) => setSelectedId(event.target.value)}>
          {assignments.map((assignment) => <option key={assignment.id} value={assignment.id}>{assignment.title}</option>)}
        </select></label>
        <div><span>提交进度</span><strong>{submitted} / {members.length}</strong><small>截止 {new Date(selected.dueAt).toLocaleString("zh-CN", { hour12: false })}</small></div>
      </section>
      {!readOnly && <section className="submission-overview"><label>压缩包名模板<input value={archiveTemplate} onChange={(event) => setArchiveTemplate(event.target.value)} /></label><label>组目录模板<input value={groupTemplate} onChange={(event) => setGroupTemplate(event.target.value)} /></label><button type="button" onClick={() => void exportZip()} disabled={exporting || !submitted}>{exporting ? "正在导出…" : "导出 ZIP"}</button></section>}
      <div className="submission-groups">{selected.groups.map((group) => (
        <section className="group-assignment" key={group.groupNumber}>
          <header><div><span>GROUP {group.groupNumber}</span><h2>{groupNames[group.groupNumber]}组</h2></div><strong>{group.members.filter((member) => member.submittedAt).length} / {group.members.length} 已交</strong></header>
          <table>
            <thead><tr><th>学生</th><th>状态</th><th>提交时间</th><th>文件</th></tr></thead>
            <tbody>{group.members.map((member) => <tr key={member.studentId}>
              <td>{member.name}</td>
              <td><span className={`member-state ${member.submittedAt ? "done" : "missing"}`}>{member.submittedAt ? "已交" : "未交"}</span></td>
              <td>{member.submittedAt ? new Date(member.submittedAt).toLocaleString("zh-CN", { hour12: false }) : "—"}</td>
              <td>{member.submissionId ? (readOnly ? "仅预览提交状态" : <a href={`/api/submissions/${member.submissionId}/download`}>下载</a>) : "—"}</td>
            </tr>)}</tbody>
          </table>
        </section>
      ))}</div>
    </div>
  );
}
