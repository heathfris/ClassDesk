// @vitest-environment jsdom
import ExcelJS from 'exceljs';
import { afterEach, expect, it, vi } from 'vitest';
import { downloadDailyExport } from './DailyExport';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const data = {
  students: [{ studentNumber: '20990001', name: '合成甲', gender: 'male', excluded: false }],
  sessions: [{ id: 'synthetic-session', date: '2098-10-13', period: 'morning' }],
  records: [{ sessionId: 'synthetic-session', studentNumber: '20990001', status: 'absent', excluded: false }],
};
it('uses real workbook generation, authorizes only on click and reports stages in order', async () => {
  const calls: any[] = []; const notices: string[] = []; let generated: Blob | undefined;
  const originalURL = URL;
  vi.stubGlobal('URL', class extends originalURL { static createObjectURL(blob: Blob) { generated = blob; return 'blob:synthetic'; } static revokeObjectURL() {} });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => { calls.push({ clicked: true }); });
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)); calls.push({ url, body });
    return Response.json(url.endsWith('/authorize') ? { attemptId: 'attempt', tool: 'attendance_excel', data } : { ok: true });
  });
  const reload = vi.fn(async () => { calls.push({ reloaded: true }); });
  await downloadDailyExport('card', reload, message => notices.push(message));
  expect(click).toHaveBeenCalledTimes(1); expect(reload).toHaveBeenCalledTimes(1);
  expect(calls.map(call => call.body?.status ?? (call.clicked ? 'click' : call.reloaded ? 'reload' : 'authorize'))).toEqual(['authorize', 'generated', 'click', 'download_triggered', 'reload']);
  expect(notices[0]).toContain('已触发浏览器下载');
  const buffer = await new Promise<ArrayBuffer>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result as ArrayBuffer); reader.onerror = reject; reader.readAsArrayBuffer(generated!); });
  const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(buffer);
  expect(workbook.worksheets[0].getCell('B3').value).toBe('20990001');
  expect(workbook.worksheets[0].getCell('C3').value).toBe('合成甲');
  expect(workbook.worksheets[0].getCell('E1').value).toBe('10.13');
  expect(workbook.worksheets[0].getCell('E3').value).toBe('未到');
});

it('reports generator failure and never reports a browser download', async () => {
  const statuses: string[] = []; const click = vi.spyOn(HTMLAnchorElement.prototype, 'click');
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)); if (body.status) statuses.push(body.status);
    return Response.json(url.endsWith('/authorize') ? { attemptId: 'attempt', tool: 'attendance_excel', data: { students: [], sessions: [], records: [] } } : { ok: true });
  });
  const reload = vi.fn(async () => {});
  await expect(downloadDailyExport('card', reload, () => {})).rejects.toThrow('Excel生成失败');
  expect(statuses).toEqual(['generation_failed']); expect(click).not.toHaveBeenCalled(); expect(reload).toHaveBeenCalledTimes(1);
});

it('does not automatically authorize or regenerate again after a lost download receipt', async () => {
  const originalURL = URL; let authorizations = 0;
  vi.stubGlobal('URL', class extends originalURL { static createObjectURL() { return 'blob:synthetic'; } static revokeObjectURL() {} });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    if (url.endsWith('/authorize')) { authorizations++; return Response.json({ attemptId: 'attempt', tool: 'attendance_excel', data }); }
    if (body.status === 'download_triggered') throw new Error('response lost');
    return Response.json({ ok: true });
  });
  await expect(downloadDailyExport('card', async () => {}, () => {})).rejects.toThrow('下载已触发，但结果回报未确认');
  expect(authorizations).toBe(1);
});
