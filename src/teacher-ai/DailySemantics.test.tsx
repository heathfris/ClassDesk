// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import DailyWork from './DailyWork';
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it('requires a period choice for ambiguity and sends an explicit all-period answer', async () => {
  const calls: Array<{ path: string; body: any }> = [];
  const conversation = { id: 'synthetic-conversation', revision: 2, context: { from: '2098-10-16', to: '2098-10-18' }, updatedAt: '2098-10-18T00:00:00Z' };
  const step = { id: 'step', taskId: 'task', revision: 2, tool: 'attendance_details', status: 'needs_input', params: conversation.context, needs: ['period'], modelCalls: 1, tokens: 10 };
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined; calls.push({ path, body });
    if (path.endsWith('/conversations')) return Response.json({ conversations: [conversation] });
    return Response.json({ conversation, steps: path.endsWith('/resolve') ? [{ ...step, status: 'succeeded' }] : [step] });
  });
  render(<DailyWork modelAvailable/>);
  const select = await screen.findByLabelText('查询时段');
  const button = screen.getByRole('button', { name: '补齐并继续' }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  fireEvent.change(select, { target: { value: 'all' } }); fireEvent.click(button);
  await waitFor(() => expect(calls.some(c => c.path.endsWith('/resolve'))).toBe(true));
  expect(calls.find(c => c.path.endsWith('/resolve'))?.body).toEqual({ revision: 2, params: { ...conversation.context, period: null } });
});
