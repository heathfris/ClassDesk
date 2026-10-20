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

export interface Assignment {
  id: string;
  title: string;
  assignedOn: string;
  kind: "练习" | "作业" | "测试";
  note: string;
  dueAt: string;
  status: AssignmentStatus;
  expectedCount: number;
  exportSequence?: number | null;
  recycleUntil?: string | null;
  bucket?: "pending" | "recent" | "expired";
  targetStudentIds?: string[];
  submission?: {
    originalFilename: string;
    fileSize: number;
    submittedAt: string;
  } | null;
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
  return task.title;
}

function defaultTaskTitle(assignments: Assignment[], assignedOn: string, kind: "练习" | "作业" | "测试", editingId: string | null): string {
  const [, month, day] = assignedOn.split("-").map(Number);
  const base = `${month}.${day}${kind}`;
  const used = assignments
    .filter((task) => task.id !== editingId && task.assignedOn === assignedOn && task.kind === kind)
    .map((task) => task.exportSequence ?? (task.title === base ? 1 : Number(task.title.slice(base.length)) || 0));
  const sequence = Math.max(0, ...used) + 1;
  return `${base}${sequence > 1 ? sequence : ""}`;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function StudentTaskCard({ task, onComplete, canUpload = true }: { task: Assignment; onComplete: () => Promise<void>; canUpload?: boolean }) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");

  async function upload(file: File | undefined) {
    if (!file) return;
    setError("");
    if (!/\.(zip|rar|7z)$/i.test(file.name)) {
      setError("仅支持 .zip、.rar、.7z 压缩包");
      return;
    }
    if (file.size < 1 || file.size > 209715200) {
      setError("压缩包大小必须在 1 B 到 200 MiB 之间");
      return;
    }
    setUploading(true);
    try {
      const ticket = await request<{ uploadId: string; uploadUrl: string }>(
        `/api/assignments/${task.id}/submission-uploads`,
        {
          method: "POST",
          body: JSON.stringify({ originalFilename: file.name, fileSize: file.size }),
        },
      );
      const uploaded = await fetch(ticket.uploadUrl, { method: "PUT", body: file });
      if (!uploaded.ok) throw new Error("文件上传失败，请重试");
      await request(`/api/submission-uploads/${ticket.uploadId}/complete`, { method: "POST", body: "{}" });
      await onComplete();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "提交失败，请重试");
    } finally {
      setUploading(false);
    }
  }

  return (
    <article className={`student-task-card${task.submission ? " is-submitted" : ""}`}>
      <div className="student-task-head">
        <div>
          <span className={`task-state ${task.submission ? "submitted" : "pending"}`}>{task.submission ? "已提交" : canUpload ? "待提交" : "未提交"}</span>
          <h4>{taskName(task)}</h4>
        </div>
      </div>
      <p className="student-deadline"><span>截止时间</span> {new Date(task.dueAt).toLocaleString("zh-CN", { hour12: false })}</p>
      {task.note && <p className="task-note">{task.note}</p>}
      <div className="submission-panel">
        {task.submission ? <>
          <span className="archive-mark" aria-hidden="true">↥</span>
          <div><strong title={task.submission.originalFilename}>{task.submission.originalFilename}</strong><span>{formatSize(task.submission.fileSize)} · {new Date(task.submission.submittedAt).toLocaleString("zh-CN", { hour12: false })}</span></div>
        </> : <p>{canUpload ? "支持 ZIP、RAR、7Z · 不超过 200 MiB" : "截止前未提交文件"}</p>}
      </div>
      {canUpload && <label className={`upload-button${uploading ? " disabled" : ""}`}>
        {uploading ? "正在上传…" : task.submission ? "重新提交" : "选择压缩包"}
        <input
          type="file"
          accept=".zip,.rar,.7z"
          disabled={uploading}
          onChange={(event) => void upload(event.currentTarget.files?.[0])}
        />
      </label>}
      {error && <span className="upload-error" role="alert">{error}</span>}
    </article>
  );
}

function StudentAssignments({ assignments, onComplete }: { assignments: Assignment[]; onComplete: () => Promise<void> }) {
  const pending = assignments.filter((task) => task.bucket === "pending");
  const recent = assignments.filter((task) => task.bucket === "recent");
  const submitted = pending.filter((task) => task.submission).length;
  return (
    <div className="student-tasks">
      <section className="current-tasks">
        <div className="student-section-heading"><div><p className="section-index">待办与提交</p><h3>当前任务</h3></div><span>{pending.length} 项 · {submitted} 已交</span></div>
        {pending.length ? <div className="student-task-list">{pending.map((task) => <StudentTaskCard key={task.id} task={task} onComplete={onComplete} />)}</div> : <p className="empty">当前没有进行中的任务。</p>}
      </section>
      <section className="recent-tasks">
        <div className="student-section-heading"><div><p className="section-index">提交记录</p><h3>近期截止记录</h3></div><span>近 48 小时</span></div>
        {recent.length ? <div className="student-task-list compact">{recent.map((task) => <StudentTaskCard key={task.id} task={task} onComplete={onComplete} canUpload={false} />)}</div> : <p className="empty">当前没有近期截止任务。</p>}
      </section>
    </div>
  );
}

function TaskLine({ task, actions }: { task: Assignment; actions?: React.ReactNode }) {
  const statusLabel = { draft: "草稿", published: "已发布", trashed: "回收站" }[task.status];
  const closed = task.status === "published" && Date.now() >= new Date(task.dueAt).getTime();
  return (
    <article className="task-line">
      <div className="task-line-main">
        <div><strong>{taskName(task)}</strong><span className={`admin-task-state ${task.status}`}>{statusLabel}</span>{closed && <span className="admin-task-state closed">已截止</span>}</div>
        <span>截止 {new Date(task.dueAt).toLocaleString("zh-CN", { hour12: false })}</span>
        {task.note && <p className="task-note">{task.note}</p>}
        {task.recycleUntil && <span>可恢复至 {new Date(task.recycleUntil).toLocaleString("zh-CN", { hour12: false })}</span>}
      </div>
      <div className="task-meta"><span>{task.expectedCount} 人应交</span>{actions}</div>
    </article>
  );
}

export type StudentTaskData = { assignments: Assignment[]; loading: boolean; error: string; reload: () => Promise<void> };

export default function Assignments({ role, kindFilter, studentData, readOnly = false, onCopilotReference }: { role: Role; kindFilter?: "练习" | "作业" | "测试"; studentData?: StudentTaskData; readOnly?: boolean; onCopilotReference?: (id: string, label: string) => void }) {
  const isAdmin = role !== "student";
  const [students, setStudents] = useState<StudentOption[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [expandedGroups, setExpandedGroups] = useState<number[]>([]);
  const [assignedOn, setAssignedOn] = useState(localDate());
  const [kind, setKind] = useState<"练习" | "作业" | "测试">("练习");
  const [dueAt, setDueAt] = useState(defaultDeadline());
  const [title, setTitle] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [listTab, setListTab] = useState<"active" | "trash">("active");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function reloadAssignments() {
    if (!isAdmin && studentData) return studentData.reload();
    const data = await request<{ assignments: Assignment[] }>("/api/assignments");
    setAssignments(data.assignments);
  }

  const hasStudentData = !!studentData;
  useEffect(() => {
    if (!isAdmin && hasStudentData) return;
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
  }, [isAdmin, hasStudentData]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    try {
      await request(editingId ? `/api/assignments/${editingId}` : "/api/assignments", {
        method: editingId ? "PUT" : "POST",
        body: JSON.stringify({ title: title ?? defaultTaskTitle(assignments, assignedOn, kind, editingId), assignedOn, kind, dueAt: new Date(dueAt).toISOString(), note, targetStudentIds: selected }),
      });
      setEditingId(null);
      setTitle(null);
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
      setTitle(assignment.title);
      setAssignedOn(assignment.assignedOn);
      setKind(assignment.kind);
      const due = new Date(assignment.dueAt);
      const offset = due.getTimezoneOffset() * 60_000;
      setDueAt(new Date(due.getTime() - offset).toISOString().slice(0, 16));
      setNote(assignment.note ?? "");
      setSelected(assignment.targetStudentIds ?? []);
      if (readOnly) setExpandedGroups([1, 2, 3, 4, 5, 6]);
      setListTab("active");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "读取任务失败");
    }
  }

  async function act(id: string, action: "publish" | "trash") {
    try {
      await request(`/api/assignments/${id}/${action}`, { method: "POST" });
      await reloadAssignments();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "操作失败");
    }
  }

  async function permanentlyDelete(id: string) {
    if (!window.confirm("永久删除后无法恢复，确定继续？")) return;
    try {
      await request(`/api/assignments/${id}`, { method: "DELETE" });
      await reloadAssignments();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "永久删除失败");
    }
  }

  if (!isAdmin) {
    if (studentData?.loading) return <p className="module-loading">正在读取任务…</p>;
    if (studentData?.error || error) return <p className="error" role="alert">{studentData?.error || error}</p>;
    return <StudentAssignments assignments={(studentData?.assignments ?? assignments).filter((task) => !kindFilter || task.kind === kindFilter)} onComplete={reloadAssignments} />;
  }

  const activeCount = assignments.filter((task) => task.status !== "trashed").length;
  const trashCount = assignments.length - activeCount;
  const visibleAssignments = assignments.filter((task) => listTab === "trash" ? task.status === "trashed" : task.status !== "trashed");

  return (
    <div className={`assignment-manager${readOnly ? " preview-mode" : ""}`}>
      {(!readOnly || editingId) && <section className="assignment-form-card">
        <p className="section-index">{editingId ? "EDIT TASK" : "NEW TASK"}</p>
        <h2>{readOnly ? "查看任务" : editingId ? "编辑任务" : "布置新任务"}</h2>
        <form className="assignment-form" onSubmit={save}>
          <fieldset className="assignment-fields" disabled={readOnly}>
          <label className="assignment-title">任务名称<input maxLength={80} value={title ?? defaultTaskTitle(assignments, assignedOn, kind, editingId)} onChange={(event) => setTitle(event.target.value)} required /></label>
          <div className="form-row">
            <label>布置日期<input type="date" value={assignedOn} onChange={(event) => setAssignedOn(event.target.value)} required /></label>
            <label>类型标签<select value={kind} onChange={(event) => setKind(event.target.value as "练习" | "作业" | "测试")}><option>练习</option><option>作业</option><option>测试</option></select></label>
            <label>截止时间<input type="datetime-local" value={dueAt} onChange={(event) => setDueAt(event.target.value)} required /></label>
          </div>
          <label className="assignment-note">备注（学生可见）<textarea maxLength={500} rows={3} value={note} onChange={(event) => setNote(event.target.value)} placeholder="例如：完成首页设计并提交压缩包" /></label>
          <fieldset>
            <legend>应交名单 <span>{selected.length} / {students.length}</span></legend>
            <div className="roster-groups">
              {[1, 2, 3, 4, 5, 6].map((groupNumber) => {
                const groupStudents = students.filter((student) => student.groupNumber === groupNumber);
                if (!groupStudents.length) return null;
                return <section className="roster-group" role="group" aria-label={`${groupNumber}组应交名单`} key={groupNumber}>
                  <div className="roster-group-heading">
                    <label className="roster-group-select"><input type="checkbox" aria-label={`全选${groupNumber}组`}
                      checked={groupStudents.every((student) => selected.includes(student.id))}
                      ref={(input) => { if (input) input.indeterminate = groupStudents.some((student) => selected.includes(student.id)) && !groupStudents.every((student) => selected.includes(student.id)); }}
                      onChange={(event) => setSelected((current) => event.target.checked
                        ? [...new Set([...current, ...groupStudents.map((student) => student.id)])]
                        : current.filter((id) => !groupStudents.some((student) => student.id === id)))} />
                      <span>{groupNumber}组</span>
                    </label>
                    <button className="roster-group-toggle" type="button" aria-label={`${expandedGroups.includes(groupNumber) ? "收起" : "展开"}${groupNumber}组名单`}
                      aria-expanded={expandedGroups.includes(groupNumber)} aria-controls={`roster-group-${groupNumber}`}
                      onClick={() => setExpandedGroups((current) => current.includes(groupNumber) ? current.filter((group) => group !== groupNumber) : [...current, groupNumber])}>
                      <span>{groupStudents.filter((student) => selected.includes(student.id)).length} / {groupStudents.length} 人</span><span aria-hidden="true">{expandedGroups.includes(groupNumber) ? "⌃" : "⌄"}</span>
                    </button>
                  </div>
                  <div id={`roster-group-${groupNumber}`} className="roster-grid" hidden={!expandedGroups.includes(groupNumber)}>
                    {groupStudents.map((student) => (
                      <label className="student-option" key={student.id}>
                        <input type="checkbox" checked={selected.includes(student.id)} onChange={() => setSelected((current) => current.includes(student.id) ? current.filter((id) => id !== student.id) : [...current, student.id])} />
                        <span>{student.name}<small>{student.studentNumber}</small></span>
                      </label>
                    ))}
                  </div>
                </section>;
              })}
            </div>
          </fieldset>
          </fieldset>
          {error && <p className="error" role="alert">{error}</p>}
          {message && <p className="success" role="status">{message}</p>}
          <div className="form-actions">
            {editingId && <button type="button" className="secondary" onClick={() => { setEditingId(null); setTitle(null); }}>{readOnly ? "关闭详情" : "取消编辑"}</button>}
            {!readOnly && <button className="primary assignment-save">{editingId ? "保存修改" : "保存草稿"}</button>}
          </div>
        </form>
      </section>}

      <section className="assignment-list">
        <div className="list-heading"><div><p className="section-index">TASK RECORDS</p><h2>任务记录</h2></div><span>{assignments.length} 项</span></div>
        <div className="assignment-tabs" role="tablist" aria-label="任务记录分类">
          <button type="button" role="tab" aria-selected={listTab === "active"} onClick={() => setListTab("active")}>任务 {activeCount}</button>
          <button type="button" role="tab" aria-selected={listTab === "trash"} onClick={() => setListTab("trash")}>回收站 {trashCount}</button>
        </div>
        {visibleAssignments.length ? visibleAssignments.map((task) => (
          <TaskLine key={task.id} task={task} actions={
            readOnly ? <div className="task-actions"><button type="button" onClick={() => void edit(task.id)}>查看</button></div> : <div className="task-actions">
              {onCopilotReference && task.status === "published" && <button type="button" onClick={() => onCopilotReference(task.id, taskName(task))}>交给助理</button>}
              {task.status !== "trashed" && <button type="button" onClick={() => edit(task.id)}>编辑</button>}
              {task.status === "draft" && <button type="button" onClick={() => act(task.id, "publish")}>发布</button>}
              {task.status !== "trashed" && <button type="button" onClick={() => act(task.id, "trash")}>移入回收站</button>}
              {task.status === "trashed" && <button type="button" onClick={() => edit(task.id)}>编辑</button>}
              {task.status === "trashed" && <button type="button" className="danger" onClick={() => void permanentlyDelete(task.id)}>永久删除</button>}
            </div>
          } />
        )) : <p className="empty">{listTab === "trash" ? "回收站为空。" : "还没有任务，先保存一份草稿。"}</p>}
      </section>
    </div>
  );
}
