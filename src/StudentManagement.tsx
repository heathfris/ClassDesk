import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";

type Reason = "exam_preparation" | "long_term_leave" | "other" | null;

type Student = {
  id: string;
  name: string;
  studentNumber: string;
  gender: "male" | "female" | "unspecified";
  groupNumber: number;
  isGroupLeader: boolean;
  defaultAssignmentExpected: boolean;
  examPreparation: boolean;
  nonSubmissionReason: Reason;
  attendanceOrder: number;
  inCompletionLedger: boolean;
  ledgerBlankFrom: string | null;
  isActive: boolean;
};

type StudentForm = Omit<Student, "id" | "isActive">;

const emptyForm: StudentForm = {
  name: "", studentNumber: "", gender: "unspecified", groupNumber: 1, isGroupLeader: false,
  defaultAssignmentExpected: true, examPreparation: false, nonSubmissionReason: null, attendanceOrder: 1,
  inCompletionLedger: false, ledgerBlankFrom: null,
};

const reasonLabels: Record<Exclude<Reason, null>, string> = {
  exam_preparation: "考公考研",
  long_term_leave: "长期请假",
  other: "其他",
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: "same-origin",
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
  });
  const body = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(body.error ?? "请求失败，请稍后重试");
  return body;
}

function formFor(student: Student): StudentForm {
  const { id: _id, isActive: _isActive, ...form } = student;
  return form;
}

export default function StudentManagement({ readOnly = false }: { readOnly?: boolean }) {
  const [students, setStudents] = useState<Student[]>([]);
  const [form, setForm] = useState<StudentForm>(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [group, setGroup] = useState("all");
  const [status, setStatus] = useState("all");
  const [expected, setExpected] = useState("all");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function reload() {
    const data = await request<{ students: Student[] }>("/api/students");
    setStudents(data.students);
  }

  useEffect(() => { void reload().catch((reason) => setError(reason instanceof Error ? reason.message : "读取学生名单失败")); }, []);

  const visible = useMemo(() => students.filter((student) =>
    (group === "all" || student.groupNumber === Number(group))
    && (status === "all" || student.isActive === (status === "active"))
    && (expected === "all" || student.defaultAssignmentExpected === (expected === "yes")),
  ), [students, group, status, expected]);

  function update<K extends keyof StudentForm>(key: K, value: StudentForm[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(""); setMessage("");
    if (!form.defaultAssignmentExpected && !form.nonSubmissionReason) {
      setError("默认不应交时必须填写免交原因");
      return;
    }
    try {
      await request(editingId ? `/api/students/${editingId}` : "/api/students", {
        method: editingId ? "PUT" : "POST",
        body: JSON.stringify(form),
      });
      setMessage(editingId ? "学生资料已更新" : "学生账号已创建");
      setEditingId(null); setForm(emptyForm);
      await reload();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "保存失败"); }
  }

  async function action(student: Student, name: "reset-password" | "disable" | "enable") {
    setError(""); setMessage("");
    try {
      await request(`/api/students/${student.id}/${name}`, { method: "POST", body: "{}" });
      setMessage(name === "reset-password" ? "密码已重置为学号后四位" : name === "disable" ? "账号已停用" : "账号已启用");
      await reload();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "操作失败"); }
  }

  return <div className="student-management">
    {!readOnly && <section className="student-form-card">
      <p className="section-index">{editingId ? "EDIT STUDENT" : "NEW STUDENT"}</p>
      <h2>{editingId ? "编辑学生" : "学生管理"}</h2>
      <form className="student-form" onSubmit={save}>
        <label>姓名<input aria-label="姓名" value={form.name} onChange={(event) => update("name", event.target.value)} required /></label>
        <label>学号<input aria-label="学号" inputMode="numeric" value={form.studentNumber} onChange={(event) => update("studentNumber", event.target.value)} required /></label>
        <div className="form-row">
          <label>性别<select value={form.gender} onChange={(event) => update("gender", event.target.value as StudentForm["gender"])}><option value="unspecified">未说明</option><option value="female">女</option><option value="male">男</option></select></label>
          <label>组别<select value={form.groupNumber} onChange={(event) => update("groupNumber", Number(event.target.value))}>{[1, 2, 3, 4, 5, 6].map((value) => <option key={value} value={value}>{value}组</option>)}</select></label>
          <label>考勤序号<input type="number" min="1" value={form.attendanceOrder} onChange={(event) => update("attendanceOrder", Number(event.target.value))} required /></label>
        </div>
        <div className="form-row">
          <label>默认是否应交<select aria-label="默认是否应交" value={form.defaultAssignmentExpected ? "yes" : "no"} onChange={(event) => {
            const value = event.target.value === "yes";
            setForm((current) => ({ ...current, defaultAssignmentExpected: value, nonSubmissionReason: value ? null : current.nonSubmissionReason }));
          }}><option value="yes">应交</option><option value="no">不应交</option></select></label>
          <label>免交原因<select value={form.nonSubmissionReason ?? ""} disabled={form.defaultAssignmentExpected} onChange={(event) => update("nonSubmissionReason", (event.target.value || null) as Reason)}><option value="">请选择</option><option value="exam_preparation">考公考研</option><option value="long_term_leave">长期请假</option><option value="other">其他</option></select></label>
          <label className="student-check"><input type="checkbox" checked={form.isGroupLeader} onChange={(event) => update("isGroupLeader", event.target.checked)} />组长</label>
          <label className="student-check"><input type="checkbox" checked={form.examPreparation} onChange={(event) => update("examPreparation", event.target.checked)} />考公考研</label>
        </div>
        <div className="form-row">
          <label className="student-check"><input type="checkbox" aria-label="进入完成率台账" checked={form.inCompletionLedger} onChange={(event) => {
            const value = event.target.checked;
            setForm((current) => ({ ...current, inCompletionLedger: value, ledgerBlankFrom: value ? current.ledgerBlankFrom : null }));
          }} />进入完成率台账</label>
          <label>台账空值起始日期<input aria-label="台账空值起始日期" type="date" disabled={!form.inCompletionLedger} value={form.ledgerBlankFrom ?? ""} onChange={(event) => update("ledgerBlankFrom", event.target.value || null)} /></label>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        {message && <p className="success" role="status">{message}</p>}
        <div className="form-actions">
          {editingId && <button type="button" className="secondary" onClick={() => { setEditingId(null); setForm(emptyForm); }}>取消编辑</button>}
          <button className="primary">保存学生</button>
        </div>
      </form>
    </section>}
    <section className="student-list">
      <div className="list-heading"><div><p className="section-index">CLASS ROSTER</p><h2>学生名单</h2></div><span>{visible.length} 人</span></div>
      <div className="student-filters">
        <label>组别筛选<select value={group} onChange={(event) => setGroup(event.target.value)}><option value="all">全部</option>{[1, 2, 3, 4, 5, 6].map((value) => <option key={value} value={value}>{value}组</option>)}</select></label>
        <label>账号状态<select value={status} onChange={(event) => setStatus(event.target.value)}><option value="all">全部</option><option value="active">启用</option><option value="inactive">停用</option></select></label>
        <label>应交状态<select value={expected} onChange={(event) => setExpected(event.target.value)}><option value="all">全部</option><option value="yes">应交</option><option value="no">不应交</option></select></label>
      </div>
      <table><thead><tr><th>姓名</th><th>学号</th><th>组别</th><th>应交</th><th>原因</th><th>台账</th><th>账号</th><th>操作</th></tr></thead><tbody>{visible.map((student) => <tr key={student.id}>
        <td>{student.name}{student.isGroupLeader && <small> 组长</small>}</td><td>{student.studentNumber}</td><td>{student.groupNumber}组</td><td>{student.defaultAssignmentExpected ? "应交" : "不应交"}</td><td>{student.nonSubmissionReason ? reasonLabels[student.nonSubmissionReason] : "—"}</td><td>{student.inCompletionLedger ? (student.ledgerBlankFrom ? `空值自 ${student.ledgerBlankFrom}` : "在表") : "—"}</td><td>{student.isActive ? "启用" : "停用"}</td>
        <td className="student-actions">{readOnly ? "只读" : <><button type="button" onClick={() => { setEditingId(student.id); setForm(formFor(student)); }}>编辑</button><button type="button" onClick={() => void action(student, "reset-password")}>重置密码</button><button type="button" onClick={() => void action(student, student.isActive ? "disable" : "enable")}>{student.isActive ? "停用" : "启用"}</button></>}</td>
      </tr>)}</tbody></table>
    </section>
  </div>;
}
