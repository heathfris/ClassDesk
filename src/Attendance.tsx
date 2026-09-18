import { useEffect, useState } from "react";

type AttendancePeriod = "morning" | "afternoon";
type AttendanceStatus = "present" | "absent" | "leave";

type AttendanceStudent = {
  id: string;
  name: string;
  studentNumber: string;
  groupNumber: number;
  attendanceOrder: number;
  excluded: boolean;
  status: AttendanceStatus | null;
  markedAt: string | null;
};

type AttendanceSession = {
  id: string;
  date: string;
  period: AttendancePeriod;
  status: "open" | "completed";
  completedAt: string | null;
  completedBy: string | null;
};

const statusLabels: Record<AttendanceStatus, string> = {
  present: "到课",
  absent: "未到",
  leave: "请假",
};

function currentBeijingDate(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

async function requestJson(path: string, init?: RequestInit) {
  const response = await fetch(path, {
    ...init,
    credentials: "same-origin",
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
  });
  const body = await response.json() as { error?: string; session?: AttendanceSession; students?: AttendanceStudent[] };
  if (!response.ok) throw new Error(body.error ?? "考勤请求失败，请稍后重试");
  return body;
}

function isWeekend(date: string): boolean {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
}

export default function Attendance() {
  const [date, setDate] = useState(currentBeijingDate);
  const [period, setPeriod] = useState<AttendancePeriod>("morning");
  const [session, setSession] = useState<AttendanceSession | null>(null);
  const [students, setStudents] = useState<AttendanceStudent[]>([]);
  const [statuses, setStatuses] = useState<Record<string, AttendanceStatus>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function load(selectedDate = date, selectedPeriod = period) {
    setLoading(true);
    setError("");
    setMessage("");
    try {
      let result;
      try {
        result = await requestJson(`/api/attendance?date=${selectedDate}&period=${selectedPeriod}`);
      } catch (reason) {
        if (!(reason instanceof Error) || reason.message !== "该考勤场次尚未创建" || isWeekend(selectedDate)) throw reason;
        await requestJson("/api/attendance/sessions", {
          method: "POST",
          body: JSON.stringify({ date: selectedDate, period: selectedPeriod }),
        });
        result = await requestJson(`/api/attendance?date=${selectedDate}&period=${selectedPeriod}`);
      }
      const roster = result.students ?? [];
      setSession(result.session ?? null);
      setStudents(roster);
      setStatuses(Object.fromEntries(roster.filter((student) => !student.excluded).map((student) => [student.id, student.status ?? "present"])));
    } catch (reason) {
      setSession(null);
      setStudents([]);
      setStatuses({});
      setError(reason instanceof Error ? reason.message : "考勤加载失败");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [date, period]);

  async function createSession() {
    setSaving(true);
    setError("");
    try {
      await requestJson("/api/attendance/sessions", {
        method: "POST",
        body: JSON.stringify({ date, period }),
      });
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "考勤场次创建失败");
    } finally {
      setSaving(false);
    }
  }

  async function save(completed: boolean) {
    if (!session) return;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      await requestJson(`/api/attendance/${session.id}`, {
        method: "PUT",
        body: JSON.stringify({
          completed,
          records: students.filter((student) => !student.excluded).map((student) => ({
            studentId: student.id,
            status: statuses[student.id] ?? "present",
          })),
        }),
      });
      setSession((current) => current ? {
        ...current,
        status: completed ? "completed" : "open",
        completedAt: completed ? new Date().toISOString() : null,
      } : current);
      setMessage(completed ? "点名已完成" : "考勤已保存");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "考勤保存失败");
    } finally {
      setSaving(false);
    }
  }

  return <section className="attendance-module">
    <div className="attendance-controls">
      <label>日期<input aria-label="日期" type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>
      <label>考勤时段<select aria-label="考勤时段" value={period} onChange={(event) => setPeriod(event.target.value as AttendancePeriod)}>
        <option value="morning">上午</option>
        <option value="afternoon">下午</option>
      </select></label>
      {session && <span className={`attendance-session-state ${session.status}`}>
        {session.status === "completed" ? "已完成点名" : "尚未完成"}
      </span>}
    </div>
    {error && <div className="error" role="alert">{error}{!session && !isWeekend(date) && "，请刷新后重试"}</div>}
    {message && <div className="success" role="status">{message}</div>}
    {loading ? <p className="module-loading">正在读取考勤名单…</p> : session ? <>
      <div className="attendance-heading">
        <div><p className="eyebrow">{date} · {period === "morning" ? "上午" : "下午"}</p><h2>今日点名</h2></div>
        <div className="attendance-actions"><button className="secondary" type="button" disabled={saving} onClick={() => void save(false)}>保存点名</button><button className="primary" type="button" disabled={saving} onClick={() => void save(true)}>完成点名</button></div>
      </div>
      <div className="attendance-list">
        <table><thead><tr><th>序号</th><th>学生</th><th>组别</th><th>状态</th></tr></thead><tbody>
          {students.map((student) => <tr key={student.id} className={student.excluded ? "attendance-excluded" : undefined}>
            <td>{student.attendanceOrder}</td><td>{student.name}<small>{student.studentNumber}</small></td><td>{student.groupNumber}组</td><td>{student.excluded ? <span className="attendance-exemption">不计考勤</span> : <select aria-label={`${student.name}考勤状态`} value={statuses[student.id] ?? "present"} disabled={saving} onChange={(event) => setStatuses((current) => ({ ...current, [student.id]: event.target.value as AttendanceStatus }))}>{Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>}</td>
          </tr>)}
        </tbody></table>
      </div>
    </> : <div className="module-placeholder"><h2>{isWeekend(date) ? "周末尚未创建考勤场次" : "尚未创建考勤场次"}</h2><p>创建后将生成默认“到课”的考勤名单。</p><button className="primary" type="button" disabled={saving} onClick={() => void createSession()}>创建本场次</button></div>}
  </section>;
}
