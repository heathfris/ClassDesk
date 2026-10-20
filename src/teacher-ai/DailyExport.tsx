import type { AttendanceExportData } from '../attendanceExcel';
import type { LedgerSheetData } from '../ledgerExcel';

export type ExportCard = { id: string; status: string; expiresAt: string; params: { from?: string; to?: string; period?: string | null } };
const statuses: Record<string, string> = { prepared: '待点击下载', authorized: '已授权，等待生成回报', generated: '已生成，尚无下载回报', download_triggered: '已触发浏览器下载', generation_failed: '生成失败', invalidated: '范围已变化，卡片失效' };
async function api<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(`/api/teacher-ai/daily${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json(); if (!response.ok) throw new Error(data.error ?? '请求失败，请回查'); return data;
}

// Both entry points use the same authorization, workbook generation and stage receipts.
export async function downloadDailyExport(id: string, reload: () => Promise<void>, notice: (message: string) => void) {
  const path = `/exports/${encodeURIComponent(id)}`;
  const authorized = await api<{ attemptId: string; tool: string; data: AttendanceExportData | LedgerSheetData }>(`${path}/authorize`, {});
  let file: { buffer: ArrayBuffer | Uint8Array; filename: string };
  try {
    if (authorized.tool === 'attendance_excel') {
      const { buildDefaultAttendanceWorkbook } = await import('../attendanceExcel');
      const generated = await buildDefaultAttendanceWorkbook(authorized.data as AttendanceExportData); file = { buffer: generated.buffer as ArrayBuffer, filename: generated.filename };
    } else {
      const { buildLedgerWorkbook } = await import('../ledgerExcel');
      const data = authorized.data as LedgerSheetData; file = { buffer: await buildLedgerWorkbook(data) as ArrayBuffer, filename: data.fileName };
    }
  } catch {
    await api(`${path}/stage`, { attemptId: authorized.attemptId, status: 'generation_failed' }); await reload(); throw new Error('Excel生成失败，尚未触发下载，可检查范围后重试。');
  }
  await api(`${path}/stage`, { attemptId: authorized.attemptId, status: 'generated' });
  const url = URL.createObjectURL(new Blob([file.buffer as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  try { const anchor = document.createElement('a'); anchor.href = url; anchor.download = file.filename; anchor.click(); }
  finally { window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
  try { await api(`${path}/stage`, { attemptId: authorized.attemptId, status: 'download_triggered' }); notice('已触发浏览器下载，请在浏览器下载列表核对文件。'); }
  catch { throw new Error('下载已触发，但结果回报未确认，请先回查时间线与浏览器下载列表。'); }
  await reload();
}

export function DailyExportCard({ card, busy, now = Date.now(), invalidated = false, onDownload }: { card: ExportCard; busy: boolean; now?: number; invalidated?: boolean; onDownload: () => void }) {
  const status = invalidated ? 'invalidated' : card.status;
  return <div className="daily-download"><p>{statuses[status] ?? status} · {card.params.from ?? '待选日期'} 至 {card.params.to ?? '待选日期'} · {card.params.period === 'morning' ? '上午' : card.params.period === 'afternoon' ? '下午' : '全部时段'}</p>
    <p className="muted">仅在本机生成；授权有效至 {new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'medium' }).format(new Date(card.expiresAt))}。日志区分授权、生成与触发下载。</p>
    <button disabled={busy || status === 'invalidated' || Date.parse(card.expiresAt) <= now} onClick={onDownload}>生成并下载 Excel</button>
  </div>;
}
