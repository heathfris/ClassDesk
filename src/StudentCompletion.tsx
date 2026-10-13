import { useEffect, useRef, useState } from "react";
import {
  COMPLETION_KINDS, MAX_COMPLETION_DAYS, buildCompletionTrend, buildStudentSummaries, completionBeijingDay, completionTaskEnded, completionTargetSubmitted, completionTrendDate, selectCompletionStudents,
  type CompletionAssignment, type CompletionData, type CompletionDateAxis, type CompletionDay, type CompletionKind,
} from "./completionStatistics";
import "./StudentCompletion.css";

type ChartStyle = "折线图" | "柱状图" | "面积图";
type Metric = "people" | "submitted" | "rate";
const metricLabels: Record<Metric, string> = { people: "提交人数", submitted: "提交份数", rate: "完成率" };
const percent = (value: number | null) => value === null ? "—" : `${Math.round(value * 100)}%`;
const shiftedDay = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const timeLabel = (value: string) => new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
}).format(new Date(value));

function TrendChart({ days, metric, style, selectedDate, onSelect }: {
  days: CompletionDay[]; metric: Metric; style: ChartStyle; selectedDate: string; onSelect: (date: string) => void;
}) {
  const chartRef = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(800);
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(660, Math.round(entry.contentRect.width))));
    observer.observe(chart);
    return () => observer.disconnect();
  }, []);
  const values = days.map((day) => metric === "people" ? day.people.length : metric === "rate" ? (day.rate === null ? null : day.rate * 100) : day.submitted);
  const max = metric === "rate" ? 100 : Math.max(4, Math.ceil(values.reduce<number>((largest, value) => Math.max(largest, value ?? 0), 0) / 4) * 4);
  const x = (i: number) => 42 + (days.length === 1 ? (width - 64) / 2 : i * (width - 64) / Math.max(1, days.length - 1));
  const y = (value: number) => 218 - value / max * 180;
  const segments: string[] = [];
  let segment = "";
  values.forEach((value, i) => {
    if (value === null) { if (segment) segments.push(segment); segment = ""; }
    else segment += `${segment ? " L" : "M"}${x(i)},${y(value)}`;
  });
  if (segment) segments.push(segment);
  return <svg ref={chartRef} className="completion-chart" viewBox={`0 0 ${width} 264`} role="group" aria-label={`每日提交趋势：${style}`}>
    {[0, 1, 2, 3, 4].map((tick) => <g key={tick}>
      <line x1="42" x2={width - 22} y1={y(tick * max / 4)} y2={y(tick * max / 4)} className="completion-gridline" />
      <text x="28" y={y(tick * max / 4) + 4} textAnchor="end" className="completion-axis-label">{tick * max / 4}</text>
    </g>)}
    {style !== "柱状图" && segments.map((path, i) => <g key={i}>
      {style === "面积图" && <path d={`${path} L${path.split(" L").at(-1)!.split(",")[0].replace(/^M/, "")},218 L${path.slice(1).split(",")[0]},218 Z`} className="completion-chart-area" />}
      <path d={path} className="completion-chart-line" />
    </g>)}
    {days.map((day, i) => {
      const value = values[i];
      const step = days.length === 1 ? width - 64 : (width - 64) / (days.length - 1);
      const label = `${day.date}：${metricLabels[metric]} ${value === null ? "无应交任务" : metric === "rate" ? percent(day.rate) : value}`;
      return <g key={day.date}>
        {style === "柱状图" && value !== null && <rect x={x(i) - Math.min(9, step * .3)} y={y(value)} width={Math.min(18, step * .6)} height={218 - y(value)} className="completion-chart-bar" />}
        <g role="button" tabIndex={0} aria-label={label} aria-pressed={selectedDate === day.date}
          onClick={() => onSelect(day.date)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(day.date); } }}>
          <title>{label}{day.people.length ? `；${day.people.map((p) => p.name).join("、")}` : ""}</title>
          <line x1={x(i)} x2={x(i)} y1="28" y2="218" className="completion-chart-guide" />
          <rect x={Math.max(32, x(i) - step / 2)} y="24" width={Math.min(width - 14, x(i) + step / 2) - Math.max(32, x(i) - step / 2)} height="208" fill="transparent" />
          <circle cx={x(i)} cy={y(value ?? 0)} r="3.5" className={value === null ? "completion-chart-empty" : "completion-chart-point"} />
        </g>
        {(i === 0 || i === days.length - 1 || i % Math.max(1, Math.ceil(days.length / 6)) === 0) &&
          <text x={x(i)} y="246" textAnchor="middle" className="completion-axis-label">{day.date.slice(5).replace("-", "/")}</text>}
      </g>;
    })}
  </svg>;
}

export default function StudentCompletion() {
  const [data, setData] = useState<CompletionData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState("");
  const [history, setHistory] = useState(false);
  const [assignedStart, setAssignedStart] = useState("");
  const [assignedEnd, setAssignedEnd] = useState("");
  const [sort, setSort] = useState("order");
  const [studentDetail, setStudentDetail] = useState<{ id: string; kind: CompletionKind | "共计" } | null>(null);
  const [taskDetail, setTaskDetail] = useState("");
  const [axis, setAxis] = useState<CompletionDateAxis>("submitted");
  const [metric, setMetric] = useState<Metric>("people");
  const [kind, setKind] = useState<CompletionKind | "共计">("共计");
  const [style, setStyle] = useState<ChartStyle>("折线图");
  const [range, setRange] = useState("30");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [selectedDate, setSelectedDate] = useState("");
  const studentDetailRef = useRef<HTMLElement>(null);
  const taskDetailRef = useRef<HTMLElement>(null);
  const initializedHistory = useRef(false);

  useEffect(() => { studentDetailRef.current?.scrollIntoView?.({ block: "start" }); }, [studentDetail]);
  useEffect(() => { taskDetailRef.current?.scrollIntoView?.({ block: "start" }); }, [taskDetail]);

  useEffect(() => {
    let active = true;
    setLoading(true); setError("");
    fetch("/api/student-completion", { credentials: "same-origin" }).then(async (response) => {
      const body = await response.json() as CompletionData & { error?: string };
      if (!response.ok) throw new Error(body.error ?? "读取学生完成详情失败");
      if (active) {
        setData(body);
        if (!initializedHistory.current && body.assignments.some((a) => a.source === "ledger")) {
          setAxis("recorded"); setRange("all"); setHistory(true); initializedHistory.current = true;
        }
      }
    }).catch((reason) => { if (active) setError(reason instanceof Error ? reason.message : "读取失败，请重试"); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [reload]);

  if (!data) return loading ? <p className="module-loading">正在读取学生完成详情…</p>
    : <section className="module-placeholder"><p className="error" role="alert">{error}</p><button type="button" className="secondary" onClick={() => setReload((n) => n + 1)}>重试</button></section>;

  const students = selectCompletionStudents(data, history).filter((s) => (!group || s.groupNumber === Number(group)) && s.name.includes(search.trim()));
  const ids = new Set(students.map((s) => s.studentId));
  const assignments = data.assignments
    .filter((a) => (!assignedStart || a.assignedOn >= assignedStart) && (!assignedEnd || a.assignedOn <= assignedEnd))
    .sort((a, b) => (b.publishedAt ?? b.assignedOn).localeCompare(a.publishedAt ?? a.assignedOn) || b.assignedOn.localeCompare(a.assignedOn) || b.id.localeCompare(a.id));
  const rows = buildStudentSummaries(assignments, students, data.generatedAt);
  if (sort !== "order") rows.sort((a, b) => sort === "rateAsc" ? (a.rate ?? 2) - (b.rate ?? 2) : (b.rate ?? -1) - (a.rate ?? -1));
  const totals = rows.reduce((sum, row) => ({ submitted: sum.submitted + row.total.submitted, expected: sum.expected + row.total.expected,
    overdue: sum.overdue + row.overdue, pending: sum.pending + row.pending }), { submitted: 0, expected: 0, overdue: 0, pending: 0 });
  const student = students.find((s) => s.studentId === studentDetail?.id);
  const taskList = assignments.filter((a) => a.targets.some((t) => ids.has(t.studentId)));
  const task = taskList.find((a) => a.id === taskDetail);
  const trendTasks = assignments.filter((a) => kind === "共计" || a.kind === kind);
  const today = completionBeijingDay(data.generatedAt);
  const hasHistory = data.assignments.some((a) => a.source === "ledger");
  const availableDates = trendTasks.flatMap((a) => a.targets.filter((t) => ids.has(t.studentId))
    .map((t) => completionTrendDate(a, t, axis)).filter((date): date is string => date !== null));
  const earliest = availableDates.reduce((first, date) => date < first ? date : first, today);
  const start = range === "custom" ? customStart : range === "all" ? earliest : shiftedDay(today, -(Number(range) - 1));
  const end = range === "custom" ? customEnd : today;
  const days = buildCompletionTrend(trendTasks, students, axis, start, end);
  const selected = days.find((d) => d.date === selectedDate) ?? [...days].reverse().find((d) => d.submitted > 0) ?? days.at(-1);
  const rangeTooLarge = (Date.parse(end) - Date.parse(start)) / 86400000 + 1 > MAX_COMPLETION_DAYS;
  const taskState = (a: CompletionAssignment) => a.source === "ledger" ? "台账结果" : completionTaskEnded(a, data.generatedAt) ? "最终结果" : "当前结果";

  return <div className="student-completion">
    <section className="completion-intro">
      <div><p className="section-index">STUDENT COMPLETION</p><h2>从任务到每个人的完成情况</h2><p className="muted">{hasHistory ? "按任务结果统计，并用台账历史补齐缺失记录。" : "按已发布任务统计，任务结束后保留结果。"}重交只算一份。</p></div>
      <button type="button" className="secondary" disabled={loading} onClick={() => setReload((n) => n + 1)}>{loading ? "刷新中…" : "刷新数据"}</button>
    </section>
    {data.sourceCapturedAt && <p className="completion-hint">正式数据快照 · 复制于 {timeLabel(data.sourceCapturedAt)}（北京时间），不会自动同步。</p>}
    {data.historyCapturedAt && <p className="completion-hint">台账历史补充于 {timeLabel(data.historyCapturedAt)}（北京时间）。</p>}
    {hasHistory && <p className="completion-hint">台账历史只保存日期及勾选结果，没有实际发布时间、截止时间和提交时间；同日同类型已有任务时不重复计入。</p>}
    {error && <p className="error" role="alert">{error}（当前显示上次读取结果）</p>}
    <div className="completion-summary">
      <div><span>已交 / 应交</span><strong>{totals.submitted}<small> / {totals.expected}</small></strong><p>{students.length} 位学生 · {taskList.length} 个任务</p></div>
      <div><span>整体完成率</span><strong>{percent(totals.expected ? totals.submitted / totals.expected : null)}</strong><p>按应交份数计算</p></div>
      <div><span>已结束未交</span><strong>{totals.overdue}<small> 份</small></strong><p>已截止或回收任务的缺交</p></div>
      <div><span>未截止待交</span><strong>{totals.pending}<small> 份</small></strong><p>仍可提交的任务</p></div>
    </div>

    <section className="completion-panel">
      <div className="completion-section-heading"><h2>学生完成统计</h2><span>{rows.length} 人</span></div>
      <div className="completion-filters">
        <label>搜索姓名<input aria-label="搜索姓名" value={search} placeholder="输入姓名" onChange={(e) => setSearch(e.target.value)} /></label>
        <label>组别<select aria-label="组别筛选" value={group} onChange={(e) => setGroup(e.target.value)}><option value="">全部组别</option>{[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}组</option>)}</select></label>
        <label>布置开始日期<input aria-label="布置开始日期" type="date" value={assignedStart} max={assignedEnd || undefined} onChange={(e) => setAssignedStart(e.target.value)} /></label>
        <label>布置结束日期<input aria-label="布置结束日期" type="date" value={assignedEnd} min={assignedStart || undefined} onChange={(e) => setAssignedEnd(e.target.value)} /></label>
        <label>排序<select aria-label="统计排序" value={sort} onChange={(e) => setSort(e.target.value)}><option value="order">名单顺序</option><option value="rateAsc">完成率从低到高</option><option value="rateDesc">完成率从高到低</option></select></label>
      </div>
      <label className="completion-checkbox"><input type="checkbox" checked={history} onChange={(e) => setHistory(e.target.checked)} />包含历史曾应交学生</label>
      <p className="completion-hint">默认展示当前应交学生；分母按任务发布时的应交名单{hasHistory ? "或历史台账名单计算，台账空值不计入应交" : "计算"}。点击数字查看具体任务。</p>
      <div className="completion-table-scroll"><table aria-label="学生完成统计">
        <thead><tr><th>姓名</th><th>组别</th>{COMPLETION_KINDS.map((k) => <th key={k}>{k}</th>)}<th>共计</th><th>完成率</th><th>已结束未交</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.studentId}>
          <th scope="row"><button type="button" className="text-button" onClick={() => setStudentDetail({ id: row.studentId, kind: "共计" })}>{row.name}</button></th><td>{row.groupNumber}组</td>
          {[...COMPLETION_KINDS, "共计" as const].map((k) => { const count = k === "共计" ? row.total : row[k]; return <td key={k}><button type="button" className="completion-count" aria-label={`查看${row.name}${k}详情`} onClick={() => setStudentDetail({ id: row.studentId, kind: k })}>{count.submitted}/{count.expected}</button></td>; })}
          <td><div className="completion-rate">{percent(row.rate)}{row.rate !== null && <span><i style={{ width: `${row.rate * 100}%` }} /></span>}</div></td><td className={row.overdue ? "completion-missing" : ""}>{row.overdue}</td>
        </tr>)}</tbody>
      </table></div>
      {!rows.length && <p className="completion-empty">没有符合筛选条件的学生</p>}
      {student && studentDetail && <section ref={studentDetailRef} className="completion-detail" role="region" aria-label={`${student.name}任务明细`}>
        <div className="completion-section-heading"><h3>{student.name} · {studentDetail.kind}明细</h3><button type="button" className="text-button" onClick={() => setStudentDetail(null)}>关闭明细</button></div>
        <div className="completion-table-scroll"><table><thead><tr><th>任务</th><th>类型</th><th>发布时组别</th><th>布置日期</th><th>截止时间</th><th>状态</th><th>最后成功提交</th></tr></thead><tbody>
          {assignments.filter((a) => (studentDetail.kind === "共计" || a.kind === studentDetail.kind) && a.targets.some((t) => t.studentId === student.studentId)).map((a) => {
            const target = a.targets.find((t) => t.studentId === student.studentId)!;
            return <tr key={a.id}><td><button type="button" className="text-button" onClick={() => setTaskDetail(a.id)}>{a.title}</button>{a.source === "ledger" ? <small className="completion-retained">台账历史</small> : a.deletedAt && <small className="completion-retained">历史记录</small>}</td><td>{a.kind}</td><td>{target.groupNumber}组{a.source === "ledger" && "（台账资料）"}</td><td>{a.assignedOn}</td><td>{a.dueAt ? timeLabel(a.dueAt) : "—"}</td><td>{a.source === "ledger" ? completionTargetSubmitted(target) ? "台账已交" : "台账未交" : target.submittedAt ? "已交" : taskState(a) === "最终结果" ? a.dueAt && Date.parse(a.dueAt) <= Date.parse(data.generatedAt) ? "已截止未交" : "已结束未交" : "未截止待交"}</td><td>{target.submittedAt ? timeLabel(target.submittedAt) : a.source === "ledger" ? "未记录" : "—"}</td></tr>;
          })}
        </tbody></table></div>
        {!assignments.some((a) => (studentDetail.kind === "共计" || a.kind === studentDetail.kind) && a.targets.some((t) => t.studentId === student.studentId)) && <p className="completion-empty">无应交任务</p>}
      </section>}
    </section>

    <section className="completion-panel completion-trend">
      <div className="completion-section-heading"><h2>每日提交趋势</h2><div className="completion-chart-switch">{(["折线图", "柱状图", "面积图"] as ChartStyle[]).map((s) => <button type="button" key={s} aria-pressed={style === s} onClick={() => setStyle(s)}>{s}</button>)}</div></div>
      <div className="completion-filters">
        <label>日期依据<select aria-label="日期依据" value={axis} onChange={(e) => { setAxis(e.target.value as CompletionDateAxis); if (e.target.value === "submitted" && metric === "rate") setMetric("people"); setSelectedDate(""); }}><option value="submitted">最后提交日期</option><option value="published">任务发布日期</option>{hasHistory && <option value="recorded">布置 / 台账日期</option>}</select></label>
        <label>图表指标<select aria-label="图表指标" value={metric} onChange={(e) => setMetric(e.target.value as Metric)}><option value="people">提交人数</option><option value="submitted">提交份数</option>{axis !== "submitted" && <option value="rate">完成率</option>}</select></label>
        <label>趋势类型<select aria-label="趋势类型" value={kind} onChange={(e) => setKind(e.target.value as CompletionKind | "共计")}><option>共计</option>{COMPLETION_KINDS.map((k) => <option key={k}>{k}</option>)}</select></label>
        <label>日期范围<select aria-label="趋势日期范围" value={range} onChange={(e) => { setRange(e.target.value); setCustomStart(start); setCustomEnd(end); setSelectedDate(""); }}><option value="7">最近 7 天</option><option value="30">最近 30 天</option><option value="all">全部记录</option><option value="custom">自选日期</option></select></label>
        {range === "custom" && <><label>趋势开始日期<input type="date" aria-label="趋势开始日期" value={customStart} max={customEnd || today} onChange={(e) => setCustomStart(e.target.value)} /></label><label>趋势结束日期<input type="date" aria-label="趋势结束日期" value={customEnd} min={customStart} max={today} onChange={(e) => setCustomEnd(e.target.value)} /></label></>}
      </div>
      <p className="completion-hint">{axis === "recorded" ? "按布置／台账日期查看完成结果，历史勾选不代表当天实际提交。同一学生完成多份，人数去重、份数分别计算。" : axis === "submitted" ? "按最后一次成功提交时间统计；重交会改变日期分布。同一学生同日交多份，人数只算一次。" : "按任务实际发布日期查看当前／最终完成情况；同一学生完成多份，人数去重、份数分别计算。"}{hasHistory && axis !== "recorded" && " 台账历史没有真实时间，不计入此日期依据。"} 人员及布置日期沿用上方筛选。</p>
      {days.length ? <><div className="completion-chart-meta"><span>{metricLabels[metric]}{metric === "rate" ? "（%）" : metric === "people" ? "（人）" : "（份）"}</span><span>{start} — {end} · 北京时间</span></div><div className="completion-chart-scroll"><TrendChart days={days} metric={metric} style={style} selectedDate={selected?.date ?? ""} onSelect={setSelectedDate} /></div>
        {selected && <section className="completion-day-detail" role="region" aria-label="日期提交明细">
          <div className="completion-section-heading"><h3>{selected.date}</h3><span>{selected.people.length} 人 · {selected.submitted} 份{axis !== "submitted" ? ` / 应交 ${selected.expected} 份` : ""}</span></div>
          {selected.entries.length ? <><div className="completion-name-list">{selected.people.map((p) => <button type="button" className="completion-name" key={p.studentId} onClick={() => setStudentDetail({ id: p.studentId, kind: "共计" })}>{p.name}</button>)}</div><p className="completion-hint">{selected.entries.map((entry) => `${entry.name}：${entry.title}`).join("；")}</p></> : <p className="completion-empty">该日期暂无提交记录</p>}
        </section>}
      </> : <p className="completion-empty">{rangeTooLarge ? "图表一次最多查看 366 天，请缩小日期范围" : "请选择有效的开始和结束日期"}</p>}
    </section>

    <section className="completion-panel">
      <div className="completion-section-heading"><h2>任务提交结果</h2><span>{taskList.length} 个任务</span></div>
      <div className="completion-table-scroll"><table aria-label="任务提交结果"><thead><tr><th>任务</th><th>类型</th><th>{hasHistory ? "发布 / 台账日期" : "发布日期"}</th><th>已交 / 应交</th><th>完成率</th><th>结果</th><th>名单</th></tr></thead><tbody>{taskList.map((a) => {
        const targets = a.targets.filter((t) => ids.has(t.studentId));
        const submitted = targets.filter(completionTargetSubmitted).length;
        return <tr key={a.id}><th scope="row">{a.title}{a.source === "ledger" ? <small className="completion-retained">台账历史</small> : a.deletedAt && <small className="completion-retained">历史记录</small>}</th><td>{a.kind}</td><td>{a.publishedAt ? completionBeijingDay(a.publishedAt) : a.assignedOn}</td><td>{submitted}/{targets.length}</td><td>{percent(targets.length ? submitted / targets.length : null)}</td><td>{taskState(a)}</td><td><button type="button" className="text-button" aria-label={`查看${a.title}提交名单`} onClick={() => setTaskDetail(a.id)}>查看名单</button></td></tr>;
      })}</tbody></table></div>
      {!taskList.length && <p className="completion-empty">{data.assignments.length ? "没有符合筛选条件的任务" : "暂无已发布任务记录"}</p>}
      {task && <section ref={taskDetailRef} className="completion-detail" role="region" aria-label={`${task.title}提交名单`}>
        <div className="completion-section-heading"><h3>{task.title} · {taskState(task)}</h3><button type="button" className="text-button" onClick={() => setTaskDetail("")}>关闭名单</button></div>
        <div className="completion-roster">{[true, false].map((submitted) => { const targets = task.targets.filter((t) => ids.has(t.studentId) && completionTargetSubmitted(t) === submitted); return <div key={String(submitted)}><h4>{submitted ? "已交" : "未交"}（{targets.length} 人）</h4><div className="completion-name-list">{targets.map((target) => <span key={target.studentId} className="completion-name">{target.name}</span>)}</div>{!targets.length && <p className="completion-empty">无</p>}</div>; })}</div>
        <p className="completion-hint">{task.source === "ledger" ? "名单根据历史台账勾选统计，空白为未交，null 不计入应交；组别沿用台账人员资料。" : "名单按任务发布时的应交范围统计。"}沿用上方人员筛选。</p>
      </section>}
    </section>
    <p className="completion-updated">读取时间：{timeLabel(data.generatedAt)}（北京时间）</p>
  </div>;
}
