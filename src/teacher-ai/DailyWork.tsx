import { useEffect, useState } from 'react';
import { DailyExportCard, downloadDailyExport } from './DailyExport';
import './daily-work.css';

type Params = { from?: string; to?: string; period?: string | null; objectCode?: string; tool?: string };
type Conversation = { id: string; revision: number; context: Params; updatedAt: string };
type Row = Record<string, unknown>;
type Step = { id: string; taskId: string; revision: number; tool: string; status: string; params: Params; needs?: string[]; choices?: { code: string; label: string; groupNumber?: number; date?: string }[]; result?: Row & { rows?: Row[] }; export?: { id: string; status: string; expiresAt: string; params: Params }; modelCalls: number; tokens: number; error?: string };
type View = { conversation: Conversation; steps: Step[] };
type Event = { id: string; occurred_at: string; event: string; status: string; tool: string | null; task_id: string | null; step_id: string | null; attempt_id: string | null; request_id: string; actor_id: string | null; session_id: string | null; target_ref: string | null; confirmed_at: string | null; resume_from: string | null; policy_version: string; verdict: string; params: Params; confirmation_revision: number | null; receipt_id: string | null; business_audit_id: string | null; model_name: string | null; tokens: number; elapsed_ms: number; error_code: string | null; changes: unknown };
const labels: Record<string, string> = { attendance_details: '考勤逐人明细', assignment_missing: '任务未交名单', student_completion: '学生完成详情', attendance_excel: '考勤 Excel', ledger_excel: '完成率台账 Excel', planning: '执行中', needs_input: '待补充', succeeded: '已完成', failed: '失败', cancelled: '已取消', prepared: '待点击下载', authorized: '已授权，等待生成回报', generated: '已生成，尚无下载回报', download_triggered: '已触发浏览器下载', generation_failed: '生成失败', invalidated: '范围已变化，卡片失效', present: '出勤', absent: '缺勤', leave: '请假', morning: '上午', afternoon: '下午', file: '真实文件', ledger: '历史台账' };
const text = (value: unknown) => value == null ? '未记录' : typeof value === 'boolean' ? value ? '是' : '否' : labels[String(value)] ?? String(value);
const toolLabels = { attendance_details: '考勤逐人明细', assignment_missing: '任务未交名单', student_completion: '学生完成详情', attendance_excel: '考勤 Excel', ledger_excel: '完成率台账 Excel', 'attendance.create': '创建考勤', 'student.create': '新增学生', 'student.edit': '编辑学生', 'student.disable': '停用学生', 'student.enable': '恢复学生', 'student.reset_password': '重置密码', 'assignment.create': '作业草稿', 'assignment.publish': '发布作业', 'assignment.reschedule': '作业改期', query: '查询分析' };
const time = (value: string) => new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'medium' }).format(new Date(value));
const range = (params: Params) => `${params.from ?? '待选日期'} 至 ${params.to ?? '待选日期'}${params.period ? ` · ${text(params.period)}` : ' · 全部时段'}`;
async function api<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api/teacher-ai/daily${path}`, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json(); if (!response.ok) throw new Error(data.error ?? '请求失败，请回查'); return data;
}
function Details({ step }: { step: Step }) {
  const result = step.result; if (!result) return null;
  const columns = step.tool === 'attendance_details' ? [['date', '日期'], ['period', '时段'], ['name', '学生'], ['excluded', '免考勤'], ['status', '记录']]
    : step.tool === 'assignment_missing' ? [['code', '代号'], ['name', '学生'], ['groupNumber', '组别']]
      : [['date', '布置日期'], ['title', '任务'], ['kind', '类型'], ['source', '来源'], ['submitted', '已完成']];
  const counts = (key: string) => { const value = result[key] as { expected: number; submitted: number } | undefined; return value ? `${key === 'live' ? '真实文件' : '历史台账'}：应交${value.expected}，已交${value.submitted}` : ''; };
  return <div className="daily-result">
    {(result.name != null || result.title != null) && <p>查询对象：{String(result.name ?? result.title)}（{step.params.objectCode}）</p>}
    <p>{range(result as Params)}{result.people != null && ` · ${result.people}人`}{result.expected != null && ` · 快照应交${result.expected}人，真实提交${result.submitted}人`}</p>
    {result.live != null && <p>{counts('live')}；{counts('history')}</p>}
    <p className="muted">{String(result.definition ?? '')}</p>
    {Array.isArray(result.missingDates) && result.missingDates.length > 0 && <p>无场次日期：{result.missingDates.join('、')}，未计作缺勤。</p>}
    {result.detailUnavailable === true && <p role="status">原对象详情已不可回查，显示当时聚合回执。</p>}
    {result.rows && (result.rows.length ? <div className="teacher-ai-table"><table aria-label={labels[step.tool]}><thead><tr>{columns.map(([key, label]) => <th key={key}>{label}</th>)}</tr></thead><tbody>{result.rows.map((row, i) => <tr key={i}>{columns.map(([key]) => <td key={key}>{text(row[key])}</td>)}</tr>)}</tbody></table></div> : <p>本范围没有对应记录。</p>)}
    {result.readAt != null && <small className="muted">详情回查于 {time(String(result.readAt))}，可能与初次查询后变更的数据不同。</small>}
  </div>;
}
function InputCard({ step, busy, resolve, cancel }: { step: Step; busy: boolean; resolve: (params: Params) => void; cancel: () => void }) {
  const [params, setParams] = useState<Params>(step.params);
  const change = (key: keyof Params, value: string) => setParams(previous => ({ ...previous, [key]: value || undefined }));
  return <form className="daily-input" onSubmit={event => { event.preventDefault(); resolve(params); }}>
    <p>请补充{[step.needs?.includes('objectCode') && '对象', step.needs?.includes('from') && '日期范围', step.needs?.includes('period') && '时段'].filter(Boolean).join('、')}，明确后自动查询。</p>
    {step.needs?.includes('period') && <label>查询时段<select required value={params.period === null ? 'all' : params.period ?? ''} onChange={e => setParams(previous => ({ ...previous, period: e.target.value === 'all' ? null : e.target.value || undefined }))}><option value="">请选择明确时段</option><option value="morning">只看上午</option><option value="afternoon">只看下午</option><option value="all">上午和下午</option></select></label>}
    {step.choices && step.choices.length > 0 && <label>选择{step.tool === 'assignment_missing' ? '任务' : '学生'}<select aria-label="日常查询对象" required value={params.objectCode ?? ''} onChange={e => change('objectCode', e.target.value)}><option value="">请选择明确对象</option>{step.choices.map(choice => <option key={choice.code} value={choice.code}>{choice.label}（{choice.groupNumber ? `第${choice.groupNumber}组 · ` : ''}{choice.date ? `${choice.date} · ` : ''}{choice.code}）</option>)}</select></label>}
    {step.tool !== 'assignment_missing' && <div className="daily-inline"><label>开始日期<input type="date" required value={params.from ?? ''} onChange={e => change('from', e.target.value)}/></label><label>结束日期<input type="date" required value={params.to ?? ''} onChange={e => change('to', e.target.value)}/></label></div>}
    <div className="daily-inline"><button className="primary" disabled={busy || step.needs?.includes('period') && params.period === undefined}>补齐并继续</button><button type="button" disabled={busy} onClick={cancel}>取消此步</button></div>
  </form>;
}
export default function DailyWork({ modelAvailable }: { modelAvailable: boolean }) {
  const [conversations, setConversations] = useState<Conversation[]>([]), [view, setView] = useState<View | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [message, setMessage] = useState('');
  const [events, setEvents] = useState<Event[]>([]), [cursor, setCursor] = useState<string | null>(null), [filters, setFilters] = useState({ from: '', to: '', task: '', tool: '', status: '' });
  const [onlyCurrent, setOnlyCurrent] = useState(true);
  const install = (data: View) => { setView(data); setConversations(previous => [data.conversation, ...previous.filter(c => c.id !== data.conversation.id)]); };
  async function load(id: string) { install(await api<View>(`/conversations/${encodeURIComponent(id)}`)); }
  async function run(work: () => Promise<void>) { setBusy(true); setError(''); setNotice(''); try { await work(); } catch (cause) { setError(cause instanceof Error ? cause.message : '请求失败，请回查'); } finally { setBusy(false); } }
  useEffect(() => { let active = true; void (async () => {
    try { const data = await api<{ conversations: Conversation[] }>('/conversations'); if (!active) return; setConversations(data.conversations); if (data.conversations[0]) { const restored = await api<View>(`/conversations/${data.conversations[0].id}`); if (active) setView(restored); } }
    catch (cause) { if (active) setError(cause instanceof Error ? cause.message : '会话加载失败'); }
  })(); return () => { active = false; }; }, []);
  async function submit() {
    let c = view?.conversation;
    if (!c) { const created = await api<{ conversation: Conversation }>('/conversations', {}); c = created.conversation; install({ conversation: c, steps: [] }); }
    const data = await api<View>(`/conversations/${c.id}/turns`, { message, revision: c.revision }); install(data); setMessage('');
  }
  async function download(step: Step) {
    if (!step.export) return;
    await downloadDailyExport(step.export.id, () => load(view!.conversation.id), setNotice);
  }
  async function timeline(more = false) {
    const query = new URLSearchParams(); Object.entries(filters).forEach(([key, value]) => { if (value) query.set(key, value); });
    if (view && onlyCurrent) query.set('conversation', view.conversation.id); if (more && cursor) query.set('cursor', cursor);
    const data = await api<{ events: Event[]; nextCursor: string | null }>(`/events?${query}`); setEvents(previous => more ? [...previous, ...data.events] : data.events); setCursor(data.nextCursor);
  }
  return <div className="daily-work" aria-label="连续办事与时间线">
    <div className="daily-inline"><h3>连续办事</h3><button disabled={busy} onClick={() => void run(async () => { const data = await api<{ conversation: Conversation }>('/conversations', {}); install({ conversation: data.conversation, steps: [] }); setEvents([]); })}>新建日常会话</button><button disabled={busy || !view} onClick={() => void run(() => load(view!.conversation.id))}>回查会话</button></div>
    <p>支持考勤明细、任务未交、学生近期情况及考勤／台账 Excel。日期均为北京时间；查询自动执行，文件由本人点击生成。</p>
    {conversations.length > 0 && <label>日常会话<select aria-label="日常会话" value={view?.conversation.id ?? ''} disabled={busy} onChange={e => void run(() => load(e.target.value))}>{conversations.map(c => <option key={c.id} value={c.id}>{time(c.updatedAt)} · {c.id.slice(0, 8)}</option>)}</select></label>}
    {error && <p className="error" role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {view && <p className="muted">当前范围：{range(view.conversation.context)} · 版本{view.conversation.revision}</p>}
    <form className="teacher-ai-prompt daily-prompt" onSubmit={e => { e.preventDefault(); void run(submit); }}><label>继续描述班务<textarea aria-label="日常办事需求" value={message} onChange={e => setMessage(e.target.value)} placeholder="查最近3天考勤；接着说：只看下午、导出这个范围" rows={2}/></label><button className="primary" disabled={busy || !modelAvailable || !message.trim()}>继续办事</button></form>
    <div aria-live="polite">{view?.steps.map(step => <article className="teacher-ai-task daily-step" key={step.id} data-daily-step={step.id}><div className="daily-inline"><h4>{labels[step.tool] ?? '日常查询'}</h4><span role="status">{labels[step.status] ?? step.status}</span></div>
      <small>步骤 {step.id.slice(0, 8)} · 模型{step.modelCalls}次 / {step.tokens} token</small>{step.error && <p className="error">{step.error}</p>}
      {step.status === 'needs_input' && <InputCard step={step} busy={busy} resolve={params => void run(async () => install(await api<View>(`/conversations/${view.conversation.id}/steps/${step.id}/resolve`, { revision: view.conversation.revision, params })))} cancel={() => void run(async () => install(await api<View>(`/conversations/${view.conversation.id}/steps/${step.id}/cancel`, {})))}/>}
      {step.status === 'planning' && <button disabled={busy} onClick={() => void run(async () => install(await api<View>(`/conversations/${view.conversation.id}/steps/${step.id}/cancel`, {})))}>取消此步</button>}
      <Details step={step}/>
      {step.export && <DailyExportCard card={step.export} busy={busy} onDownload={() => void run(() => download(step))}/>}
    </article>)}</div>
    <details className="daily-timeline"><summary>办事时间线</summary><form onSubmit={e => { e.preventDefault(); void run(() => timeline()); }}><label className="daily-check"><input type="checkbox" checked={onlyCurrent} onChange={e => { setOnlyCurrent(e.target.checked); setEvents([]); setCursor(null); }}/>仅当前日常会话（取消可查本人全部任务）</label><div className="daily-inline"><label>起始日期<input type="date" value={filters.from} onChange={e => setFilters({ ...filters, from: e.target.value })}/></label><label>结束日期<input type="date" value={filters.to} onChange={e => setFilters({ ...filters, to: e.target.value })}/></label><label>任务 ID<input value={filters.task} onChange={e => setFilters({ ...filters, task: e.target.value })}/></label><label>工具<select value={filters.tool} onChange={e => setFilters({ ...filters, tool: e.target.value })}><option value="">全部工具</option>{Object.entries(toolLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label><label>状态<select value={filters.status} onChange={e => setFilters({ ...filters, status: e.target.value })}><option value="">全部状态</option>{['planning', 'needs_input', 'awaiting_confirmation', 'executing', 'succeeded', 'failed', 'cancelled'].map(key => <option key={key} value={key}>{labels[key] ?? ({ awaiting_confirmation: '待确认', executing: '执行中' }[key])}</option>)}</select></label><button disabled={busy}>查询时间线</button></div></form>
      {events.map(event => <details key={event.id} className="daily-event"><summary>{time(event.occurred_at)} · {event.event} · {text(event.tool)} · {text(event.status)}</summary><dl>{Object.entries({ actor: event.actor_id, session: event.session_id, target: event.target_ref, confirmedAt: event.confirmed_at, resumeFrom: event.resume_from, request: event.request_id, task: event.task_id, step: event.step_id, attempt: event.attempt_id, policy: event.policy_version, verdict: event.verdict, confirmation: event.confirmation_revision, receipt: event.receipt_id, businessAudit: event.business_audit_id, model: event.model_name, tokens: event.tokens, elapsedMs: event.elapsed_ms, error: event.error_code }).map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{text(value)}</dd></div>)}</dl><pre>{JSON.stringify({ params: event.params, changes: event.changes }, null, 2)}</pre></details>)}
      {cursor && <button disabled={busy} onClick={() => void run(() => timeline(true))}>加载更多事件</button>}
    </details>
  </div>;
}
