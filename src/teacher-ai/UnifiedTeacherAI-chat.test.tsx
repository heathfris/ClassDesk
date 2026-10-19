// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import UnifiedTeacherAI from './UnifiedTeacherAI';
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it('restores public turns in a conversation, folds history and continues a completed read', async () => {
 const calls: {url:string;body:any}[]=[];
 const plan={id:'chat-read',revision:2,status:'succeeded',kind:'summary',params:{},needs:[],choices:[],steps:[],modelCalls:1,tokens:10,activeMs:20,messages:[{generation:0,text:'查询本周考勤'}]};
 vi.stubGlobal('fetch',async (url:string,init?:RequestInit)=>{ calls.push({url,body:init?.body?JSON.parse(String(init.body)):undefined}); return Response.json(url.endsWith('/capability')?{enabled:true,modelAvailable:true}:url.endsWith('/workflows')&&!init?{plans:[plan]}:{plan}); });
 render(<UnifiedTeacherAI/>); await screen.findByText('查询本周考勤');
 expect(screen.getByRole('log',{name:'对话记录'})).toBeTruthy();
 expect(screen.getByLabelText('恢复办事计划').closest('details')?.open).toBe(false);
 expect(screen.getByLabelText('办事需求').compareDocumentPosition(screen.getByRole('log')) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
 fireEvent.change(screen.getByLabelText('办事需求'),{target:{value:'导出这个范围的考勤'}}); fireEvent.click(screen.getByRole('button',{name:'继续办事'}));
 await waitFor(()=>expect(calls.find(c=>c.url.endsWith('/continue'))?.body).toEqual({revision:2,message:'导出这个范围的考勤'}));
 fireEvent.click(screen.getByRole('button',{name:'新对话'})); expect(screen.queryByText('查询本周考勤')).toBeNull(); expect((screen.getByLabelText('恢复办事计划') as HTMLSelectElement).value).toBe('');
 expect(calls.some(c=>c.url.endsWith('/cancel')||c.url.endsWith('/confirm'))).toBe(false);
});

it('starts a fresh request after a committed write without replaying its continuation or confirmation', async () => {
 const calls:string[]=[]; const plan={id:'committed',revision:4,status:'succeeded',kind:'missing_reschedule',params:{},needs:[],choices:[],steps:[],receipt:{committed:true},modelCalls:2,tokens:20,activeMs:100};
 vi.stubGlobal('fetch',async (url:string,init?:RequestInit)=>{calls.push(url);return Response.json(url.endsWith('/capability')?{enabled:true,modelAvailable:true}:url.endsWith('/workflows')&&!init?{plans:[plan]}:{plan});});
 render(<UnifiedTeacherAI/>); await screen.findByText('未交查询与作业改期'); fireEvent.change(screen.getByLabelText('办事需求'),{target:{value:'查询本周考勤'}}); fireEvent.click(screen.getByRole('button',{name:'开始办事'}));
 await waitFor(()=>expect(calls.filter(url=>url.endsWith('/workflows'))).toHaveLength(2)); expect(calls.some(url=>/committed\/(continue|confirm)/.test(url))).toBe(false);
});
