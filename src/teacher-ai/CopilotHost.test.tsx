// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import CopilotHost, { type PageCandidate } from './CopilotHost';

const candidate: PageCandidate = { page: 'assignment', candidateId: 'private-assignment', clientContextVersion: 1 };
const plan = { id: 'p', revision: 1, status: 'awaiting_confirmation', kind: 'reschedule', params: { objectCode: 'T1', dueAt: '2098-10-23T12:00:00Z' }, needs: [], choices: [], steps: [], modelCalls: 2, tokens: 20, activeMs: 30, context: { ...candidate, id: 'c', label: '合成甲', expiresAt: '2099-01-01' }, confirmation: { token: 'private-token', digest: 'private-digest', expiresAt: '2099-01-01', summary: '改期至明确日期', impact: '保留历史快照' } };
let calls: { url: string; body?: Record<string, unknown> }[];
beforeEach(() => {
  calls = []; vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined; calls.push({ url, body });
    if (url.endsWith('/capability')) return Response.json({ enabled: true, modelAvailable: true });
    if (url.endsWith('/workflows')) return Response.json({ plans: [plan] });
    if (url.endsWith('/context')) return Response.json({ context: { id: 'c2', ...candidate, label: '合成乙', expiresAt: '2099-01-01' } });
    return Response.json({ plan: { ...plan, context: { ...plan.context, id: 'c2', label: '合成乙' }, status: 'succeeded', revision: 2, confirmation: undefined } });
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it('lazy opens one shared conversation and keeps it mounted across close and full workspace', async () => {
  const onOpen = vi.fn(); const view = render(<CopilotHost view="tasks" candidate={candidate} open={false} onOpen={onOpen}/>);
  expect(calls).toHaveLength(0);
  view.rerender(<CopilotHost view="tasks" candidate={candidate} open onOpen={onOpen}/>); await screen.findByRole('button', { name: '确认执行' });
  const count = calls.length;
  view.rerender(<CopilotHost view="tasks" candidate={candidate} open={false} onOpen={onOpen}/>);
  view.rerender(<CopilotHost view="teacherAI" candidate={null} open onOpen={onOpen}/>);
  expect(document.querySelectorAll('.unified-teacher-ai')).toHaveLength(1); expect(calls).toHaveLength(count); expect(calls.every(call => !call.body)).toBe(true);
});
it('observing another page never posts or silently changes the active confirmation', async () => {
  const onOpen = vi.fn(); const view = render(<CopilotHost view="tasks" candidate={candidate} open onOpen={onOpen}/>); await screen.findByRole('button', { name: '确认执行' });
  view.rerender(<CopilotHost view="attendance" candidate={{ page: 'attendance', filters: { from: '2098-10-16', to: '2098-10-17' }, clientContextVersion: 2 }} open onOpen={onOpen}/>);
  expect(screen.getByLabelText('办理对象与范围').textContent).toContain('合成甲'); expect(screen.getByRole('button', { name: '确认执行' })).toBeDefined(); expect(calls.some(call => call.body)).toBe(false);
});
it('explicit page reference uses a server reference and revision, and removes the previous confirmation', async () => {
  render(<CopilotHost view="tasks" candidate={candidate} open onOpen={vi.fn()}/>); await screen.findByRole('button', { name: '确认执行' });
  fireEvent.click(screen.getByRole('button', { name: '引用当前页面' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: '确认执行' })).toBeNull());
  expect(calls.find(call => call.url.endsWith('/context'))?.body).toEqual(candidate);
  expect(calls.find(call => call.url.endsWith('/continue'))?.body).toEqual({ revision: 1, contextRef: 'c2', params: {} });
  expect(calls.some(call => call.url.endsWith('/confirm'))).toBe(false);
});
it('Escape closes the drawer without cancelling or confirming', async () => {
  const onOpen = vi.fn(); render(<CopilotHost view="attendance" candidate={null} open onOpen={onOpen}/>); await screen.findByRole('button', { name: '确认执行' });
  fireEvent.keyDown(document, { key: 'Escape' }); expect(onOpen).toHaveBeenCalledWith(false); expect(calls.some(call => call.body)).toBe(false);
});
it('editing a correction immediately hides the old confirmation before sending', async () => {
  render(<CopilotHost view="tasks" candidate={candidate} open onOpen={vi.fn()}/>); await screen.findByRole('button', { name: '确认执行' });
  fireEvent.change(screen.getByLabelText('办事需求'), { target: { value: '先不要改了' } });
  expect(screen.queryByRole('button', { name: '确认执行' })).toBeNull(); expect(calls.some(call => call.body)).toBe(false);
});
