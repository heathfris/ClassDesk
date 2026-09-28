import { useEffect, useState } from "react";

type CheckInTask = {
  id: string;
  date: string;
  period: "morning" | "afternoon";
  opensAt: string;
  closesAt: string;
  status: "present" | "absent" | "leave";
  checkedIn: boolean;
  markedAt: string | null;
  accuracyBucket: "high" | "acceptable" | null;
};

function describeLocationError(error: GeolocationPositionError): string {
  if (error.code === error.PERMISSION_DENIED) return "你拒绝了浏览器定位权限。可在浏览器设置中允许定位后重试，或联系老师核对。";
  if (error.code === error.POSITION_UNAVAILABLE) return "设备暂时无法获取位置。请检查系统定位/Wi-Fi 后重试，或联系老师核对。";
  return "获取位置超时。请重试，或联系老师核对。";
}

export default function StudentAttendance() {
  const [tasks, setTasks] = useState<CheckInTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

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

  useEffect(() => { void load(); }, []);

  function checkIn(task: CheckInTask) {
    setError("");
    setMessage("");
    if (!navigator.geolocation) {
      setError("当前浏览器不支持定位。请用手机或支持定位的设备重试，或联系老师核对。");
      return;
    }
    setSubmitting(task.id);
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      try {
        const response = await fetch(`/api/attendance/${task.id}/check-in`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy }),
        });
        const body = await response.json() as { error?: string; markedAt?: string; alreadyCheckedIn?: boolean };
        if (!response.ok) throw new Error(body.error ?? "签到失败，请重试");
        setTasks((current) => current.map((item) => item.id === task.id ? {
          ...item, checkedIn: true, status: "present", markedAt: body.markedAt ?? new Date().toISOString(),
        } : item));
        setMessage(body.alreadyCheckedIn ? "本场已经签到成功" : "签到成功");
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "签到失败，请重试");
      } finally {
        setSubmitting(null);
      }
    }, (reason) => {
      setError(describeLocationError(reason));
      setSubmitting(null);
    }, { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 });
  }

  return <section className="student-attendance">
    {error && <p className="error" role="alert">{error}</p>}
    {message && <p className="success" role="status">{message}</p>}
    {loading ? <p className="module-loading">正在查找开放的签到任务…</p> : tasks.length === 0 ? <div className="module-placeholder"><h2>当前没有开放的签到</h2><p>老师发布签到任务后，这里会显示签到入口。</p></div> : tasks.map((task) => <article className="student-checkin-card" key={task.id}>
      <p className="eyebrow">{task.date} · {task.period === "morning" ? "上午" : "下午"}</p>
      <h2>课堂定位签到</h2>
      <p>签到范围为教学楼中心周边 75 米。请在签到时允许浏览器获取位置；位置只用于本次校验，不会保存。</p>
      <p className="muted">开放至 {new Date(task.closesAt).toLocaleTimeString("zh-CN", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit" })}</p>
      {task.checkedIn ? <div className="success" role="status">已签到 · {task.markedAt ? new Date(task.markedAt).toLocaleTimeString("zh-CN", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "记录已保存"}</div>
        : <button className="primary" type="button" disabled={submitting !== null} onClick={() => checkIn(task)}>{submitting === task.id ? "正在获取位置…" : "定位并签到"}</button>}
    </article>)}
  </section>;
}
