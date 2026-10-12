import { useEffect, useState } from "react";
import type { FormEvent } from "react";

import { buildLedgerWorkbook, type LedgerBlock, type LedgerColumn, type LedgerMark } from "./ledgerExcel";

interface LedgerSettings {
  template: string;
  values: { className: string; timeRange: string; teacher: string; headTeacher: string };
}

interface LedgerResponse {
  header: string;
  settings: LedgerSettings;
  filename: string;
  columns: LedgerColumn[];
  blocks: LedgerBlock[];
}

const KIND_ROWS = [
  { kind: "练习" as const, label: "课堂练习" },
  { kind: "作业" as const, label: "作业提交" },
];

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: "same-origin",
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
  });
  const body = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(body.error ?? "请求失败，请稍后重试");
  return body;
}

function dateLabel(ledgerOn: string): string {
  const [, month, day] = ledgerOn.split("-");
  return `${Number(month)}月${Number(day)}`;
}

function cellValue(mark: LedgerMark | undefined): string {
  if (mark === "submitted") return "√";
  if (mark === "null") return "null";
  return "";
}

export default function CompletionLedger({ readOnly = false }: { readOnly?: boolean }) {
  const [data, setData] = useState<LedgerResponse | null>(null);
  const [settings, setSettings] = useState<LedgerSettings | null>(null);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    let active = true;
    request<LedgerResponse>("/api/completion-ledger")
      .then((body) => {
        if (!active) return;
        setData(body);
        setSettings(body.settings);
      })
      .catch((reason) => active && setError(reason instanceof Error ? reason.message : "读取完成率台账失败"))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, []);

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings) return;
    setError(""); setMessage("");
    try {
      const result = await request<{ settings: LedgerSettings; header: string }>("/api/completion-ledger/settings", {
        method: "PUT",
        body: JSON.stringify(settings),
      });
      setSettings(result.settings);
      setData((current) => current ? { ...current, header: result.header, settings: result.settings } : current);
      setEditing(false);
      setMessage("表头已保存");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "保存失败"); }
  }

  async function exportExcel() {
    if (!data) return;
    setExporting(true); setError("");
    try {
      await request<{ ok: boolean }>("/api/completion-ledger/export", { method: "POST" });
      const buffer = await buildLedgerWorkbook({
        header: data.header,
        fileName: data.filename,
        columns: data.columns,
        blocks: data.blocks,
      });
      const url = URL.createObjectURL(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      const link = document.createElement("a");
      link.href = url; link.download = data.filename; link.click();
      URL.revokeObjectURL(url);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "导出失败"); }
    finally { setExporting(false); }
  }

  if (loading) return <p className="module-loading">正在读取完成率台账…</p>;
  if (!data || !settings) return <p className="error" role="alert">{error || "暂时无法读取完成率台账"}</p>;

  return <div className="completion-ledger">
    <section className="ledger-toolbar">
      <div className="list-heading"><div><p className="section-index">COMPLETION LEDGER</p><h2>完成率台账</h2></div><span>{data.blocks.length} 个日期</span></div>
      {!readOnly && <div className="ledger-actions">
        <button type="button" className="secondary" onClick={() => setEditing((value) => !value)}>{editing ? "关闭表头设置" : "表头设置"}</button>
        <button type="button" className="primary" onClick={() => void exportExcel()} disabled={exporting}>{exporting ? "正在导出…" : "导出 Excel"}</button>
      </div>}
    </section>
    {error && <p className="error" role="alert">{error}</p>}
    {message && <p className="success" role="status">{message}</p>}
    {editing && <form className="ledger-settings" onSubmit={saveSettings}>
      <label>班级名称<input aria-label="班级名称" value={settings.values.className} onChange={(event) => setSettings({ ...settings, values: { ...settings.values, className: event.target.value } })} /></label>
      <label>上课时间段<input aria-label="上课时间段" value={settings.values.timeRange} onChange={(event) => setSettings({ ...settings, values: { ...settings.values, timeRange: event.target.value } })} /></label>
      <label>教员<input aria-label="教员" value={settings.values.teacher} onChange={(event) => setSettings({ ...settings, values: { ...settings.values, teacher: event.target.value } })} /></label>
      <label>班主任<input aria-label="班主任" value={settings.values.headTeacher} onChange={(event) => setSettings({ ...settings, values: { ...settings.values, headTeacher: event.target.value } })} /></label>
      <button className="primary">保存表头</button>
    </form>}
    {data.columns.length === 0 || data.blocks.length === 0
      ? <section className="module-placeholder"><h2>暂无台账记录</h2><p>练习或作业截止后，平台会自动把该日期写入台账。</p></section>
      : <div className="ledger-scroll"><table className="ledger-table">
        <caption>{data.header}</caption>
        <thead>
          <tr><th>日期</th><th>记录</th>{data.columns.map((column) => <th key={column.studentId}>{column.name}</th>)}<th>总计</th><th>完成率</th></tr>
        </thead>
        <tbody>{data.blocks.map((block) => KIND_ROWS.map(({ kind, label }, index) => <tr key={`${block.ledgerOn}-${kind}`}>
          {index === 0 && <td className="ledger-date" rowSpan={3}>{dateLabel(block.ledgerOn)}</td>}
          <td className="ledger-label">{label}</td>
          {data.columns.map((column) => <td key={column.studentId} data-mark={block.marks[kind][column.studentId]}>{cellValue(block.marks[kind][column.studentId])}</td>)}
          <td /><td />
        </tr>).concat([<tr key={`${block.ledgerOn}-完成`}>
          <td className="ledger-label">作业完成</td>
          {data.columns.map((column) => <td key={column.studentId} />)}
          <td /><td />
        </tr>]))}</tbody>
      </table></div>}
  </div>;
}
