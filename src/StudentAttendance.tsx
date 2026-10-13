import { useEffect, useRef, useState } from "react";
import { acquireCheckInLocation } from "./checkInLocation";

export type CheckInTask = {
  id: string;
  mode?: "geolocation" | "code";
  date: string;
  period: "morning" | "afternoon";
  opensAt: string;
  closesAt: string;
  centerLatitude: number | null;
  centerLongitude: number | null;
  status: "present" | "absent" | "leave";
  checkedIn: boolean;
  markedAt: string | null;
  accuracyBucket: "high" | "acceptable" | null;
};

export type StudentAttendanceData = { tasks: CheckInTask[]; loading: boolean; error: string; setTasks: React.Dispatch<React.SetStateAction<CheckInTask[]>> };

export default function StudentAttendance({ data }: { data?: StudentAttendanceData }) {
  const [localTasks, setLocalTasks] = useState<CheckInTask[]>([]);
  const [localLoading, setLoading] = useState(true);
  const tasks = data?.tasks ?? localTasks;
  const setTasks = data?.setTasks ?? setLocalTasks;
  const loading = data?.loading ?? localLoading;
  const [submitting, setSubmitting] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [progress, setProgress] = useState("");
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [errorTaskId, setErrorTaskId] = useState<string | null>(null);
  const attempt = useRef<AbortController | null>(null);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/attendance/check-in", { credentials: "same-origin" });
      const body = await response.json() as { tasks?: CheckInTask[]; error?: string };
      if (!response.ok) throw new Error(body.error ?? "考勤任务读取失败，请稍后重试");
      setTasks(body.tasks ?? []);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "考勤任务读取失败");
    } finally {
      setLoading(false);
    }
  }

  const hasSharedData = !!data;
  useEffect(() => {
    if (!hasSharedData) void load();
    return () => {
      const controller = attempt.current;
      attempt.current = null;
      controller?.abort();
    };
  }, [hasSharedData]);

  async function checkIn(task: CheckInTask) {
    if (attempt.current) return;
    setError("");
    setMessage("");
    setErrorTaskId(task.id);
    const isCode = task.mode === "code";
    const code = codes[task.id] ?? "";
    if (isCode && !/^[1-9][0-9]$/.test(code)) {
      setError("请输入 10–99 的两位考勤码");
      return;
    }
    if (!isCode && !navigator.geolocation) {
      setError("当前浏览器不支持定位。请用手机或支持定位的设备重试，或联系老师核对。");
      return;
    }
    setSubmitting(task.id);
    setProgress(isCode ? "正在提交签到…" : "正在获取位置，最多等待 15 秒…");
    const controller = new AbortController();
    attempt.current = controller;
    let submitTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      let payload: Record<string, string | number> = { code };
      if (!isCode) {
        const center = typeof task.centerLatitude === "number" && typeof task.centerLongitude === "number"
          ? { latitude: task.centerLatitude, longitude: task.centerLongitude } : null;
        const { coords } = await acquireCheckInLocation(navigator.geolocation, controller.signal, (accuracy, elapsedSeconds) => {
          setProgress(accuracy === null
            ? `已等待 ${elapsedSeconds} 秒，正在获取位置，最多等待 15 秒…`
            : `已等待 ${elapsedSeconds} 秒，最佳定位误差约 ${Math.ceil(accuracy)} 米，正在等待更准确的位置…`);
        }, center);
        if (controller.signal.aborted) return;
        setProgress(`定位误差约 ${Math.ceil(coords.accuracy)} 米，正在提交签到…`);
        payload = { latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy };
      }
      submitTimer = setTimeout(() => controller.abort(), 2_000);
      const response = await fetch(`/api/attendance/${task.id}/check-in`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      const body = await response.json() as { error?: string; markedAt?: string; alreadyCheckedIn?: boolean };
      if (attempt.current !== controller || controller.signal.aborted) return;
      if (!response.ok) throw new Error(body.error ?? "签到失败，请重试");
      setTasks((current) => current.map((item) => item.id === task.id ? {
        ...item, checkedIn: true, status: "present", markedAt: body.markedAt ?? new Date().toISOString(),
      } : item));
      setMessage(body.alreadyCheckedIn ? "本场已经签到成功" : "签到成功");
    } catch (reason) {
      if (attempt.current === controller) {
        setError(controller.signal.aborted
          ? "提交超时，签到结果待确认。请刷新页面查看签到状态；未签到可重试，重复提交不会重复计入。"
          : reason instanceof Error ? reason.message : "签到失败，请重试");
      }
    } finally {
      clearTimeout(submitTimer);
      if (attempt.current === controller) {
        attempt.current = null;
        setProgress("");
        setSubmitting(null);
      }
    }
  }

  return <section className="student-attendance">
    {((error && !tasks.some((task) => task.id === errorTaskId && task.mode === "code")) || data?.error) && <p className="error" role="alert">{error || data?.error}</p>}
    {message && <p className="success" role="status">{message}</p>}
    {progress && <p className="muted" role="status" aria-live="polite">{progress}</p>}
    {loading ? <p className="module-loading">正在查找开放的签到任务…</p> : tasks.length === 0 ? <div className="module-placeholder"><h2>当前没有开放的签到</h2><p>老师发布签到任务后，这里会显示签到入口。</p></div> : tasks.map((task) => <article className="student-checkin-card" key={task.id}>
      <p className="eyebrow">{task.date} · {task.period === "morning" ? "上午" : "下午"}</p>
      <h2>{task.mode === "code" ? "考勤码签到" : "地理位置签到"}</h2>
      {task.mode !== "code" && <p>签到范围为教学楼中心周边 75 米，允许的定位误差不超过 150 米。请在签到时允许浏览器获取位置；位置只用于本次校验，不会保存。</p>}
      <p className="muted">开放至 {new Date(task.closesAt).toLocaleTimeString("zh-CN", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit" })}</p>
      {task.checkedIn ? <div className="success" role="status">已签到 · {task.markedAt ? new Date(task.markedAt).toLocaleTimeString("zh-CN", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "记录已保存"}</div>
        : task.mode === "code" ? <form className="student-code-form" onSubmit={(event) => { event.preventDefault(); void checkIn(task); }}>
          <label htmlFor={`attendance-code-${task.id}`}>考勤码</label>
          <input id={`attendance-code-${task.id}`} type="text" inputMode="numeric" pattern="[1-9][0-9]" maxLength={2} autoComplete="off" placeholder="输入两位数字" value={codes[task.id] ?? ""} disabled={submitting !== null}
            aria-invalid={!!error && errorTaskId === task.id} aria-describedby={error && errorTaskId === task.id ? `attendance-code-error-${task.id}` : undefined}
            onChange={(event) => { setCodes((current) => ({ ...current, [task.id]: event.target.value })); if (errorTaskId === task.id) setError(""); }} />
          {error && errorTaskId === task.id && <p className="error" role="alert" id={`attendance-code-error-${task.id}`}>{error}</p>}
          <button className="primary" type="submit" disabled={submitting !== null}>{submitting === task.id ? "正在签到…" : "确认签到"}</button>
        </form>
        : <button className="primary" type="button" disabled={submitting !== null} onClick={() => void checkIn(task)}>{submitting === task.id ? "正在签到…" : "定位并签到"}</button>}
    </article>)}
  </section>;
}
