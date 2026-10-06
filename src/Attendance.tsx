import { useEffect, useRef, useState } from "react";
import AttendanceMap, { type MapCenter } from "./AttendanceMap";
import { buildAttendanceWorkbook, type AttendanceExportData } from "./attendanceExcel";

const DEFAULT_CENTER = { latitude: "36.714280", longitude: "119.177591", label: "潍坊学院天一楼" };

type AttendancePeriod = "morning" | "afternoon";
type AttendanceStatus = "present" | "absent" | "leave";
type AttendanceMode = "manual" | "geolocation";

type AttendanceStudent = {
  id: string;
  name: string;
  studentNumber: string;
  groupNumber: number;
  attendanceOrder: number;
  excluded: boolean;
  status: AttendanceStatus | null;
  markedAt: string | null;
  checkInSource?: "system" | "manual" | "geolocation" | null;
  accuracyBucket?: "high" | "acceptable" | null;
};

type AttendanceSession = {
  id: string;
  date: string;
  period: AttendancePeriod;
  status: "open" | "completed";
  completedAt: string | null;
  completedBy: string | null;
  mode: AttendanceMode;
  checkInOpensAt: string | null;
  checkInClosesAt: string | null;
  centerLatitude: number | null;
  centerLongitude: number | null;
  centerLabel: string | null;
  radiusMeters: number;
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
  const body = await response.json() as {
    error?: string;
    session?: AttendanceSession;
    students?: AttendanceStudent[];
  };
  if (!response.ok) throw new Error(body.error ?? "考勤请求失败，请稍后重试");
  return body;
}

function isWeekend(date: string): boolean {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
}

function localInputToIso(value: string): string {
  return new Date(`${value}:00+08:00`).toISOString();
}

function defaultWindow(date: string, period: AttendancePeriod) {
  const start = period === "morning" ? "08:00" : "14:00";
  const end = period === "morning" ? "08:30" : "14:30";
  return { opensAt: `${date}T${start}`, closesAt: `${date}T${end}` };
}

function LocationCheckInForm({
  center, centerLabel, opensAt, closesAt, saving,
  onCenterSelect, onCenterLabelChange, onOpensAtChange, onClosesAtChange, onCancel, onPublish,
}: {
  center: MapCenter | null;
  centerLabel: string;
  opensAt: string;
  closesAt: string;
  saving: boolean;
  onCenterSelect: (value: MapCenter, label: string) => void;
  onCenterLabelChange: (value: string) => void;
  onOpensAtChange: (value: string) => void;
  onClosesAtChange: (value: string) => void;
  onCancel: () => void;
  onPublish: () => void;
}) {
  return <div className="attendance-checkin-form">
    <div className="attendance-checkin-heading"><div><h3>设置签到地点</h3><p className="muted">搜索地点或点击地图设置中心；蓝色圆圈表示 75 米签到范围。</p></div><span>直径约 150 米</span></div>
    <AttendanceMap center={center} onSelect={onCenterSelect} />
    <div className="attendance-checkin-fields">
      <label>地点名称<input aria-label="签到地点名称" value={centerLabel} onChange={(event) => onCenterLabelChange(event.target.value)} placeholder="例如：教学楼 A 座门口" maxLength={120} required /></label>
      <label>开放时间<input aria-label="签到开放时间" type="datetime-local" value={opensAt} onChange={(event) => onOpensAtChange(event.target.value)} required /></label>
      <label>截止时间<input aria-label="签到截止时间" type="datetime-local" value={closesAt} onChange={(event) => onClosesAtChange(event.target.value)} required /></label>
    </div>
    <p className="muted">允许的学生定位误差不超过 150 米；坐标仅用于签到校验，不会保存。</p>
    <p className="muted">将已有手动场次切换为定位签到会把未人工修改的默认“到课”重置为“未签到”；已有人工点名修改的场次不能切换。</p>
    <div className="attendance-actions">
      <button className="secondary" type="button" disabled={saving} onClick={onCancel}>返回</button>
      <button className="primary" type="button" disabled={saving} onClick={onPublish}>{saving ? "发布中…" : "发布定位签到"}</button>
    </div>
  </div>;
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
  const [creatingMode, setCreatingMode] = useState<AttendanceMode | null>(null);
  const [centerLatitude, setCenterLatitude] = useState(DEFAULT_CENTER.latitude);
  const [centerLongitude, setCenterLongitude] = useState(DEFAULT_CENTER.longitude);
  const [centerLabel, setCenterLabel] = useState(DEFAULT_CENTER.label);
  const [exporting, setExporting] = useState(false);
  const [exportStart, setExportStart] = useState("");
  const [exportEnd, setExportEnd] = useState("");
  const templateInput = useRef<HTMLInputElement>(null);
  const templateFile = useRef<File | null>(null);
  const [opensAt, setOpensAt] = useState("");
  const [closesAt, setClosesAt] = useState("");

  async function load(selectedDate = date, selectedPeriod = period) {
    setLoading(true);
    setError("");
    setMessage("");
    try {
      const result = await requestJson(`/api/attendance?date=${selectedDate}&period=${selectedPeriod}`);
      const roster = result.students ?? [];
      setSession(result.session ?? null);
      setCenterLatitude(result.session?.centerLatitude?.toString() ?? DEFAULT_CENTER.latitude);
      setCenterLongitude(result.session?.centerLongitude?.toString() ?? DEFAULT_CENTER.longitude);
      setCenterLabel(result.session?.centerLabel ?? DEFAULT_CENTER.label);
      setStudents(roster);
      setStatuses(Object.fromEntries(roster.filter((student) => !student.excluded).map((student) => [student.id, student.status ?? "present"])));
      setCreatingMode(null);
      const window = defaultWindow(selectedDate, selectedPeriod);
      setOpensAt(window.opensAt);
      setClosesAt(window.closesAt);
    } catch (reason) {
      const text = reason instanceof Error ? reason.message : "考勤加载失败";
      if (text === "该考勤场次尚未创建") {
        setSession(null);
        setCenterLatitude(DEFAULT_CENTER.latitude);
        setCenterLongitude(DEFAULT_CENTER.longitude);
        setCenterLabel(DEFAULT_CENTER.label);
        setStudents([]);
        setStatuses({});
        setCreatingMode(null);
        const window = defaultWindow(selectedDate, selectedPeriod);
        setOpensAt(window.opensAt);
        setClosesAt(window.closesAt);
      } else {
        setSession(null);
        setStudents([]);
        setStatuses({});
        setError(text);
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [date, period]);

  async function createSession(mode: AttendanceMode) {
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const body: Record<string, unknown> = { date, period, mode };
      if (mode === "geolocation") {
        const latitude = Number(centerLatitude);
        const longitude = Number(centerLongitude);
        if (!centerLatitude || !centerLongitude || !Number.isFinite(latitude) || !Number.isFinite(longitude)
          || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
          throw new Error("请在地图上选择签到中心");
        }
        if (!centerLabel.trim()) throw new Error("请先选择地图地点并填写地点名称");
        if (!opensAt || !closesAt || Date.parse(localInputToIso(closesAt)) <= Date.parse(localInputToIso(opensAt))) {
          throw new Error("请设置有效的签到开放和截止时间");
        }
        body.opensAt = localInputToIso(opensAt);
        body.closesAt = localInputToIso(closesAt);
        body.centerLatitude = latitude;
        body.centerLongitude = longitude;
        body.centerLabel = centerLabel.trim();
      }
      await requestJson("/api/attendance/sessions", { method: "POST", body: JSON.stringify(body) });
      await load();
      setMessage(mode === "geolocation" ? "定位签到任务已发布" : "本场点名已创建");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "考勤场次创建失败");
    } finally {
      setSaving(false);
    }
  }

  async function deleteSession() {
    if (!session || saving) return;
    if (!window.confirm(`确定删除 ${session.date} ${session.period === "morning" ? "上午" : "下午"}的考勤吗？本场全部签到、点名和请假状态将一并删除，无法恢复。`)) return;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      await requestJson(`/api/attendance/${session.id}`, { method: "DELETE" });
      await load();
      setMessage("本次考勤及关联记录已删除");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "考勤删除失败，请重试");
    } finally {
      setSaving(false);
    }
  }

  function selectCenter(value: MapCenter, label: string) {
    setCenterLatitude(value.latitude.toFixed(6));
    setCenterLongitude(value.longitude.toFixed(6));
    setCenterLabel((current) => current === "" || current === DEFAULT_CENTER.label || current === "地图选点" || current === "当前位置" ? label : current);
    setMessage("签到中心已更新，可继续在地图上微调");
    setError("");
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
      await load();
      setMessage(completed ? "点名已完成" : "考勤已保存");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "考勤保存失败");
    } finally {
      setSaving(false);
    }
  }

  async function exportAttendance(file = templateFile.current) {
    if (exporting) return;
    if ((!!exportStart !== !!exportEnd) || (exportStart && exportEnd && exportStart > exportEnd)) {
      setError("请选择完整且有效的导出日期范围"); return;
    }
    if (!file) { templateInput.current?.click(); return; }
    setExporting(true); setError("");
    try {
      const params = exportStart && exportEnd ? `?start=${exportStart}&end=${exportEnd}` : "";
      const response = await fetch(`/api/attendance/export${params}`, { credentials: "same-origin" });
      const data = await response.json() as AttendanceExportData & { error?: string };
      if (!response.ok) throw new Error(data.error ?? "考勤数据读取失败");
      const result = await buildAttendanceWorkbook(await file.arrayBuffer(), file.name, data);
      if (result.excludedNumbers.length) {
        await requestJson("/api/attendance/template-policy", { method: "POST", body: JSON.stringify({ studentNumbers: result.excludedNumbers }) });
        if (date >= currentBeijingDate()) setStudents((current) => current.map((student) => ({ ...student, excluded: student.excluded || result.excludedNumbers.includes(student.studentNumber) })));
      }
      await requestJson("/api/attendance/export", { method: "POST" });
      templateFile.current = file;
      const url = URL.createObjectURL(new Blob([result.buffer as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      const link = document.createElement("a"); link.href = url; link.download = result.filename; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage(`已导出 ${result.filename}；模板中 ${result.excludedNumbers.length} 位黄色标记学生的考勤留空，免考勤名单从今天起生效`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "考勤导出失败"); }
    finally { setExporting(false); }
  }

  return <section className="attendance-module">
    <div className="attendance-export-controls">
      <div><strong>导出考勤表</strong><p className="muted">默认全部记录；可选择日期范围。首次导出请选择原 Excel 模板，黄色学生将同步为免考勤，历史记录保留。</p></div>
      <div className="attendance-export-fields">
        <label>开始日期<input aria-label="导出开始日期" type="date" value={exportStart} onChange={(event) => setExportStart(event.target.value)} /></label>
        <label>结束日期<input aria-label="导出结束日期" type="date" value={exportEnd} onChange={(event) => setExportEnd(event.target.value)} /></label>
        <button type="button" className="secondary" onClick={() => { setExportStart(""); setExportEnd(""); }}>全部记录</button>
        <button type="button" className="primary" disabled={exporting} onClick={() => void exportAttendance()}>{exporting ? "导出中…" : "导出 Excel"}</button>
        <button type="button" className="text-button" disabled={exporting} onClick={() => templateInput.current?.click()}>更换模板并导出</button>
        <input ref={templateInput} hidden type="file" accept=".xlsx" aria-label="选择考勤模板" onChange={(event) => { const file = event.target.files?.[0]; if (file) void exportAttendance(file); event.target.value = ""; }} />
      </div>
    </div>
    <div className="attendance-controls">
      <label>日期<input aria-label="日期" type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>
      <label>考勤时段<select aria-label="考勤时段" value={period} onChange={(event) => setPeriod(event.target.value as AttendancePeriod)}>
        <option value="morning">上午</option>
        <option value="afternoon">下午</option>
      </select></label>
      {session && <span className={`attendance-session-state ${session.status}`}>
        {session.status === "completed" ? "已完成点名" : session.mode === "geolocation" ? "定位签到进行中" : "尚未完成"}
      </span>}
    </div>
    {error && <div className="error" role="alert">{error}</div>}
    {message && <div className="success" role="status">{message}</div>}
    {loading ? <p className="module-loading">正在读取考勤名单…</p> : session ? <>
      <div className="attendance-heading">
        <div>
          <p className="eyebrow">{date} · {period === "morning" ? "上午" : "下午"} · {session.mode === "geolocation" ? "定位签到" : "手动点名"}</p>
          <h2>{session.mode === "geolocation" ? "签到名单核对" : "今日点名"}</h2>
          {session.mode === "geolocation" && <p className="muted">定位未成功的同学可在此人工核对。</p>}
        </div>
        <div className="attendance-actions">
          <button className="secondary danger" type="button" disabled={saving} onClick={() => void deleteSession()}>删除本次考勤</button>
          {session.mode === "manual" && session.status === "open" && <button className="secondary" type="button" disabled={saving} onClick={() => setCreatingMode("geolocation")}>将本场切换为定位签到</button>}
          <button className="secondary" type="button" disabled={saving} onClick={() => void save(false)}>保存点名</button><button className="primary" type="button" disabled={saving} onClick={() => void save(true)}>完成点名</button>
        </div>
      </div>
      {session.mode === "geolocation" && <div className="attendance-session-details">
        <div className="attendance-session-meta">
          <div><span>签到地点</span><strong>{session.centerLabel || "地图选定地点"}</strong><small>{session.centerLatitude?.toFixed(6)}, {session.centerLongitude?.toFixed(6)}</small></div>
          <div><span>开放时间</span><strong>{session.checkInOpensAt ? new Date(session.checkInOpensAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—"}</strong></div>
          <div><span>截止时间</span><strong>{session.checkInClosesAt ? new Date(session.checkInClosesAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—"}</strong></div>
          <div><span>签到半径</span><strong>{session.radiusMeters} 米</strong></div>
        </div>
        <AttendanceMap center={session.centerLatitude !== null && session.centerLongitude !== null ? { latitude: session.centerLatitude, longitude: session.centerLongitude } : null} readOnly />
      </div>}
      {creatingMode === "geolocation" && <LocationCheckInForm
        center={centerLatitude && centerLongitude ? { latitude: Number(centerLatitude), longitude: Number(centerLongitude) } : null}
        centerLabel={centerLabel} opensAt={opensAt} closesAt={closesAt} saving={saving}
        onCenterSelect={selectCenter} onCenterLabelChange={setCenterLabel}
        onOpensAtChange={setOpensAt} onClosesAtChange={setClosesAt}
        onCancel={() => setCreatingMode(null)} onPublish={() => void createSession("geolocation")}
      />}
      <div className="attendance-list">
        <table><thead><tr><th>序号</th><th>学生</th><th>组别</th><th>状态</th>{session.mode === "geolocation" && <th>记录来源</th>}</tr></thead><tbody>
          {students.map((student) => <tr key={student.id} className={student.excluded ? "attendance-excluded" : undefined}>
            <td>{student.attendanceOrder}</td><td>{student.name}<small>{student.studentNumber}</small></td><td>{student.groupNumber}组</td>
            <td>{student.excluded ? <span className="attendance-exemption">不计考勤</span> : <select aria-label={`${student.name}考勤状态`} value={statuses[student.id] ?? "present"} disabled={saving} onChange={(event) => setStatuses((current) => ({ ...current, [student.id]: event.target.value as AttendanceStatus }))}>{Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>}</td>
            {session.mode === "geolocation" && <td>{student.checkInSource === "geolocation" ? `定位签到${student.accuracyBucket === "high" ? " · 精度较高" : " · 精度可接受"}` : student.checkInSource === "manual" ? "管理员处理" : "未签到"}{student.markedAt && <small>{new Date(student.markedAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}</small>}</td>}
          </tr>)}
        </tbody></table>
      </div>
    </> : <div className="module-placeholder">
      <h2>{isWeekend(date) ? "周末尚未创建考勤场次" : "尚未创建考勤场次"}</h2>
      <p>选择本场使用手动点名，或发布一场定位签到任务。定位范围半径为 75 米。</p>
      {!creatingMode && <div className="attendance-actions attendance-create-actions">
        <button className="secondary" type="button" disabled={saving} onClick={() => void createSession("manual")}>创建手动点名</button>
        <button className="primary" type="button" disabled={saving} onClick={() => setCreatingMode("geolocation")}>配置定位签到</button>
      </div>}
      {creatingMode === "geolocation" && <LocationCheckInForm
        center={centerLatitude && centerLongitude ? { latitude: Number(centerLatitude), longitude: Number(centerLongitude) } : null}
        centerLabel={centerLabel} opensAt={opensAt} closesAt={closesAt} saving={saving}
        onCenterSelect={selectCenter} onCenterLabelChange={setCenterLabel}
        onOpensAtChange={setOpensAt} onClosesAtChange={setClosesAt}
        onCancel={() => setCreatingMode(null)} onPublish={() => void createSession("geolocation")}
      />}
    </div>}
  </section>;
}
