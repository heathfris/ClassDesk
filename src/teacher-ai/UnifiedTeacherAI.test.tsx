// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import UnifiedTeacherAI from './UnifiedTeacherAI';

const base = { id: 'private-plan-id', revision: 3, status: 'needs_input', kind: 'missing_reschedule', params: {}, needs: ['objectCode'], choices: [{ code: 'A1', label: '合成练习', date: '2098-10-16' }], steps: [{ id: 'private-step-id', label: '查询未交名单', tool: 'assignment_missing', status: 'pending' }], modelCalls: 1, tokens: 20, activeMs: 80 };
let calls: Array<{ url: string; body: any }>;
let current: any;
function setup(plan: any = base, modelAvailable = true) {
  current = structuredClone(plan); calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined; calls.push({ url, body });
    if (url.endsWith('/capability')) return Response.json({ enabled: true, modelAvailable });
    if (url.endsWith('/workflows') && !init?.method) return Response.json({ plans: current ? [current] : [] });
    if (url.endsWith('/continue')) current = { ...current, revision: current.revision + 1, status: 'needs_input', needs: ['dueAt'], confirmation: undefined };
    if (url.endsWith('/cancel')) current = { ...current, revision: current.revision + 1, status: 'cancelled', confirmation: undefined };
    if (url.endsWith('/confirm')) current = { ...current, revision: current.revision + 1, status: 'succeeded', confirmation: undefined };
    if (url.endsWith('/resume')) current = { ...current, revision: current.revision + 1, status: 'succeeded' };
    if (url.endsWith('/workflows') && init?.method) current = structuredClone(base);
    return Response.json({ plan: current });
  }));
  render(<UnifiedTeacherAI />);
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('starts from one goal input with no professional selector or eager compatibility requests', async () => {
  setup(null); await screen.findByRole('button', { name: '开始办事' });
  expect(screen.queryByLabelText('操作')).toBeNull();
  expect(calls.some(call => /\/tasks|\/options|\/daily\//.test(call.url))).toBe(false);
  fireEvent.change(screen.getByLabelText('办事需求'), { target: { value: '总结本周情况并导出考勤表' } });
  fireEvent.click(screen.getByRole('button', { name: '开始办事' }));
  await waitFor(() => expect(calls.find(call => call.url.endsWith('/workflows') && call.body)?.body).toEqual({ message: '总结本周情况并导出考勤表' }));
});

it('only requests missing fields and sends selected object rather than unrelated dates', async () => {
  setup(); const object = await screen.findByLabelText('选择任务');
  expect(screen.queryByLabelText('开始日期')).toBeNull();
  expect(screen.queryByLabelText('结束日期')).toBeNull();
  expect(screen.queryByLabelText('新截止时间')).toBeNull();
  fireEvent.change(object, { target: { value: 'A1' } }); fireEvent.click(screen.getByRole('button', { name: '补齐并继续' }));
  await waitFor(() => expect(calls.find(call => call.url.endsWith('/continue'))?.body).toEqual({ revision: 3, params: { objectCode: 'A1' } }));
});

it('uses the existing Shanghai date conversion for the missing deadline', async () => {
  setup({ ...base, params: { objectCode: 'A1' }, needs: ['dueAt'] });
  fireEvent.change(await screen.findByLabelText('新截止时间'), { target: { value: '2098-10-24T20:00' } });
  fireEvent.click(screen.getByRole('button', { name: '补齐并继续' }));
  await waitFor(() => expect(calls.find(call => call.url.endsWith('/continue'))?.body).toEqual({ revision: 3, params: { dueAt: '2098-10-24T20:00:00+08:00' } }));
  expect(screen.getAllByText(/Asia\/Shanghai/).length).toBeGreaterThan(0);
});

it('accepts a natural continuation and immediately hides the previous confirmation while editing', async () => {
  setup({ ...base, needs: [], status: 'awaiting_confirmation', confirmation: { token: 'private-token', digest: 'private-digest', expiresAt: '2099-01-01', summary: '改期至周五晚八点', impact: '保留应交快照' } });
  await screen.findByRole('button', { name: '确认执行' });
  fireEvent.change(screen.getByLabelText('办事需求'), { target: { value: '改到周六晚上八点' } });
  expect(screen.queryByRole('button', { name: '确认执行' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '继续办事' }));
  await waitFor(() => expect(calls.find(call => call.url.endsWith('/continue'))?.body).toEqual({ revision: 3, message: '改到周六晚上八点' }));
});

it('does not revive an invalidated confirmation when lookup returns the same revision', async () => {
  setup({ ...base, needs: [], status: 'awaiting_confirmation', confirmation: { token: 't', digest: 'd', expiresAt: '2099-01-01', summary: '改期', impact: '保留历史' } });
  await screen.findByRole('button', { name: '确认执行' });
  fireEvent.change(screen.getByLabelText('办事需求'), { target: { value: '改到周六' } });
  fireEvent.click(screen.getByRole('button', { name: '回查进度' }));
  await waitFor(() => expect(calls.some(call => call.url.endsWith('/private-plan-id'))).toBe(true));
  expect(screen.queryByRole('button', { name: '确认执行' })).toBeNull();
});

it('confirms using the root revision and exposes technical values only inside closed details', async () => {
  setup({ ...base, needs: [], status: 'awaiting_confirmation', confirmation: { token: 'private-token', digest: 'private-digest', expiresAt: '2099-01-01', summary: '改期至明确日期', impact: '旧文件保留规则同步更新' } });
  fireEvent.click(await screen.findByRole('button', { name: '确认执行' }));
  await waitFor(() => expect(calls.find(call => call.url.endsWith('/confirm'))?.body).toEqual({ revision: 3, token: 'private-token', digest: 'private-digest' }));
  const details = screen.getByText('技术详情').closest('details')!;
  expect(details.open).toBe(false);
  expect(details.textContent).toContain('private-plan-id');
  expect(screen.getByText('教师办事助理').textContent).not.toContain('private-plan-id');
});

it('shows completed steps after failure and requires lookup before resume', async () => {
  setup({ ...base, status: 'failed', needs: [], error: '导出准备失败', steps: [{ id: 'done', label: '查询统计', tool: 'query', status: 'succeeded' }, { id: 'todo', label: '准备考勤表', tool: 'attendance_excel', status: 'failed' }] });
  await screen.findByText('导出准备失败');
  expect(screen.getByText('查询统计').closest('li')?.textContent).toContain('已完成');
  expect((screen.getByRole('button', { name: '恢复未完成步骤' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '回查进度' }));
  await waitFor(() => expect((screen.getByRole('button', { name: '恢复未完成步骤' }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: '恢复未完成步骤' }));
  await waitFor(() => expect(calls.find(call => call.url.endsWith('/resume'))?.body).toEqual({ revision: 3 }));
});

it('cancel reports preserved completed work instead of claiming rollback', async () => {
  setup(); fireEvent.click(await screen.findByRole('button', { name: '取消计划' }));
  await screen.findByText('计划已取消；已完成的操作和下载仍保留。');
  expect(calls.find(call => call.url.endsWith('/cancel'))?.body).toEqual({ revision: 3 });
});

it('shows readable facts and missing rows together with the download card', async () => {
  setup({ ...base, status: 'succeeded', needs: [], summary: { summary: '本周快照应交2份，真实提交1份。', basis: '按发布快照统计', assignments: [], attendance: [], historicalLedger: [], limitations: ['没有周末场次'], evidence: ['仅取现存提交'], missingData: ['周末无记录'] }, missing: { title: '合成练习', expected: 2, submitted: 1, rows: [{ name: '合成乙', groupNumber: 1, code: 'S2' }] }, export: { id: 'export-private-id', status: 'prepared', params: { from: '2098-10-13', to: '2098-10-19' }, expiresAt: '2099-01-01' } });
  await screen.findByText('本周快照应交2份，真实提交1份。');
  expect(screen.getByRole('table', { name: '未交名单' }).textContent).toContain('合成乙');
  expect(screen.getByRole('button', { name: '生成并下载 Excel' })).toBeDefined();
  expect(calls.some(call => call.url.includes('/authorize'))).toBe(false);
});

it('keeps the goal disabled when the model is unavailable but permits state lookup', async () => {
  setup(base, false); await screen.findByText(/模型待实连/);
  fireEvent.change(screen.getByLabelText('办事需求'), { target: { value: '查本周' } });
  expect((screen.getByRole('button', { name: '继续办事' }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: '回查进度' }) as HTMLButtonElement).disabled).toBe(false);
});

it('after a lost confirmation response performs a read and does not replay the mutation', async () => {
  setup({ ...base, needs: [], status: 'awaiting_confirmation', confirmation: { token: 't', digest: 'd', expiresAt: '2099-01-01', summary: '改期', impact: '保留历史' } });
  await screen.findByRole('button', { name: '确认执行' });
  const mock = vi.mocked(fetch); const original = mock.getMockImplementation()!;
  mock.mockImplementation(async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).endsWith('/confirm')) { calls.push({ url: String(url), body: JSON.parse(String(init?.body)) }); current = { ...current, status: 'succeeded', confirmation: undefined }; throw new Error('网络中断'); }
    return original(url, init);
  });
  fireEvent.click(screen.getByRole('button', { name: '确认执行' }));
  await screen.findByRole('alert');
  await waitFor(() => expect(calls.some(call => call.url.endsWith('/private-plan-id'))).toBe(true));
  expect(calls.filter(call => call.url.endsWith('/confirm'))).toHaveLength(1);
  expect(screen.queryByRole('button', { name: '确认执行' })).toBeNull();
});

it('requires an explicit period only when requested and submits all periods as null', async () => {
  setup({ ...base, needs: ['period'] });
  const select = await screen.findByLabelText('查询时段');
  expect((screen.getByRole('button', { name: '补齐并继续' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(select, { target: { value: 'all' } }); fireEvent.click(screen.getByRole('button', { name: '补齐并继续' }));
  await waitFor(() => expect(calls.find(call => call.url.endsWith('/continue'))?.body).toEqual({ revision: 3, params: { period: null } }));
});

it('a lost resume response can be looked up and resumed again without repeating completed steps', async () => {
  setup({ ...base, status: 'failed', needs: [] });
  fireEvent.click(await screen.findByRole('button', { name: '回查进度' }));
  await waitFor(() => expect((screen.getByRole('button', { name: '恢复未完成步骤' }) as HTMLButtonElement).disabled).toBe(false));
  const mock = vi.mocked(fetch); const original = mock.getMockImplementation()!;
  mock.mockImplementation(async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).endsWith('/resume')) throw new Error('连接中断');
    return original(url, init);
  });
  fireEvent.click(screen.getByRole('button', { name: '恢复未完成步骤' }));
  await screen.findByRole('alert');
  expect((screen.getByRole('button', { name: '恢复未完成步骤' }) as HTMLButtonElement).disabled).toBe(false);
});

it('asks only for the missing end of an already known date range', async () => {
  setup({ ...base, params: { from: '2098-10-13' }, needs: ['to'] });
  const end = await screen.findByLabelText('结束日期');
  expect(screen.queryByLabelText('开始日期')).toBeNull();
  fireEvent.change(end, { target: { value: '2098-10-19' } }); fireEvent.click(screen.getByRole('button', { name: '补齐并继续' }));
  await waitFor(() => expect(calls.find(call => call.url.endsWith('/continue'))?.body).toEqual({ revision: 3, params: { to: '2098-10-19' } }));
});

it('keeps historical missing counts when original assignment details are no longer available', async () => {
  setup({ ...base, status: 'succeeded', needs: [], missing: { title: '原任务', expected: 3, submitted: 1, rows: [], detailUnavailable: true } });
  await screen.findByText('原任务明细已不可用，保留先前统计，不能把空名单视作无人未交。');
  expect(screen.queryByText('本任务没有未交学生。')).toBeNull();
  expect(screen.getByText('快照应交3人，真实提交1人。')).toBeDefined();
});

it('labels evidence sources in Chinese instead of exposing the model source enum', async () => {
  setup({ ...base, status: 'succeeded', needs: [], summary: { summary: '按实际记录统计', assignments: [], attendance: [], historicalLedger: [], evidence: ['assignments', 'attendance', 'historicalLedger'] } });
  const evidence = await screen.findByRole('list', { name: '统计依据' });
  expect(evidence.textContent).toBe('任务提交记录考勤记录历史台账');
});
