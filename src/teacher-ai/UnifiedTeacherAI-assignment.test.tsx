// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import UnifiedTeacherAI from './UnifiedTeacherAI';
const base = { id: 'create', revision: 1, kind: 'assignment_create', status: 'needs_input', params: {}, needs: ['assignmentForm'], choices: [], steps: [], messages: [{ generation: 0, text: '发布明天的作业' }], modelCalls: 1, tokens: 10, activeMs: 20 };
function setup(plan: any) {
 const calls: any[] = []; vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => { calls.push({url, body: init?.body ? JSON.parse(String(init.body)) : undefined}); return Response.json(url.endsWith('/capability') ? {enabled:true,modelAvailable:true} : url.endsWith('/workflows') && !init ? {plans:[plan]} : {plan}); });
 render(<UnifiedTeacherAI/>); return calls;
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it('removes the compatibility entry and provides left-history navigation with a mobile disclosure', async () => {
 setup(base); fireEvent.click(screen.getByText('历史对话')); await screen.findByRole('button', {name: /打开会话/});
 expect(screen.queryByText('手动兼容入口')).toBeNull();
 expect(screen.getByRole('navigation', {name:'会话历史'})).toBeTruthy();
 expect(screen.getByText('历史对话').closest('details')).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'新对话'}));
 fireEvent.click(screen.getByText('历史对话'));
 fireEvent.click(screen.getByRole('button',{name:/打开会话/}));
 await screen.findByText('发布明天的作业');
});
it('shows a refusal without cancellation text, an invented deadline or the default summary title', async () => {
 setup({...base,status:'cancelled',kind:'summary_export',outcome:'declined',declineReason:'当前请求无法办理，请补充需求',params:{dueAt:'2098-10-21T23:00:00Z'},needs:[]});
 await screen.findByText('当前请求无法办理，请补充需求');
 expect(screen.queryByText('计划已取消；已完成的操作和下载仍保留。')).toBeNull();
 expect(screen.queryByText('情况汇总与考勤表')).toBeNull();
 expect(screen.queryByLabelText('新截止时间')).toBeNull();
});
it('collects private assignment details inside the conversation and invalidates confirmation while editing', async () => {
 const calls=setup({...base,assignmentForm:{values:{title:'本地标题',assignedOn:'2098-10-20',kind:'作业',dueAt:'2098-10-21T12:00:00Z',targetStudentIds:['s1']},options:{students:[{id:'s1',name:'合成学生',studentNumber:'',groupNumber:1,isActive:true}],assignments:[]},notice:'只创建草稿，发布另行确认'}});
 const title=await screen.findByLabelText('任务标题'); fireEvent.change(title,{target:{value:'本地新标题'}});
 fireEvent.click(screen.getByRole('button',{name:'核对草稿并生成确认卡'}));
 await waitFor(()=>expect(calls.find(c=>c.url.endsWith('/continue'))?.body).toMatchObject({revision:1,form:{title:'本地新标题'}}));
 expect(calls.some(c=>c.url.endsWith('/confirm'))).toBe(false);
});
it('offers a bound publish follow-up after draft creation without sending final confirmation', async () => {
 const calls=setup({...base,status:'succeeded',needs:[],receipt:{committed:true},draft:{id:'private-draft',title:'合成草稿',status:'draft'}});
 fireEvent.click(await screen.findByRole('button',{name:'继续发布这个草稿'}));
 await waitFor(()=>expect(calls.find(c=>c.url.endsWith('/workflows') && c.body)?.body).toEqual({message:'发布这个草稿',draftFrom:'create'}));
 expect(calls.some(c=>c.url.endsWith('/confirm'))).toBe(false);
});
