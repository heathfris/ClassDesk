// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, act } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import UnifiedTeacherAI from './UnifiedTeacherAI';
const base = { id: 'synthetic-status-plan', revision: 1, kind: 'missing_reschedule', status: 'needs_input', params: { objectCode: 'T1' }, needs: ['dueAt'], choices: [], steps: [], modelCalls: 1, tokens: 10, activeMs: 10 };
const prepared = { ...base, revision: 2, status: 'awaiting_confirmation', params: { objectCode: 'T1', dueAt: '2098-10-23T12:00:00.000Z' }, needs: [], confirmation: { token: 'synthetic-confirm', digest: 'synthetic-digest', expiresAt: '2099-01-01', summary: '更改截止时间', impact: '原截止20日 → 新截止23日；保留应交快照' } };
const originalWidth = window.innerWidth;
afterEach(() => { cleanup(); vi.unstubAllGlobals(); Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth }); });
const header = () => document.querySelector('.teacher-ai-task > .teacher-ai-heading [role="status"]')?.textContent;
it('keeps mobile labels and confirmation synchronized across a delayed parameter response', async () => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 }); let finish!: (response: Response) => void; let confirms = 0;
  const pending = new Promise<Response>(resolve => { finish = resolve; });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/capability')) return Response.json({ enabled: true, modelAvailable: true });
    if (url.endsWith('/continue')) return pending;
    if (url.endsWith('/confirm')) confirms++;
    return Response.json(init?.method ? { plan: prepared } : { plans: [base] });
  }));
  render(<UnifiedTeacherAI/>); const date = await screen.findByLabelText('新截止时间');
  fireEvent.change(date, { target: { value: '2098-10-23T20:00' } }); fireEvent.click(screen.getByRole('button', { name: '补齐并继续' }));
  expect(header()).toBe('执行中'); expect((screen.getByLabelText('恢复办事计划') as HTMLSelectElement).selectedOptions[0].textContent).toContain('执行中'); expect(screen.queryByRole('button', { name: '确认执行' })).toBeNull(); expect((screen.getByLabelText('办事需求') as HTMLTextAreaElement).disabled).toBe(true);
  await act(async () => { finish(Response.json({ plan: prepared })); });
  await waitFor(() => expect(header()).toBe('待确认'));
  expect((screen.getByLabelText('恢复办事计划') as HTMLSelectElement).selectedOptions[0].textContent).toContain('待确认');
  expect((screen.getByRole('button', { name: '确认执行' }) as HTMLButtonElement).disabled).toBe(false); expect(confirms).toBe(0);
});
it('restores a mobile awaiting-confirmation plan with consistent labels and no write request', async () => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 }); const writes: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method) writes.push(url);
    return Response.json(url.endsWith('/capability') ? { enabled: true, modelAvailable: true } : { plans: [prepared] });
  }));
  render(<UnifiedTeacherAI/>); await screen.findByRole('button', { name: '确认执行' });
  expect(header()).toBe('待确认'); expect((screen.getByLabelText('恢复办事计划') as HTMLSelectElement).selectedOptions[0].textContent).toContain('待确认'); expect(writes).toEqual([]);
});
