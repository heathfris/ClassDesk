const values: Record<string, string> = { draft: "草稿", published: "已发布", trashed: "回收站", manual: "手动点名", code: "考勤码", geolocation: "定位", morning: "上午", afternoon: "下午", open: "进行中", completed: "已完成", present: "出勤", absent: "缺勤", leave: "请假", submitted: "已交", null: "空值", auto: "自动归档", import: "导入历史" };
type Column = [key: string, title: string];
function FactTable({ title, rows, columns }: { title: string; rows: unknown; columns: Column[] }) {
  const data = Array.isArray(rows) ? rows as Record<string, unknown>[] : [];
  return <div className="teacher-ai-facts"><h4>{title}</h4>{data.length ? <div className="teacher-ai-table"><table aria-label={title}>
    <thead><tr>{columns.map(([key, label]) => <th key={key}>{label}</th>)}</tr></thead>
    <tbody>{data.map((row, index) => <tr key={index}>{columns.map(([key]) => <td key={key}>{row[key] == null ? "未记录" : values[String(row[key])] ?? String(row[key])}</td>)}</tr>)}</tbody>
  </table></div> : <p className="muted">本区间无记录</p>}</div>;
}
export default function Result({ value, actionLabel }: { value: unknown; actionLabel: string }) {
  const result = value && typeof value === "object" ? value as Record<string, unknown> : {};
  if (result.publicationCount && typeof result.publicationCount === "object") return <>
    {typeof result.summary === "string" && <p>{result.summary}</p>}
    {typeof result.basis === "string" && <p className="muted">{result.basis}</p>}
    {Array.isArray(result.limitations) && <ul aria-label="数据局限">{result.limitations.filter((item): item is string => typeof item === "string").map((item, index) => <li key={index}>{item}</li>)}</ul>}
  </>;
  if (!Array.isArray(result.assignments)) return <p>{actionLabel}已完成，结果已保存。可到对应班务页面核对。</p>;
  return <>
    {typeof result.summary === "string" && <p>{result.summary}</p>}
    {typeof result.basis === "string" && <p className="muted">{result.basis}</p>}
    {Array.isArray(result.limitations) && <ul aria-label="数据局限">{result.limitations.filter((item): item is string => typeof item === "string").map((item, index) => <li key={index}>{item}</li>)}</ul>}
    <FactTable title="任务提交" rows={result.assignments} columns={[["code", "代号"], ["date", "日期"], ["kind", "类型"], ["status", "状态"], ["expected", "应交"], ["submitted", "真实提交"]]} />
    <FactTable title="考勤统计" rows={result.attendance} columns={[["date", "日期"], ["period", "时段"], ["mode", "方式"], ["recordStatus", "记录"], ["count", "人数"]]} />
    <FactTable title="历史台账" rows={result.historicalLedger} columns={[["date", "日期"], ["source", "来源"], ["kind", "类型"], ["mark", "标记"], ["count", "格数"]]} />
    {typeof result.note === "string" && <p className="muted">{result.note}</p>}
  </>;
}
