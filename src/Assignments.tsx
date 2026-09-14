import { useEffect, useState } from "react";
import type { FormEvent } from "react";

type Role = "owner" | "teacher" | "student";
type AssignmentStatus = "draft" | "published" | "trashed";

interface StudentOption {
  id: string;
  name: string;
  studentNumber: string;
  groupNumber: number;
  defaultExpected: boolean;
}

interface Assignment {
  id: string;
  assignedOn: string;
  kind: "练习" | "作业";
  dueAt: string;
  status: AssignmentStatus;
  expectedCount: number;
  exportSequence?: number | null;
  bucket?: "pending" | "recent" | "expired";
  targetStudentIds?: string[];
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: "same-origin",
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
  });
  const body = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(body.error ?? "请求失败，请重试");
  return body;
}

function localDate(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function defaultDeadline(): string {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  date.setHours(18, 0, 0, 0);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${localDate(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function taskName(task: Assignment): string {
  const [, month, day] = task.assignedOn.split("-");
  const suffix = task.exportSequence && task.exportSequence > 1 ? task.exportSequence : "";
  return `${Number(month)}.${Number(day)}${task.kind}${suffix}`;
}

function StudentAssignments({ assignments }: { assignments: Assignment[] }) {
  const pending = assignments.filter((task) => task.bucket === "pending");
  const recent = assignments.filter((task) => task.bucket === "recent");
  return (
    <div className="student-tasks">
      <section>
        <p className="section-index">ASSIGNMENTS</p>
        <h3>待提交任务</h3>
        {pending.length ? pending.map((task) => <TaskLine key={task.id} task={task} />) : <p className="empty">当前没有待提交任务</p>}
      </section>
      <section>
        <p className="section-index">RECENT</p>
        <h3>近期截止记录</h3>
        {recent.length ? recent.map((task) => <TaskLine key={task.id} task={task} />) : <p className="empty">当前没有近期截止任务</p>}
      </section>
    </div>
  );
}

function TaskLine({ task, actions }: { task: Assignment; actions?: React.ReactNode }) {
  return (
    <article className="task-line">
      <div><strong>{taskName(task)}</strong><span>截止 {new Date(task.dueAt).toLocaleString("zh-CN", { hour12: false })}</span></div>
      <div className="task-meta"><span>{task.expectedCount} 人应交</span>{actions}</div>
    </article>
  );
}

export default function Assignments({ role }: { role: Role }) {
  const isAdmin = role !== "student";
  const [students, setStudents] = useState<StudentOption[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [assignedOn, setAssignedOn] = useState(localDate());
  const [kind, setKind] = useState<"练习" | "作业">("练习");
  const [dueAt, setDueAt] = useState(defaultDeadline());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function reloadAssignments() {
    const data = await request<{ assignments: Assignment[] }>("/api/assignments");
    setAssignments(data.assignments);
  }

  useEffect(() => {
    let active = true;
    Promise.all([
      request<{ assignments: Assignment[] }>("/api/assignments"),
      isAdmin ? request<{ students: StudentOption[] }>("/api/assignment-options") : Promise.resolve({ students: [] }),
    ]).then(([taskData, optionData]) => {
      if (!active) return;
      setAssignments(taskData.assignments);
      setStudents(optionData.students);
      setSelected(optionData.students.filter((student) => student.defaultExpected).map((student) => student.id));
    }).catch((reason) => active && setError(reason instanceof Error ? reason.message : "读取任务失败"));
    return () => { active = false; };
  }, [isAdmin]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    try {
      await request(editingId ? `/api/assignments/${editingId}` : "/api/assignments", {
        method: editingId ? "PUT" : "POST",
        body: JSON.stringify({ assignedOn, kind, dueAt: new Date(dueAt).toISOString(), targetStudentIds: selected }),
      });
      setEditingId(null);
      setMessage(editingId ? "任务已更新" : "草稿已保存");
      await reloadAssignments();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "保存失败");
    }
  }

  async function edit(id: string) {
    try {
      const { assignment } = await request<{ assignment: Assignment }>(`/api/assignments/${id}`);
      setEditingId(id);
      setAssignedOn(assignment.assignedOn);
      setKind(assignment.kind);
      const due = new Date(assignment.dueAt);
      const offset = due.getTimezoneOffset() * 60_000;
      setDueAt(new Date(due.getTime() - offset).toISOString().slice(0, 16));
      setSelected(assignment.targetStudentIds ?? []);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "读取任务失败");
    }
  }

  async function act(id: string, action: "publish" | "trash" | "restore") {
    try {
      await request(`/api/assignments/${id}/${action}`, { method: "POST" });
      await reloadAssignments();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "操作失败");
    }
  }

  if (!isAdmin) return <StudentAssignments assignments={assignments} />;

  return (
    <div className="assignment-manager">
      <section className="assignment-form-card">
        <p className="section-index">{editingId ? "EDIT TASK" : "NEW TASK"}</p>
        <h2>{editingId ? "编辑任务" : "布置新任务"}</h2>
        <form className="assignment-form" onSubmit={save}>
          <div className="form-row">
            <label>布置日期<input type="date" value={assignedOn} onChange={(event) => setAssignedOn(event.target.value)} required /></label>
            <label>类型标签<select value={kind} onChange={(event) => setKind(event.target.value as "练习" | "作业")}><option>练习</option><option>作业</option></select></label>
            <label>截止时间<input type="datetime-local" value={dueAt} onChange={(event) => setDueAt(event.target.value)} required /></label>
          </div>
          <fieldset>
            <legend>应交名单 <span>{selected.length} / {students.length}</span></legend>
            <div className="roster-grid">
              {students.map((student) => (
                <label className="student-option" key={student.id}>
                  <input type="checkbox" checked={selected.includes(student.id)} onChange={() => setSelected((current) => current.includes(student.id) ? current.filter((id) => id !== student.id) : [...current, student.id])} />
                  <span>{student.name}<small>{student.groupNumber}组 · {student.studentNumber}</small></span>
                </label>
              ))}
            </div>
          </fieldset>
          {error && <p className="error" role="alert">{error}</p>}
          {message && <p className="success" role="status">{message}</p>}
          <div className="form-actions">
            {editingId && <button type="button" className="secondary" onClick={() => setEditingId(null)}>取消编辑</button>}
            <button className="primary assignment-save">{editingId ? "保存修改" : "保存草稿"}</button>
          </div>
        </form>
      </section>

      <section className="assignment-list">
        <div className="list-heading"><div><p className="section-index">TASK RECORDS</p><h2>任务记录</h2></div><span>{assignments.length} 项</span></div>
        {assignments.length ? assignments.map((task) => (
          <TaskLine key={task.id} task={task} actions={
            <div className="task-actions">
              {task.status !== "trashed" && <button type="button" onClick={() => edit(task.id)}>编辑</button>}
              {task.status === "draft" && <button type="button" onClick={() => act(task.id, "publish")}>发布</button>}
              {task.status !== "trashed" && <button type="button" onClick={() => act(task.id, "trash")}>移入回收站</button>}
              {task.status === "trashed" && <button type="button" onClick={() => act(task.id, "restore")}>恢复</button>}
            </div>
          } />
        )) : <p className="empty">还没有任务，先保存一份草稿。</p>}
      </section>
    </div>
  );
}
