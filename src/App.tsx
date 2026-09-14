import { useEffect, useState } from "react";
import type { FormEvent } from "react";

import Assignments from "./Assignments";

type Account = {
  id: string;
  role: "owner" | "teacher" | "student";
  identifier: string;
  displayName: string;
};

const adminEntries = [
  ["考勤", "今日考勤", "开始上午或下午点名"],
  ["任务", "进行中的任务", "查看当前收取进度"],
  ["布置", "快捷布置", "创建练习或作业"],
  ["请假", "最近请假", "查看近期请假记录"],
];

const studentEntries = [
  ["01", "待提交", "查看需要提交的练习和作业"],
  ["02", "已提交", "确认文件名、大小和提交时间"],
  ["03", "最近7天内已截止", "查看近期任务记录"],
  ["04", "修改密码", "更新你的登录密码"],
];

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
  const entries = isAdmin ? adminEntries : studentEntries;
  const [screen, setScreen] = useState<"home" | "assignments">("home");
  const header = (
    <header>
      <a className="wordmark" href="/">ClassDesk</a>
      <div className="account"><span>{account.displayName} · {isAdmin ? "管理员" : "学生"}</span><button className="text-button" onClick={onLogout}>退出登录</button></div>
    </header>
  );
  if (screen === "assignments") {
    return <main className="dashboard">{header}<button className="back-button" onClick={() => setScreen("home")}>← 返回首页</button><Assignments role={account.role} /></main>;
  }
  return (
    <main className="dashboard">
      {header}
      {logoutError && <p className="logout-error error" role="alert">{logoutError}</p>}
      <section className="welcome">
        <p className="section-index">{isAdmin ? "ADMIN DESK" : "STUDENT DESK"}</p>
        <h2>{isAdmin ? "今天从哪里开始？" : "你的任务一目了然"}</h2>
        <p className="muted">第一阶段基础入口 · 具体业务将在后续阶段接入</p>
      </section>
      <section className="entry-grid">
        {entries.map(([index, title, description]) => {
          const content = <><span>{index}</span><h3>{title}</h3><p>{description}</p><b aria-hidden="true">↗</b></>;
          return isAdmin && (title === "进行中的任务" || title === "快捷布置")
            ? <button type="button" className="entry" key={title} onClick={() => setScreen("assignments")}>{content}</button>
            : <article className="entry" key={title}>{content}</article>;
        })}
      </section>
      {!isAdmin && <Assignments role="student" />}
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
