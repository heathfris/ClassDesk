import { useEffect, useState } from "react";
import type { FormEvent } from "react";

import Assignments from "./Assignments";
import GroupSubmissions from "./GroupSubmissions";
import StudentManagement from "./StudentManagement";
import SubmissionStatus from "./SubmissionStatus";

type Account = {
  id: string;
  role: "owner" | "teacher" | "student";
  identifier: string;
  displayName: string;
  groupNumber?: number;
  isGroupLeader?: boolean;
};

type WorkspaceView = "practice" | "homework" | "group" | "tasks" | "submissions" | "students";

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
    <main className="login-shell">
      <section className="brand-panel" aria-label="ClassDesk 介绍">
        <p className="eyebrow">潍坊学院 · 数字媒体技术</p>
        <div><h1>ClassDesk</h1><p className="brand-copy">把点名、收取和整理，放回一张安静的课桌。</p></div>
        <div className="record-mark"><strong>36</strong><span>CLASS RECORDS</span></div>
      </section>
      <section className="login-panel">
        <form onSubmit={submit}>
          <p className="section-index">01 / 登录</p>
          <h2>欢迎回来</h2>
          <p className="muted">使用班级分配的账号进入工作台。</p>
          <label>学号或邮箱<input name="identifier" autoComplete="username" required /></label>
          <label>密码<input name="password" type="password" autoComplete="current-password" required /></label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary" disabled={submitting}>{submitting ? "登录中…" : "登录"}</button>
        </form>
      </section>
    </main>
  );
}

function Dashboard({ account, onLogout, logoutError }: { account: Account; onLogout: () => void; logoutError: string }) {
  const isAdmin = account.role !== "student";
  const [view, setView] = useState<WorkspaceView>(isAdmin ? "tasks" : "practice");
  const studentItems: NavigationItem[] = [
    { id: "practice", label: "练习", enabled: true },
    { id: "homework", label: "作业", enabled: true },
    ...(account.isGroupLeader ? [{ id: "group", label: "本组提交情况", enabled: true }] : []),
  ];
  const adminItems: NavigationItem[] = [
    { id: "tasks", label: "任务管理", enabled: true },
    { id: "submissions", label: "提交情况", enabled: true },
    { id: "exports", label: "批量导出", enabled: false },
    { id: "attendance", label: "今日考勤", enabled: false },
    { id: "leave", label: "请假记录", enabled: false },
    { id: "ledger", label: "完成率台账", enabled: false },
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
          <button className="text-button" onClick={onLogout}>退出登录</button>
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
          {view === "group" && <GroupSubmissions />}
        </>}
        {isAdmin && view === "tasks" && <Assignments role={account.role} />}
        {isAdmin && view === "submissions" && <SubmissionStatus />}
        {isAdmin && view === "students" && <StudentManagement />}
      </section>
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
