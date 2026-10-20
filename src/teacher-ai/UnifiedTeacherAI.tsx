import { useEffect, useRef, useState } from 'react';
import { ConfirmationCard, ShanghaiDateTimeInput, ParameterFields, type Options } from './TeacherAI';
import Result from './Result';
import { DailyExportCard, downloadDailyExport, type ExportCard } from './DailyExport';
import './unified-teacher-ai.css';
import type { PageCandidate } from './CopilotHost';

type Params = { from?: string; to?: string; period?: string | null; objectCode?: string; dueAt?: string };
type Plan = {
  id: string; revision: number; status: string; kind: string; params: Params; needs: string[];
  choices: { code: string; label: string; date?: string }[];
  steps: { id: string; label: string; tool: string; status: string; result?: unknown; params?: Params }[];
  confirmation?: { token: string; digest: string; expiresAt: string; summary: string; impact: string };
  messages?: { generation: number; text: string }[]; receipt?: { committed: boolean };
  export?: ExportCard; summary?: Record<string, unknown>;
  missing?: { title: string; expected: number; submitted: number; rows: { code: string; name: string; groupNumber: number }[]; detailUnavailable?: boolean };
  error?: string; modelCalls: number; tokens: number; activeMs: number;
  context?: PageCandidate & { id: string; label: string; expiresAt: string };
  outcome?: 'declined'; declineReason?: string; draftFrom?: string;
  draft?: {id: string; title: string; status: string};
  draftUnavailable?: boolean;
  publication?: {title: string; status: string; targetCount: number};
  assignmentForm?: {values: Record<string,unknown>; options: Options; notice: string};
};
const statusLabels: Record<string, string> = { planning: '规划中', pending: '待处理', running: '执行中', needs_input: '待补充', awaiting_confirmation: '待确认', executing: '执行中', succeeded: '已完成', failed: '失败', cancelled: '已取消', uncertain: '待回查', skipped: '已跳过' };
const titles: Record<string, string> = { summary_export: '情况汇总与考勤表', missing_reschedule: '未交查询与作业改期', reschedule: '作业改期', missing: '未交名单查询', attendance_export: '考勤表导出', summary: '班务情况汇总', assignment_create: '创建任务草稿', assignment_publish: '发布任务' };
const titleOf = (plan: Plan) => plan.outcome === 'declined' ? '暂时无法办理' : titles[plan.kind] ?? '班务计划';
const historyTitle = (plan: Plan) => plan.publication?.title ?? (typeof plan.assignmentForm?.values.title === 'string' && plan.assignmentForm.values.title || plan.messages?.[0]?.text || titleOf(plan));
const evidenceLabels: Record<string, string> = { assignments: '任务提交记录', attendance: '考勤记录', historicalLedger: '历史台账' };
const terminal = (plan: Plan) => ['succeeded', 'cancelled'].includes(plan.status);
const keyOf = (plan: Plan) => `${plan.id}:${plan.revision}`;
async function api<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api/teacher-ai${path}`, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json(); if (!response.ok) throw new Error(data.error ?? '请求失败，请回查进度'); return data;
}

function MissingFields({ plan, busy, onEdit, onSubmit }: { plan: Plan; busy: boolean; onEdit: () => void; onSubmit: (params: Params) => void }) {
  const [params, setParams] = useState<Params>({});
  const change = (key: keyof Params, value: string | null) => { setParams(previous => ({ ...previous, [key]: value === '' ? undefined : value })); onEdit(); };
  const needs = plan.needs;
  const ready = needs.every(key => key === 'period' ? params.period !== undefined : !!params[key as keyof Params]);
  return <form className="daily-input" onSubmit={event => { event.preventDefault(); if (ready) onSubmit(params); }}>
    <h4>补充必要信息</h4>
    <p className="muted">所有日期与时间按北京时间（Asia/Shanghai）。也可以在下方直接补充描述。</p>
    <div className="teacher-ai-fields">
      {needs.includes('objectCode') && <label>选择任务<select required disabled={busy} value={params.objectCode ?? ''} onChange={event => change('objectCode', event.target.value)}><option value="">请选择明确任务</option>{plan.choices.map(choice => <option key={choice.code} value={choice.code}>{choice.label}{choice.date ? ` · ${choice.date}` : ''}</option>)}</select></label>}
      {needs.includes('from') && <label>开始日期<input type="date" required disabled={busy} value={params.from ?? ''} onChange={event => change('from', event.target.value)}/></label>}
      {needs.includes('to') && <label>结束日期<input type="date" required disabled={busy} value={params.to ?? ''} onChange={event => change('to', event.target.value)}/></label>}
      {needs.includes('dueAt') && <label>新截止时间<ShanghaiDateTimeInput disabled={busy} value={params.dueAt} onChange={value => change('dueAt', value)}/></label>}
      {needs.includes('period') && <label>查询时段<select required disabled={busy} value={params.period === null ? 'all' : params.period ?? ''} onChange={event => change('period', event.target.value === 'all' ? null : event.target.value)}><option value="">请选择明确时段</option><option value="morning">只看上午</option><option value="afternoon">只看下午</option><option value="all">上午和下午</option></select></label>}
    </div>
    <button className="primary" disabled={busy || !ready}>补齐并继续</button>
  </form>;
}

function AssignmentForm({plan,busy,onEdit,onSubmit}: {plan:Plan;busy:boolean;onEdit:()=>void;onSubmit:(form:Record<string,unknown>)=>void}) {
  const [values,setValues]=useState<Record<string,unknown>>(plan.assignmentForm?.values ?? {});
  return <form className="daily-input" onSubmit={event=>{event.preventDefault();onSubmit(values);}}><h4>任务草稿</h4><p className="muted">{plan.assignmentForm!.notice}</p>
    <ParameterFields action="assignment.create" params={values} options={plan.assignmentForm!.options} busy={busy} change={(key,value)=>{setValues(previous=>({...previous,[key]:value}));onEdit();}}/>
    <button className="primary" disabled={busy}>核对草稿并生成确认卡</button>
  </form>;
}

export default function UnifiedTeacherAI({ embedded = false, candidate = null }: { embedded?: boolean; candidate?: PageCandidate | null }) {
  const [capability, setCapability] = useState<{ enabled: boolean; modelAvailable: boolean } | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]), [plan, setPlan] = useState<Plan | null>(null);
  const [message, setMessage] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [lookedUp, setLookedUp] = useState(false), [dirty, setDirty] = useState(false);
  const [historyOpen,setHistoryOpen]=useState(false);
  const desktopHistory = !embedded && typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 1000px)').matches;
  const [now, setNow] = useState(Date.now());
  const [context, setContext] = useState<Plan['context']>();
  const invalidated = useRef(new Set<string>());
  const install = (next: Plan) => { setPlan(next); setContext(next.context); setPlans(previous => [next, ...previous.filter(item => item.id !== next.id)]); setDirty(invalidated.current.has(keyOf(next))); setLookedUp(false); };
  const invalidate = () => { if (plan && !terminal(plan)) { invalidated.current.add(keyOf(plan)); setDirty(true); } };
  async function lookup(id: string) { const data = await api<{ plan: Plan }>(`/workflows/${encodeURIComponent(id)}`); install(data.plan); setLookedUp(true); }
  async function run(work: () => Promise<void>, mutation = false) {
    setBusy(true); setError(''); setNotice('');
    try { await work(); }
    catch (cause) {
      setError(cause instanceof Error ? cause.message : '请求失败，请回查进度');
      if (mutation && plan) {
        invalidated.current.add(keyOf(plan)); setDirty(true);
        try { await lookup(plan.id); } catch { setLookedUp(false); setError('执行状态未知，请先回查进度；不要重新发起相同操作。'); }
      } else if (mutation) {
        try { const data = await api<{ plans: Plan[] }>('/workflows'); setPlans(data.plans); if (data.plans[0]) install(data.plans[0]); }
        catch { setError('计划状态未知，请刷新页面回查后继续。'); }
      }
    } finally { setBusy(false); }
  }
  useEffect(() => { let active = true; void (async () => {
    try {
      const cap = await api<{ enabled: boolean; modelAvailable: boolean }>('/capability'); if (!active) return; setCapability(cap); if (!cap.enabled) return;
      const data = await api<{ plans: Plan[] }>('/workflows'); if (!active) return; setPlans(data.plans); if (data.plans[0]) { setPlan(data.plans[0]); setContext(data.plans[0].context); }
    } catch (cause) { if (active) setError(cause instanceof Error ? cause.message : '加载失败'); }
  })(); return () => { active = false; }; }, []);
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  const continuing = !!plan && plan.status !== 'cancelled' && (!terminal(plan) || (!plan.receipt?.committed && ['summary', 'summary_export', 'missing', 'attendance_export'].includes(plan.kind)));
  const statusLabel = (item: Plan) => item.outcome === 'declined' ? '无法办理' : busy && item.id === plan?.id && !terminal(item) ? statusLabels.running : statusLabels[item.status] ?? item.status;
  const confirmation = plan?.status === 'awaiting_confirmation' && !dirty && plan.confirmation && Date.parse(plan.confirmation.expiresAt) > now ? plan.confirmation : null;
  async function submit() {
    const text = message.trim(); if (!text) return;
    const draftFrom = plan?.kind === 'assignment_create' && plan.receipt?.committed && plan.draft?.status === 'draft' && /发布/.test(text) && !/(?:不|别|取消)发布/.test(text) ? plan.id : undefined;
    const data = continuing ? await api<{ plan: Plan }>(`/workflows/${encodeURIComponent(plan!.id)}/continue`, { revision: plan!.revision, message: text }) : await api<{ plan: Plan }>('/workflows', { message: text, ...(draftFrom ? {draftFrom} : context ? { contextRef: context.id } : {}) });
    install(data.plan); setMessage('');
  }
  async function mutate(action: string, body: Record<string, unknown> = {}) { if (!plan) return; const data = await api<{ plan: Plan }>(`/workflows/${encodeURIComponent(plan.id)}/${action}`, { revision: plan.revision, ...body }); install(data.plan); }
  async function referencePage() {
    if (!candidate) return;
    const { displayLabel: _displayLabel, ...pageInput } = candidate;
    const data = await api<{ context: NonNullable<Plan['context']> }>('/copilot/context', pageInput);
    if (continuing) {
      invalidate(); await mutate('continue', { contextRef: data.context.id, params: {} });
    } else { setPlan(null); setContext(data.context); setMessage(''); }
  }
  return <section className={`teacher-ai unified-teacher-ai${embedded ? ' chat-embedded' : ''}`} aria-label="教师 AI 助理">
    <aside className="chat-sidebar"><button className="chat-new" disabled={busy} onClick={() => { setPlan(null); setContext(undefined); setMessage(''); setError(''); setNotice(''); setHistoryOpen(false); }}>新对话</button>
      <details className="chat-history" open={desktopHistory || historyOpen} onToggle={event=>setHistoryOpen(event.currentTarget.open)}><summary>历史对话</summary>
        <nav aria-label="会话历史">{plans.filter(item=>!plans.some(child=>child.draftFrom===item.id)).map(item=><button className="chat-history-item" aria-current={item.id===plan?.id?'page':undefined} disabled={busy} key={item.id} aria-label={`打开会话：${historyTitle(item)}`} onClick={()=>{setMessage('');setHistoryOpen(false);void run(()=>lookup(item.id));}}>{historyTitle(item)} · {statusLabel(item)}</button>)}{!plans.length&&<p className="muted">还没有历史对话</p>}</nav>
        <label className="chat-history-select">恢复办事计划<select disabled={busy} value={plan?.id ?? ''} onChange={event => { setMessage(''); void run(() => lookup(event.target.value)); }}><option value="" disabled>选择一段历史对话</option>{plans.map((item, index) => <option key={item.id} value={item.id}>{titleOf(item)} · {statusLabel(item)} · {index + 1}</option>)}</select></label>
      </details></aside>
    <div className="chat-main"><div className="teacher-ai-heading"><div><h2>教师办事助理</h2><p>日期与时间按北京时间（Asia/Shanghai）。查询直接办理，修改须本人确认。</p></div></div>
    {error && <p className="error" role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    {!capability ? <p>正在检查可用性…</p> : !capability.enabled ? <p>当前账号未启用教师 AI 助理。</p> : <>
      {!capability.modelAvailable && <p className="teacher-ai-notice">模型待实连：尚未配置可用服务，普通班务功能不受影响。</p>}
      {(candidate || context) && <div className="copilot-context" aria-label="办理对象与范围"><p><strong>正在办理：</strong>{context?.label ?? '尚未引用页面'}</p>{context && !embedded && <p>明确指定的任务优先，修改前请核对确认卡。</p>}{candidate && <><p>当前页面：{candidate.displayLabel ?? (candidate.page === 'assignment' ? '作业' : '考勤')}{candidate.filters && ` · ${candidate.filters.from} 至 ${candidate.filters.to}`}</p><button disabled={busy} onClick={() => void run(referencePage, true)}>引用当前页面</button></>}</div>}
      <div className="chat-thread" role="log" aria-label="对话记录">
      {!plan && <p className="chat-welcome">今天想处理什么班务？可以直接查询、汇总，或准备考勤表。</p>}
      {plan?.messages?.map(turn => <div className="chat-user" key={turn.generation}>{turn.text}</div>)}
      {plan && <article className="teacher-ai-task" aria-live="polite">
        <div className="teacher-ai-heading"><h3>{titleOf(plan)}</h3><span role="status">{statusLabel(plan)}</span></div>
        {plan.outcome !== 'declined' && (plan.params.from || plan.params.to) && <p>当前日期范围：{plan.params.from ?? '待补充'} 至 {plan.params.to ?? '待补充'}{plan.params.period === 'morning' ? ' · 上午' : plan.params.period === 'afternoon' ? ' · 下午' : ' · 全部时段'}</p>}
        {plan.outcome !== 'declined' && plan.params.dueAt && <p>新截止时间：{new Date(plan.params.dueAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}（北京时间）</p>}
        <div className="teacher-ai-actions"><button disabled={busy} onClick={() => void run(() => lookup(plan.id))}>回查进度</button>
          {!terminal(plan) && <button disabled={busy} onClick={() => void run(() => mutate('cancel'), true)}>取消计划</button>}
          {['failed', 'uncertain'].includes(plan.status) && <button disabled={busy || !lookedUp || !!message.trim()} onClick={() => void run(() => mutate('resume'), true)}>恢复未完成步骤</button>}
        </div>
        <details className="chat-progress"><summary>执行过程</summary><ol className="workflow-steps" aria-label="办事进度">{plan.steps.map(step => <li key={step.id}><span>{step.label}</span><span>{statusLabels[step.status] ?? step.status}</span></li>)}</ol></details>
        {plan.assignmentForm && !plan.receipt?.committed && plan.outcome !== 'declined' && plan.status !== 'cancelled' && <AssignmentForm key={keyOf(plan)} plan={plan} busy={busy} onEdit={invalidate} onSubmit={form=>void run(()=>mutate('continue',{form}),true)}/>}
        {plan.status === 'needs_input' && plan.needs.length > 0 && !plan.needs.includes('assignmentForm') && <MissingFields key={keyOf(plan)} plan={plan} busy={busy} onEdit={invalidate} onSubmit={params => void run(() => mutate('continue', { params }), true)}/>}
        {dirty && plan.status === 'awaiting_confirmation' && <p className="teacher-ai-notice">需求已更改，原确认已失效；请发送补充描述后重新核对。</p>}
        {confirmation && <ConfirmationCard confirmation={confirmation} busy={busy} onConfirm={() => void run(() => mutate('confirm', { token: confirmation.token, digest: confirmation.digest }), true)}/>}
        {plan.status === 'awaiting_confirmation' && !confirmation && !dirty && <p>确认卡已过期，请补充明确需求后重新核对。</p>}
        {plan.status === 'uncertain' && <p className="teacher-ai-notice">结果待核实，请先回查进度，再恢复未完成步骤。</p>}
        {plan.outcome === 'declined' ? <p>{plan.declineReason}</p> : plan.status === 'cancelled' && <p>计划已取消；已完成的操作和下载仍保留。</p>}
        {plan.draft && <div className="teacher-ai-result"><p>已创建草稿：{plan.draft.title}。{plan.draft.status === 'draft' ? '尚未发布。' : '已发布，可在任务管理回查。'}</p>{plan.draft.status==='draft'&&<button disabled={busy} onClick={()=>void run(async()=>{const data=await api<{plan:Plan}>('/workflows',{message:'发布这个草稿',draftFrom:plan.id});install(data.plan);},true)}>继续发布这个草稿</button>}</div>}
        {plan.receipt?.committed && plan.publication && <p>已发布任务：{plan.publication.title}，本任务应交 {plan.publication.targetCount} 人。可在任务管理查看。</p>}
        {plan.draftUnavailable && <p>草稿创建回执已保留；当前任务不可用，请在任务管理回查，不要重复创建。</p>}
        {plan.error && <p className="error" role="alert">{plan.error}</p>}
        {plan.summary && <div className="teacher-ai-result"><h4>情况汇总</h4><Result value={plan.summary} actionLabel="班务汇总"/>
          {Array.isArray(plan.summary.evidence) && plan.summary.evidence.length > 0 && <ul aria-label="统计依据">{plan.summary.evidence.map((item, index) => <li key={index}>{evidenceLabels[String(item)] ?? String(item)}</li>)}</ul>}
          {Array.isArray(plan.summary.missingData) && plan.summary.missingData.length > 0 && <p className="muted">缺失记录：{plan.summary.missingData.map(String).join('；')}</p>}
        </div>}
        {plan.missing && <div className="teacher-ai-result"><h4>{plan.missing.title} · 未交名单</h4><p>快照应交{plan.missing.expected}人，真实提交{plan.missing.submitted}人。</p>
          {plan.missing.detailUnavailable ? <p className="teacher-ai-notice">原任务明细已不可用，保留先前统计，不能把空名单视作无人未交。</p> : plan.missing.rows.length ? <div className="teacher-ai-table"><table aria-label="未交名单"><thead><tr><th>学生</th><th>组别</th></tr></thead><tbody>{plan.missing.rows.map(row => <tr key={row.code}><td>{row.name}</td><td>第{row.groupNumber}组</td></tr>)}</tbody></table></div> : <p>本任务没有未交学生。</p>}
        </div>}
        {plan.export && <DailyExportCard card={plan.export} busy={busy} now={now} invalidated={dirty} onDownload={() => void run(() => downloadDailyExport(plan.export!.id, () => lookup(plan.id), setNotice), true)}/>}
        <details className="workflow-technical"><summary>技术详情</summary><p>模型调用 {plan.modelCalls}/8 · Token {plan.tokens} · 主动耗时 {(plan.activeMs / 1000).toFixed(1)} 秒</p><pre>{JSON.stringify({ id: plan.id, revision: plan.revision, steps: plan.steps, confirmation: plan.confirmation ? { expiresAt: plan.confirmation.expiresAt } : undefined, export: plan.export }, null, 2)}</pre></details>
      </article>}
      </div>
      <form className="teacher-ai-prompt chat-composer" onSubmit={event => { event.preventDefault(); void run(submit, true); }}>
        <label>办事需求<textarea rows={2} value={message} disabled={busy} onChange={event => { setMessage(event.target.value); invalidate(); }} placeholder="例如：总结本周考勤和作业完成情况，并导出本周考勤表"/></label>
        <button aria-label={continuing ? '继续办事' : '开始办事'} className="primary" disabled={busy || !capability.modelAvailable || !message.trim()}>发送</button>
      </form>
    </>}
    </div>
  </section>;
}
