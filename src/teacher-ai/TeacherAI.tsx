import { useEffect, useRef, useState } from 'react';
import Result from './Result';
import DailyWork from './DailyWork';

type Task = { id:string; status:string; action:string|null; params:Record<string,unknown>; missing:string[]; revision:number; confirmation?:{token:string;digest:string;expiresAt:string;summary:string;impact:string}; result?:unknown; error?:string; modelCalls:number;tokens:number;activeMs:number };
type Student = {id:string;name:string;studentNumber:string;groupNumber:number;isActive:boolean;gender?:string;attendanceOrder?:number;isGroupLeader?:boolean;defaultAssignmentExpected?:boolean;examPreparation?:boolean;nonSubmissionReason?:string|null;inCompletionLedger?:boolean;ledgerBlankFrom?:string|null};
type Assignment = {id:string;title:string;dueAt:string;status:string};
export type Options = {students:Student[];assignments:Assignment[]};
type Field = {key:string;label:string;type?:string;choices?:string[]};
const field = (key:string,label:string,type='text',choices?:string[]):Field=>({key,label,type,choices});
const studentFields = [field('name','姓名'),field('studentNumber','学号'),field('gender','性别','select',['male','female','unspecified']),field('groupNumber','组别','number'),field('isGroupLeader','组长','checkbox'),field('defaultAssignmentExpected','默认应交','checkbox'),field('examPreparation','考公考研','checkbox'),field('nonSubmissionReason','不应交原因','select',['','exam_preparation','long_term_leave','other']),field('attendanceOrder','考勤顺序','number'),field('inCompletionLedger','纳入完成率台账','checkbox'),field('ledgerBlankFrom','台账留白起始日期','date')];
const schemas:Record<string,Field[]> = {
 query:[field('from','开始日期','date'),field('to','结束日期','date')],
 'attendance.create':[field('date','考勤日期','date'),field('period','时段','select',['morning','afternoon']),field('mode','签到方式','select',['manual','code','geolocation']),field('opensAt','开放时间','datetime-local'),field('closesAt','关闭时间','datetime-local'),field('centerLatitude','中心纬度','number'),field('centerLongitude','中心经度','number'),field('centerLabel','地点')],
 'student.create':studentFields,'student.edit':[field('studentId','学生','student'),...studentFields],
 'student.disable':[field('studentId','学生','student')], 'student.enable':[field('studentId','学生','student')], 'student.reset_password':[field('studentId','学生','student')],
 'assignment.create':[field('title','任务标题'),field('assignedOn','布置日期','date'),field('kind','任务类型','select',['练习','作业','测试']),field('dueAt','截止时间','datetime-local'),field('note','备注'),field('targetStudentIds','应交学生','students')],
 'assignment.publish':[field('assignmentId','任务','assignment')], 'assignment.reschedule':[field('assignmentId','任务','assignment'),field('dueAt','新截止时间','datetime-local')],
};
const titles:Record<string,string>={query:'查询分析','attendance.create':'创建考勤','student.create':'新增学生','student.edit':'编辑学生','student.disable':'停用学生','student.enable':'恢复学生','student.reset_password':'重置密码','assignment.create':'创建任务草稿','assignment.publish':'发布任务','assignment.reschedule':'修改截止时间'};
const statuses:Record<string,string>={planning:'规划中',needs_input:'待补充',awaiting_confirmation:'待确认',executing:'执行中',succeeded:'已完成',failed:'失败',cancelled:'已取消',uncertain:'待回查'};
const labels:Record<string,string>={male:'男',female:'女',unspecified:'未填写',morning:'上午',afternoon:'下午',manual:'手动点名',code:'考勤码',geolocation:'定位',exam_preparation:'考公考研',long_term_leave:'长期请假',other:'其他'};
export function shanghaiInput(value:unknown) { if(!value)return ''; const date=new Date(String(value)); return Number.isNaN(date.getTime())?'':new Date(date.getTime()+8*3600000).toISOString().slice(0,16); }
export function shanghaiISO(value:string) { return value ? `${value}:00+08:00` : ''; }
export function ShanghaiDateTimeInput({ value, onChange, disabled }: { value: unknown; onChange: (value: string) => void; disabled?: boolean }) {
 return <input disabled={disabled} type="datetime-local" value={shanghaiInput(value)} onChange={event=>onChange(shanghaiISO(event.target.value))}/>;
}
export function ConfirmationCard({ confirmation, busy, onConfirm }: { confirmation: { summary: string; impact: string; expiresAt: string }; busy: boolean; onConfirm: () => void }) {
 return <div className="teacher-ai-confirmation"><h4>执行前确认</h4><p>{confirmation.summary}</p><p>{confirmation.impact}</p><p className="muted">有效至 {new Date(confirmation.expiresAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}</p><button type="button" className="primary" disabled={busy} onClick={onConfirm}>确认执行</button></div>;
}
async function api<T>(path:string,body?:unknown):Promise<T> { const response=await fetch(`/api/teacher-ai${path}`,body===undefined?undefined:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}); const data=await response.json(); if(!response.ok)throw new Error(data.error||'请求失败'); return data as T; }
const defaults=(action:string|null):Record<string,unknown>=>action==='student.create'||action==='student.edit'?{gender:'unspecified',isGroupLeader:false,defaultAssignmentExpected:true,examPreparation:false,inCompletionLedger:false,nonSubmissionReason:null,ledgerBlankFrom:null}:{};


export function ParameterFields({action, params, options, busy, change}: {action:string;params:Record<string,unknown>;options:Options;busy:boolean;change:(key:string,value:unknown)=>void}) { return ( <div className="teacher-ai-fields">{(schemas[action]||[]).filter(item=>action!=='attendance.create'||(!['opensAt','closesAt'].includes(item.key)||['code','geolocation'].includes(String(params.mode)))&&(!['centerLatitude','centerLongitude','centerLabel'].includes(item.key)||params.mode==='geolocation')).map(item=><label key={item.key}>{item.label}
 {['select','student','assignment','students'].includes(item.type||'')?<select disabled={busy} multiple={item.type==='students'} value={item.type==='students'? (Array.isArray(params[item.key])?params[item.key] as string[]:[]):String(params[item.key]??'')} onChange={event=>change(item.key,item.type==='students'?Array.from(event.target.selectedOptions,option=>option.value):item.key==='nonSubmissionReason'?(event.target.value||null):event.target.value)}>
 {item.type!=='students'&&<option value="">请选择</option>}
 {item.type==='student'||item.type==='students'?options.students.map(person=><option key={person.id} value={person.id}>{person.name} · {person.studentNumber} · {person.groupNumber}组{person.isActive?'':' · 已停用'}</option>):item.type==='assignment'?options.assignments.map(assignment=><option key={assignment.id} value={assignment.id}>{assignment.title}</option>):item.choices?.filter(Boolean).map(choice=><option key={choice} value={choice}>{labels[choice]||choice}</option>)}
 </select>:item.type==='datetime-local'?<ShanghaiDateTimeInput disabled={busy} value={params[item.key]} onChange={value=>change(item.key,value)}/>:<input disabled={busy} type={item.type} step={item.type==='number'?'any':undefined} checked={item.type==='checkbox'?!!params[item.key]:undefined} value={item.type==='checkbox'?undefined:item.type==='datetime-local'?shanghaiInput(params[item.key]):String(params[item.key]??'')} onChange={event=>change(item.key,item.type==='checkbox'?event.target.checked:item.type==='number'?event.target.value===''?'':Number(event.target.value):item.type==='datetime-local'?shanghaiISO(event.target.value):item.key==='ledgerBlankFrom'?(event.target.value||null):event.target.value)}/>}
 </label>)}</div> ); }

export default function TeacherAI() {
 const [dailyOpen,setDailyOpen]=useState(false);
 const invalidated=useRef(new Set<string>());
 const [capability,setCapability]=useState<{enabled:boolean;modelAvailable:boolean}|null>(null);
 const [tasks,setTasks]=useState<Task[]>([]),[task,setTask]=useState<Task|null>(null);
 const [options,setOptions]=useState<Options>({students:[],assignments:[]});
 const [params,setParams]=useState<Record<string,unknown>>({}),[action,setAction]=useState('query');
 const [now,setNow]=useState(Date.now());
 useEffect(()=>{const timer=window.setInterval(()=>setNow(Date.now()),1000);return()=>window.clearInterval(timer);},[]);
 const [message,setMessage]=useState(''),[dirty,setDirty]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const restore=(next:Task)=>{setTask(next);setParams({...defaults(next.action),...next.params});setAction(next.action||'query');setDirty(invalidated.current.has(`${next.id}:${next.revision}`));setTasks(previous=>[next,...previous.filter(item=>item.id!==next.id)]);};
 useEffect(()=>{let active=true; void (async()=>{try { const cap=await api<{enabled:boolean;modelAvailable:boolean}>('/capability'); if(!active)return;setCapability(cap);if(!cap.enabled)return;const [history,picks]=await Promise.all([api<{tasks:Task[]}>('/tasks'),api<Options>('/options')]);if(!active)return;setOptions(picks);setTasks(history.tasks);if(history.tasks[0])restore(history.tasks[0]);}catch(cause){if(active)setError(cause instanceof Error?cause.message:'加载失败');}})();return()=>{active=false};},[]);
 const redact=(value:unknown):string=>{let text=JSON.stringify(value, (key,item)=>/password|token|digest|studentNumber|studentName|^name$/i.test(key)?undefined:item,2)||'';for(const person of options.students)for(const secret of [person.name,person.studentNumber])if(secret)text=text.split(secret).join('[学生资料]'); for(const key of ['name','studentNumber']) {const secret=params[key];if(typeof secret==='string'&&secret)text=text.split(secret).join('[学生资料]');}return text;};
 const invalidate=()=>{if(task)invalidated.current.add(`${task.id}:${task.revision}`);setDirty(true);};
 const change=(key:string,value:unknown)=>{
  if(key==='studentId'&&action==='student.edit'){
   const student=options.students.find(item=>item.id===value);
   if(student){const {id: _id,isActive: _active,...profile}=student;setParams({...profile,studentId:value});}else setParams({studentId:value});
  }else setParams(previous=>({...previous,[key]:value}));
  invalidate();
 };
 const run=async(path:string,body?:unknown)=>{setBusy(true);setError('');try{const result=await api<{task:Task}>(path,body);restore(result.task);if(result.task.status==='succeeded')setOptions(await api<Options>('/options'));}catch(cause){setError(cause instanceof Error?cause.message:'请求失败');if(body!==undefined&&task){setDirty(true);try{const result=await api<{task:Task}>(`/tasks/${encodeURIComponent(task.id)}`);restore(result.task);}catch{setError('执行状态未知，请先回查任务，再决定下一步。');}}else if(body!==undefined){try{const history=await api<{tasks:Task[]}>('/tasks');setTasks(history.tasks);if(history.tasks[0])restore(history.tasks[0]);}catch{setError('任务状态未知，请刷新页面回查后继续。');}}}finally{setBusy(false);}};
 const activeTask=task&&!['succeeded','failed','cancelled'].includes(task.status);
 const canEdit=task&&['needs_input','awaiting_confirmation','failed','uncertain'].includes(task.status);
 const validSelection=!(schemas[action]||[]).some(item=>['student','assignment'].includes(item.type||'')&&!params[item.key]);
 const confirmation=task?.status==='awaiting_confirmation'&&!dirty&&task.confirmation&&Date.parse(task.confirmation.expiresAt)>now?task.confirmation:null;
 return <section className="teacher-ai" aria-label="教师 AI 助理">
 <div className="teacher-ai-heading"><div><h2>教师 AI 助理</h2><p>描述班务需求，核对参数后执行。所有日期与时间按北京时间（Asia/Shanghai）。</p></div></div>
 {error&&<p role="alert" className="error">{redact(error).replace(/^"|"$/g,'')}</p>}
 {!capability ? <p>正在检查可用性…</p>:!capability.enabled?<p>当前账号未启用教师 AI 助理。</p>:<>
 {!capability.modelAvailable&&<p className="teacher-ai-notice">模型待实连：尚未配置可用服务，普通班务功能不受影响。</p>}
 <button type="button" aria-expanded={dailyOpen} onClick={()=>setDailyOpen(!dailyOpen)}>{dailyOpen?'收起连续办事':'连续办事与时间线'}</button>
 {dailyOpen&&<DailyWork modelAvailable={capability.modelAvailable}/>}
 <form className="teacher-ai-prompt" onSubmit={event=>{event.preventDefault();if(message.trim()){void run('/tasks',{message:message.trim()});setMessage('');}}}>
 <label>班务需求<textarea value={message} onChange={event=>setMessage(event.target.value)} placeholder="例如：查询本周作业完成情况" rows={3}/></label>
 <button className="primary" disabled={busy||!!activeTask||!capability.modelAvailable||!message.trim()}>开始规划</button>
 </form>
 {tasks.length>0&&<label>恢复历史任务<select value={task?.id||''} disabled={busy} onChange={event=>void run(`/tasks/${encodeURIComponent(event.target.value)}`)}>{tasks.map(item=><option key={item.id} value={item.id}>{titles[item.action||'']||'班务任务'} · {statuses[item.status]||item.status} · {item.id}</option>)}</select></label>}
 {task&&<article className="teacher-ai-task"><div className="teacher-ai-heading"><h3>{titles[task.action||'']||'班务任务'}</h3><span role="status">{statuses[task.status]||task.status}</span></div>
 <p className="muted">模型调用 {task.modelCalls}/8 · Token {task.tokens} · 主动耗时 {(task.activeMs/1000).toFixed(1)} 秒</p>
 <div className="teacher-ai-actions"><button type="button" disabled={busy} onClick={()=>void run(`/tasks/${encodeURIComponent(task.id)}`)}>回查任务</button>{activeTask&&<button type="button" disabled={busy} onClick={()=>void run(`/tasks/${encodeURIComponent(task.id)}/cancel`,{})}>取消任务</button>}</div>
 {canEdit&&<form className="teacher-ai-editor" onSubmit={event=>{event.preventDefault();void run(`/tasks/${encodeURIComponent(task.id)}/prepare`,{action,params});}}>
 <label>操作<select value={action} disabled={busy} onChange={event=>{setAction(event.target.value);setParams(defaults(event.target.value));invalidate();}}>{Object.entries(titles).map(([key,title])=><option key={key} value={key}>{title}</option>)}</select></label>
 <ParameterFields action={action} params={params} options={options} busy={busy} change={change}/>
 {task.missing.length>0&&<p className="muted">请核对并补齐表单参数。</p>}
 {dirty&&<p className="teacher-ai-notice">参数已更改，原确认已失效，请重新生成确认卡。</p>}
 <button className="primary" disabled={busy||!validSelection}>生成确认卡</button></form>}
 {confirmation&&<ConfirmationCard confirmation={{...confirmation,summary:redact(confirmation.summary).replace(/^"|"$/g,''),impact:redact(confirmation.impact).replace(/^"|"$/g,'')}} busy={busy} onConfirm={()=>void run(`/tasks/${encodeURIComponent(task.id)}/confirm`,{revision:task.revision,token:confirmation.token,digest:confirmation.digest})}/>}
 {task.status==='awaiting_confirmation'&&!confirmation&&!dirty&&<p>确认卡已过期，请重新生成。</p>}
 {task.status==='uncertain'&&<p className="teacher-ai-notice">结果待核实，请先回查任务。不要重新发起相同操作。</p>}
 {task.error&&<p role="alert">{redact(task.error).replace(/^"|"$/g,'')}</p>}
 {task.result!==undefined&&<div className="teacher-ai-result"><h4>执行结果</h4><Result value={JSON.parse(redact(task.result)||'{}')} actionLabel={titles[task.action||'']||'操作'}/></div>}
 </article>}
 </>}
 </section>;
}
