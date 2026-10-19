// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import TeacherAI, { shanghaiISO, shanghaiInput } from './TeacherAI';
const base = { id:'t1', status:'needs_input', action:'student.disable', params:{}, missing:['studentId'], revision:1, modelCalls:1,tokens:10,activeMs:50 };
let current: Record<string, unknown>;
let calls: Array<{url:string,body:any}>;
function setup(task: Record<string, unknown> = base) {
 current = task; calls=[];
 vi.stubGlobal('fetch',vi.fn(async (url:string,init?:RequestInit)=>{
 const body=init?.body ? JSON.parse(String(init.body)):null; calls.push({url,body});
 if(url.endsWith('/capability')) return Response.json({enabled:true,modelAvailable:true});
 if(url.endsWith('/options')) return Response.json({students:[{id:'s1',name:'合成甲',studentNumber:'20990001',groupNumber:1,isActive:true,gender:'unspecified',attendanceOrder:1,isGroupLeader:false,defaultAssignmentExpected:true,examPreparation:false,nonSubmissionReason:null,inCompletionLedger:true,ledgerBlankFrom:null}],assignments:[]});
 if(url.endsWith('/tasks') && !init?.method) return Response.json({tasks:[current]});
 if(url.endsWith('/prepare')) current={...current,params:body.params,status:'awaiting_confirmation',revision:2,confirmation:{token:'token',digest:'digest',expiresAt:'2099-01-01T00:00:00Z',summary:'将停用合成甲 20990001',impact:'历史保留'}};
 if(url.endsWith('/confirm')) current={...current,status:'succeeded',result:{ok:true,password:'secret'}};
 if(url.endsWith('/cancel')) current={...current,status:'cancelled'};
 return Response.json({task:current});
 }));render(<TeacherAI/>);
}
afterEach(()=>{cleanup();vi.unstubAllGlobals()});
it('explicit selection, prepare and confirm; private values stay in form', async()=>{
 setup(); await screen.findByLabelText('学生');
 expect((screen.getByRole('button',{name:'生成确认卡'}) as HTMLButtonElement).disabled).toBe(true);
 fireEvent.change(screen.getByLabelText('学生'),{target:{value:'s1'}});
 fireEvent.click(screen.getByRole('button',{name:'生成确认卡'}));
 fireEvent.click(await screen.findByRole('button',{name:'确认执行'}));
 await screen.findByText('已完成');
 expect(calls.find(c=>c.url.endsWith('/confirm'))?.body).toEqual({revision:2,token:'token',digest:'digest'});
 expect(screen.queryByText(/将停用合成甲/)).toBeNull(); expect(screen.queryByText(/secret/)).toBeNull();
});
it('editing invalidates restored confirmation and requires preparing again',async()=>{
 setup({...base,status:'awaiting_confirmation',params:{studentId:'s1'},confirmation:{token:'t',digest:'d',expiresAt:'2099-01-01',summary:'确认',impact:'影响'}});
 await screen.findByRole('button',{name:'确认执行'});
 fireEvent.change(screen.getByLabelText('学生'),{target:{value:''}});
 expect(screen.queryByRole('button',{name:'确认执行'})).toBeNull();
});
it('restores tasks, supports manual lookup and cancellation',async()=>{
 setup(); await screen.findByLabelText('学生'); fireEvent.click(screen.getByRole('button',{name:'回查任务'}));
 await waitFor(()=>expect(calls.some(c=>c.url.endsWith('/tasks/t1'))).toBe(true));
 fireEvent.click(screen.getByRole('button',{name:'取消任务'})); await screen.findByText('已取消');
});
it('reports API errors',async()=>{
 setup(); await screen.findByLabelText('学生');
 vi.stubGlobal('fetch',vi.fn(async()=>Response.json({error:'服务暂不可用'},{status:503})));
 fireEvent.click(screen.getByRole('button',{name:'回查任务'})); await screen.findByRole('alert');
 expect(screen.getByRole('alert').textContent).toContain('服务暂不可用');
});
it('sends natural language without adding a chat transcript',async()=>{
 setup({...base,status:'cancelled'}); await screen.findByLabelText('班务需求');
 fireEvent.change(screen.getByLabelText('班务需求'),{target:{value:'为合成甲停用账号'}});
 fireEvent.click(screen.getByRole('button',{name:'开始规划'}));
 await waitFor(()=>expect(calls.find(c=>c.url.endsWith('/tasks')&&c.body)?.body).toEqual({message:'为合成甲停用账号'}));
 expect((screen.getByLabelText('班务需求') as HTMLTextAreaElement).value).toBe('');
 expect(screen.queryByText('为合成甲停用账号')).toBeNull();
});
it('on a lost mutation reply looks up state before permitting another confirmation',async()=>{
 setup(); await screen.findByLabelText('学生');
 fireEvent.change(screen.getByLabelText('学生'),{target:{value:'s1'}});fireEvent.click(screen.getByRole('button',{name:'生成确认卡'}));
 await screen.findByRole('button',{name:'确认执行'});
 const request=vi.mocked(fetch); request.mockImplementationOnce(async()=>{throw new TypeError('网络中断')});
 fireEvent.click(screen.getByRole('button',{name:'确认执行'}));
 await waitFor(()=>expect(calls.some(c=>c.url.endsWith('/tasks/t1'))).toBe(true));
 expect(screen.getByRole('alert').textContent).toContain('网络中断');
});
it('shows unavailable model separately from normal class work',async()=>{
 setup(); await screen.findByLabelText('学生'); cleanup();
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>url.endsWith('/capability')?Response.json({enabled:true,modelAvailable:false}):url.endsWith('/options')?Response.json({students:[],assignments:[]}):Response.json({tasks:[]})));
 render(<TeacherAI/>); await screen.findByText(/模型待实连/);
 expect((screen.getByRole('button',{name:'开始规划'}) as HTMLButtonElement).disabled).toBe(true);
});

it('uses explicit Shanghai offset for local date-time values',()=>{
 expect(shanghaiISO('2026-10-16T09:30')).toBe('2026-10-16T09:30:00+08:00');
 expect(shanghaiInput('2026-10-16T01:30:00Z')).toBe('2026-10-16T09:30');
});
it('manual lookup cannot revive a confirmation invalidated by editing',async()=>{
 setup({...base,status:'awaiting_confirmation',params:{studentId:'s1'},confirmation:{token:'t',digest:'d',expiresAt:'2099-01-01',summary:'确认',impact:'影响'}});
 await screen.findByRole('button',{name:'确认执行'});
 fireEvent.change(screen.getByLabelText('学生'),{target:{value:''}});
 fireEvent.click(screen.getByRole('button',{name:'回查任务'}));
 await waitFor(()=>expect(calls.some(c=>c.url.endsWith('/tasks/t1'))).toBe(true));
 expect(screen.queryByRole('button',{name:'确认执行'})).toBeNull();
});
it('loads the selected student profile for direct editing',async()=>{
 setup({...base,action:'student.edit'}); await screen.findByLabelText('学生');
 fireEvent.change(screen.getByLabelText('学生'),{target:{value:'s1'}});
 expect((screen.getByLabelText('姓名') as HTMLInputElement).value).toBe('合成甲');
 expect((screen.getByLabelText('学号') as HTMLInputElement).value).toBe('20990001');
 expect((screen.getByLabelText('默认应交') as HTMLInputElement).checked).toBe(true);
});
it('allows a failed task to continue with corrected parameters',async()=>{
 setup({...base,status:'failed',error:'执行失败'}); await screen.findByText('失败');
 expect(screen.getByRole('button',{name:'生成确认卡'})).toBeDefined();
});
it('only asks for attendance fields needed by the selected mode',async()=>{
 setup({...base,action:'attendance.create',params:{mode:'manual'}});
 await screen.findByLabelText('签到方式');
 expect(screen.queryByLabelText('开放时间')).toBeNull(); expect(screen.queryByLabelText('中心纬度')).toBeNull();
 fireEvent.change(screen.getByLabelText('签到方式'),{target:{value:'code'}});
 expect(screen.getByLabelText('开放时间')).toBeDefined(); expect(screen.queryByLabelText('中心纬度')).toBeNull();
 fireEvent.change(screen.getByLabelText('签到方式'),{target:{value:'geolocation'}});
 expect(screen.getByLabelText('中心纬度')).toBeDefined();
});
it('presents query facts as readable tables rather than internal JSON',async()=>{
 setup({...base,status:'succeeded',action:'query',result:{summary:'应交3份，真实提交1份',assignments:[{code:'A1',date:'2026-10-16',kind:'作业',status:'published',expected:3,submitted:1}],attendance:[],historicalLedger:[],note:'历史台账单独统计'}});
 await screen.findByText('应交3份，真实提交1份');
 expect(screen.getByRole('table',{name:'任务提交'})).toBeDefined();
 expect(screen.queryByText(/"assignments"/)).toBeNull();
});
it('includes visible unchecked defaults when preparing a new student',async()=>{
 setup({...base,action:'student.create'}); await screen.findByLabelText('姓名');
 fireEvent.change(screen.getByLabelText('姓名'),{target:{value:'合成乙'}});
 fireEvent.change(screen.getByLabelText('学号'),{target:{value:'20990002'}});
 fireEvent.click(screen.getByRole('button',{name:'生成确认卡'}));
 await waitFor(()=>expect(calls.find(c=>c.url.endsWith('/prepare'))?.body.params).toMatchObject({gender:'unspecified',isGroupLeader:false,defaultAssignmentExpected:true,examPreparation:false,inCompletionLedger:false,nonSubmissionReason:null,ledgerBlankFrom:null}));
});
