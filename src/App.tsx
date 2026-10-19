import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { version } from "../package.json";

import Assignments from "./Assignments";
import Attendance from "./Attendance";
import CompletionLedger from "./CompletionLedger";
import StudentCompletion from "./StudentCompletion";
import GroupSubmissions from "./GroupSubmissions";
import StudentManagement from "./StudentManagement";
import StudentAttendance from "./StudentAttendance";
import SubmissionStatus from "./SubmissionStatus";
import FeedbackDialog from "./FeedbackDialog";
import ReleaseNotes from "./ReleaseNotes";
import { useFeedback } from "./useFeedback";
import { useStudentWorkspace } from "./useStudentWorkspace";
import { StatusRing, TaskDot } from "./SidebarIndicators";
import { useCardReflection } from "./useCardReflection";
import CopilotHost, { type PageCandidate } from "./teacher-ai/CopilotHost";

type Account = {
  id: string;
  role: "owner" | "teacher" | "student";
  identifier: string;
  displayName: string;
  groupNumber?: number;
  isGroupLeader?: boolean;
  readOnly?: boolean;
};

type WorkspaceView = "practice" | "homework" | "test" | "studentAttendance" | "group" | "tasks" | "submissions" | "attendance" | "completion" | "ledger" | "students" | "teacherAI";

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

function Login({ onLogin, leaving = false }: { onLogin: (account: Account) => void; leaving?: boolean }) {
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const { cardRef, moveCard, resetCard } = useCardReflection();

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
      <div className="login-brand"><strong>ClassDesk</strong><span className="login-version">v{version}</span></div>
      <div className="login-card-stage" onPointerMove={moveCard} onPointerLeave={resetCard} onPointerCancel={resetCard}>
      <section ref={cardRef} className="login-panel" aria-label="账号登录">
        <form onSubmit={submit}>
          <h2>登录</h2>
          <label>学号或邮箱<input name="identifier" autoComplete="username" disabled={leaving} required /></label>
          <label>密码<input name="password" type="password" autoComplete="current-password" disabled={leaving} required /></label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary" disabled={submitting || leaving}>{leaving ? "正在进入…" : submitting ? "登录中…" : "登录"}</button>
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
  const readOnly = account.readOnly === true;
  const [view, setView] = useState<WorkspaceView>(isAdmin ? "tasks" : "practice");
  const [changingPassword, setChangingPassword] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [teacherAIEnabled, setTeacherAIEnabled] = useState(false);
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [copilotCandidate, setCopilotCandidate] = useState<PageCandidate | null>(null);
  const observePage = useCallback((page: Omit<PageCandidate, 'clientContextVersion'>) => {
    setCopilotCandidate(previous => ({ ...page, clientContextVersion: (previous?.clientContextVersion ?? 0) + 1 }));
  }, []);
  const referenceAssignment = useCallback((id: string, label: string) => { observePage({ page: 'assignment', candidateId: id, displayLabel: label }); setCopilotOpen(true); }, [observePage]);
  useEffect(() => {
    if (account.role !== "owner" || account.readOnly) return;
    let cancelled = false;
    void fetch("/api/teacher-ai/capability", { credentials: "same-origin" }).then(async (r) => {
      if (r.ok && !cancelled) setTeacherAIEnabled((await r.json() as { enabled?: boolean }).enabled === true);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [account.id, account.role, account.readOnly]);
  const feedback = useFeedback();
  const studentWorkspace = useStudentWorkspace(!isAdmin);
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
    { id: "attendance", label: "今日考勤", enabled: true },
    { id: "leave", label: "请假记录", enabled: false },
    { id: "completion", label: "学生完成详情", enabled: true },
    { id: "ledger", label: "完成率台账", enabled: true },
    { id: "students", label: "学生管理", enabled: true },
    ...(teacherAIEnabled ? [{ id: "teacherAI", label: "教师 AI 助理", enabled: true }] : []),
    ...(account.role === "owner" ? [
    ] : []),
  ];
  const items = isAdmin ? adminItems : studentItems;
  const currentLabel = items.find((item) => item.id === view)?.label ?? "工作台";
  const roleLabel = readOnly ? "预览账号" : account.role === "owner" ? "班长" : account.role === "teacher" ? "老师" : account.isGroupLeader ? `${account.groupNumber ?? ""}组组长` : "学生";

  return (
    <main className="workspace-shell">
      <aside className="workspace-sidebar">
        <div className="sidebar-brand"><div className="sidebar-brand-row"><strong>ClassDesk</strong><ReleaseNotes key={account.id} accountId={account.id} /></div><span>CLASS WORKSPACE</span></div>
        <nav aria-label="工作台导航">
          <p>工作区</p>
          {items.map((item) => item.enabled ? (
            <button key={item.id} type="button" className={view === item.id ? "active" : ""} aria-current={view === item.id ? "page" : undefined} onClick={() => { setView(item.id as WorkspaceView); if (!isAdmin) studentWorkspace.refreshForView(item.id); }}>
              <span>{item.label}</span>
              {!isAdmin && ["practice", "homework", "test"].includes(item.id) && <TaskDot assignments={studentWorkspace.assignmentData.assignments} kind={item.id === "practice" ? "练习" : item.id === "homework" ? "作业" : "测试"} />}
              {item.id === "studentAttendance" && <StatusRing tasks={studentWorkspace.attendanceData.tasks} />}
            </button>
          ) : (
            <div className="nav-pending" key={item.id}><span>{item.label}</span><small>后续</small></div>
          ))}
          {!readOnly && <button type="button" onClick={() => { feedback.clearIndicator(); setFeedbackOpen(true); }}><span>问题反馈</span><StatusRing status={feedback.status} startedAt={feedback.startedAt} /></button>}
        </nav>
        <div className="sidebar-account">
          <span className="account-avatar">{account.displayName.slice(0, 1)}</span>
          <div><strong>{account.displayName}</strong><span>{roleLabel}</span></div>
          <div className="sidebar-account-actions">
            {!readOnly && <button className="text-button" onClick={() => setChangingPassword(true)}>修改密码</button>}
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
        {readOnly && <p className="preview-notice" role="status">只读预览：学生姓名、学号已脱敏，不能修改、提交、下载或导出。</p>}
        {feedback.status === "failed" && <p className="workspace-error error" role="alert">反馈发送失败或结果待确认，请打开“问题反馈 → 反馈记录”查看。</p>}
        {!isAdmin && <>
          <div hidden={view !== "practice"}><Assignments role="student" kindFilter="练习" studentData={studentWorkspace.assignmentData} /></div>
          <div hidden={view !== "homework"}><Assignments role="student" kindFilter="作业" studentData={studentWorkspace.assignmentData} /></div>
          <div hidden={view !== "test"}><Assignments role="student" kindFilter="测试" studentData={studentWorkspace.assignmentData} /></div>
          {view === "studentAttendance" && <StudentAttendance data={studentWorkspace.attendanceData} />}
          {view === "group" && <GroupSubmissions />}
        </>}
        {isAdmin && view === "tasks" && <Assignments role={account.role} readOnly={readOnly} onCopilotReference={teacherAIEnabled ? referenceAssignment : undefined} />}
        {isAdmin && view === "submissions" && <SubmissionStatus readOnly={readOnly} />}
        {isAdmin && view === "attendance" && <Attendance readOnly={readOnly} onCopilotContext={teacherAIEnabled ? observePage : undefined} />}
        {isAdmin && view === "ledger" && <CompletionLedger readOnly={readOnly} />}
        {isAdmin && view === "completion" && <StudentCompletion />}
        {isAdmin && view === "students" && <StudentManagement readOnly={readOnly} />}
        {teacherAIEnabled && <CopilotHost view={view} candidate={copilotCandidate && ((view === 'tasks' && copilotCandidate.page === 'assignment') || (view === 'attendance' && copilotCandidate.page === 'attendance')) ? copilotCandidate : null} open={copilotOpen} onOpen={setCopilotOpen}/>}
      </section>
      {changingPassword && <ChangePassword onClose={() => setChangingPassword(false)} />}
      {feedbackOpen && <FeedbackDialog onClose={() => setFeedbackOpen(false)} onSubmit={(description) => { void feedback.send(description, currentLabel); setFeedbackOpen(false); }} sending={feedback.status === "sending"} records={feedback.records} historyLoading={feedback.historyLoading} historyError={feedback.historyError} onHistory={() => void feedback.loadHistory()} />}
    </main>
  );
}

export default function App() {
  const [account, setAccount] = useState<Account | null>(null);
  const [loading, setLoading] = useState(true);
  const [logoutError, setLogoutError] = useState("");
  const [curtain, setCurtain] = useState(false);

  useEffect(() => {
    if (!curtain) return;
    const timer = window.setTimeout(() => setCurtain(false), 800);
    return () => window.clearTimeout(timer);
  }, [curtain]);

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
      setCurtain(false);
    } catch (reason) {
      setLogoutError(reason instanceof Error ? reason.message : "退出失败，请重试");
    }
  }

  if (loading) return <main className="loading">正在打开 ClassDesk…</main>;
  function loggedIn(next: Account) {
    setCurtain(!window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    setAccount(next);
  }
  return <>
    {account && <Dashboard account={account} onLogout={logout} logoutError={logoutError} />}
    {(!account || curtain) && <div className={`login-curtain${curtain ? " lifting" : ""}`} onAnimationEnd={(event) => { if (event.target === event.currentTarget) setCurtain(false); }}>
      <Login onLogin={loggedIn} leaving={curtain} />
    </div>}
  </>;
}
