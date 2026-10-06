import { useEffect, useRef, useState } from "react";
import type { FormEvent, PointerEvent } from "react";
import { version } from "../package.json";

import Assignments from "./Assignments";
import Attendance from "./Attendance";
import CompletionLedger from "./CompletionLedger";
import GroupSubmissions from "./GroupSubmissions";
import StudentManagement from "./StudentManagement";
import StudentAttendance from "./StudentAttendance";
import SubmissionStatus from "./SubmissionStatus";

type Account = {
  id: string;
  role: "owner" | "teacher" | "student";
  identifier: string;
  displayName: string;
  groupNumber?: number;
  isGroupLeader?: boolean;
};

type WorkspaceView = "practice" | "homework" | "test" | "studentAttendance" | "group" | "tasks" | "submissions" | "attendance" | "ledger" | "students";

interface NavigationItem {
  id: WorkspaceView | string;
  label: string;
  enabled: boolean;
}

async function api(path: string, init?: RequestInit) {
  const response = await fetch(path, {
    ...init,
    credentials: "same-origin",
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
  });
  const body = (await response.json()) as { account?: Account; error?: string };
  if (!response.ok) throw new Error(body.error ?? "请求失败，请稍后重试");
  return body;
}

function Login({ onLogin }: { onLogin: (account: Account) => void }) {
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const cardRef = useRef<HTMLElement>(null);

  function moveCard(event: PointerEvent<HTMLElement>) {
    if (event.pointerType !== "mouse" || !window.matchMedia("(hover: hover) and (pointer: fine)").matches || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = Math.max(-1, Math.min(1, (event.clientX - bounds.left) / bounds.width * 2 - 1));
    const y = Math.max(-1, Math.min(1, (event.clientY - bounds.top) / bounds.height * 2 - 1));
    const card = cardRef.current;
    if (!card) return;
    card.style.setProperty("--tilt-x", `${-y * 5}deg`);
    card.style.setProperty("--tilt-y", `${x * 7}deg`);
    card.style.setProperty("--shine-x", `${(x + 1) * 50}%`);
    card.style.setProperty("--shine-y", `${(y + 1) * 50}%`);
    card.style.setProperty("--shine-angle", `${120 + x * 25 - y * 15}deg`);
    card.style.setProperty("--shine-opacity", ".65");
  }

  function resetCard() {
    const card = cardRef.current;
    if (!card) return;
    card.style.setProperty("--tilt-x", "0deg");
    card.style.setProperty("--tilt-y", "0deg");
    card.style.setProperty("--shine-opacity", "0");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSubmitting(true);
    setError("");
    try {
      const result = await api("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ identifier: form.get("identifier"), password: form.get("password") }),
      });
      if (result.account) onLogin(result.account);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "登录失败");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="login-shell" onPointerMove={moveCard} onPointerLeave={resetCard} onPointerCancel={resetCard}>
      <div className="login-brand"><strong>ClassDesk</strong><span className="login-version">v{version}</span></div>
      <div className="login-card-stage">
      <section ref={cardRef} className="login-panel" aria-label="账号登录">
        <form onSubmit={submit}>
          <h2>登录</h2>
          <label>学号或邮箱<input name="identifier" autoComplete="username" required /></label>
          <label>密码<input name="password" type="password" autoComplete="current-password" required /></label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary" disabled={submitting}>{submitting ? "登录中…" : "登录"}</button>
        </form>
      </section>
      </div>
    </main>
  );
}

function ChangePassword({ onClose }: { onClose: () => void }) {
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError("");
    setMessage("");
    setSubmitting(true);
    try {
      await api("/api/auth/change-password", {
        method: "POST",
        body: JSON.stringify({ currentPassword: form.get("currentPassword"), newPassword: form.get("newPassword") }),
      });
      setMessage("密码已修改");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "修改失败，请重试");
    } finally {
      setSubmitting(false);
    }
  }

  return <div className="account-dialog-backdrop" role="presentation">
    <section className="account-dialog" role="dialog" aria-modal="true" aria-labelledby="change-password-title">
      <form onSubmit={submit}>
        <h2 id="change-password-title">修改密码</h2>
        <label>当前密码<input name="currentPassword" type="password" autoComplete="current-password" required /></label>
        <label>新密码（至少 8 位）<input name="newPassword" type="password" autoComplete="new-password" minLength={8} required /></label>
        {error && <p className="error" role="alert">{error}</p>}
        {message && <p className="success" role="status">{message}</p>}
        <div className="form-actions">
          <button type="button" className="secondary" onClick={onClose}>关闭</button>
          <button className="primary" disabled={submitting}>{submitting ? "保存中…" : "保存新密码"}</button>
        </div>
      </form>
    </section>
  </div>;
}

function Dashboard({ account, onLogout, logoutError }: { account: Account; onLogout: () => void; logoutError: string }) {
  const isAdmin = account.role !== "student";
  const [view, setView] = useState<WorkspaceView>(isAdmin ? "tasks" : "practice");
  const [changingPassword, setChangingPassword] = useState(false);
  const studentItems: NavigationItem[] = [
    { id: "practice", label: "练习", enabled: true },
    { id: "homework", label: "作业", enabled: true },
    { id: "test", label: "测试", enabled: true },
    { id: "studentAttendance", label: "考勤签到", enabled: true },
    ...(account.isGroupLeader ? [{ id: "group", label: "本组提交情况", enabled: true }] : []),
  ];
  const adminItems: NavigationItem[] = [
    { id: "tasks", label: "任务管理", enabled: true },
    { id: "submissions", label: "提交情况", enabled: true },
    { id: "exports", label: "批量导出", enabled: false },
    { id: "attendance", label: "今日考勤", enabled: true },
    { id: "leave", label: "请假记录", enabled: false },
    { id: "ledger", label: "完成率台账", enabled: true },
    { id: "students", label: "学生管理", enabled: true },
    ...(account.role === "owner" ? [
      { id: "logs", label: "操作日志", enabled: false },
    ] : []),
  ];
  const items = isAdmin ? adminItems : studentItems;
  const currentLabel = items.find((item) => item.id === view)?.label ?? "工作台";
  const roleLabel = account.role === "owner" ? "班长" : account.role === "teacher" ? "老师" : account.isGroupLeader ? `${account.groupNumber ?? ""}组组长` : "学生";

  return (
    <main className="workspace-shell">
      <aside className="workspace-sidebar">
        <div className="sidebar-brand"><strong>ClassDesk</strong><span>CLASS WORKSPACE</span></div>
        <nav aria-label="工作台导航">
          <p>工作区</p>
          {items.map((item) => item.enabled ? (
            <button key={item.id} type="button" className={view === item.id ? "active" : ""} aria-current={view === item.id ? "page" : undefined} onClick={() => setView(item.id as WorkspaceView)}>
              <span>{item.label}</span>
            </button>
          ) : (
            <div className="nav-pending" key={item.id}><span>{item.label}</span><small>后续</small></div>
          ))}
        </nav>
        <div className="sidebar-account">
          <span className="account-avatar">{account.displayName.slice(0, 1)}</span>
          <div><strong>{account.displayName}</strong><span>{roleLabel}</span></div>
          <div className="sidebar-account-actions">
            <button className="text-button" onClick={() => setChangingPassword(true)}>修改密码</button>
            <button className="text-button" onClick={onLogout}>退出登录</button>
          </div>
        </div>
      </aside>
      <section className="workspace-content">
        <header className="workspace-topbar">
          <div><p>{isAdmin ? "ADMINISTRATION" : "COURSEWORK"}</p><h1>{currentLabel}</h1></div>
          <span>{roleLabel}</span>
        </header>
        {logoutError && <p className="workspace-error error" role="alert">{logoutError}</p>}
        {!isAdmin && <>
          <div hidden={view !== "practice"}><Assignments role="student" kindFilter="练习" /></div>
          <div hidden={view !== "homework"}><Assignments role="student" kindFilter="作业" /></div>
          <div hidden={view !== "test"}><Assignments role="student" kindFilter="测试" /></div>
          {view === "studentAttendance" && <StudentAttendance />}
          {view === "group" && <GroupSubmissions />}
        </>}
        {isAdmin && view === "tasks" && <Assignments role={account.role} />}
        {isAdmin && view === "submissions" && <SubmissionStatus />}
        {isAdmin && view === "attendance" && <Attendance />}
        {isAdmin && view === "ledger" && <CompletionLedger />}
        {isAdmin && view === "students" && <StudentManagement />}
      </section>
      {changingPassword && <ChangePassword onClose={() => setChangingPassword(false)} />}
    </main>
  );
}

export default function App() {
  const [account, setAccount] = useState<Account | null>(null);
  const [loading, setLoading] = useState(true);
  const [logoutError, setLogoutError] = useState("");

  useEffect(() => {
    let active = true;
    api("/api/auth/me").then(({ account: current }) => active && current && setAccount(current)).catch(() => undefined).finally(() => active && setLoading(false));
    return () => { active = false; };
  }, []);

  async function logout() {
    setLogoutError("");
    try {
      await api("/api/auth/logout", { method: "POST" });
      setAccount(null);
    } catch (reason) {
      setLogoutError(reason instanceof Error ? reason.message : "退出失败，请重试");
    }
  }

  if (loading) return <main className="loading">正在打开 ClassDesk…</main>;
  return account ? <Dashboard account={account} onLogout={logout} logoutError={logoutError} /> : <Login onLogin={setAccount} />;
}
