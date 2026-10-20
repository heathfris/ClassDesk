import { useEffect, useRef, useState } from 'react';
import UnifiedTeacherAI from './UnifiedTeacherAI';
import './copilot.css';

export type PageCandidate = { page: 'assignment' | 'attendance'; candidateId?: string; displayLabel?: string; filters?: { from: string; to: string; period?: 'morning' | 'afternoon' }; clientContextVersion: number };
export default function CopilotHost({ view, candidate, open, onOpen }: { view: string; candidate: PageCandidate | null; open: boolean; onOpen: (value: boolean) => void }) {
  const full = view === 'teacherAI', available = full || view === 'tasks' || view === 'attendance';
  const [visited, setVisited] = useState(false);
  const panel = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null);
  const visible = available && (full || open);
  useEffect(() => { if (visible) { setVisited(true); panel.current?.focus(); } }, [visible]);
  useEffect(() => {
    if (!visible || full) return;
    const previous = document.activeElement;
    function keyboard(event: KeyboardEvent) {
      if (event.key === 'Escape') { onOpen(false); return; }
      if (event.key !== 'Tab' || !matchMedia('(max-width: 700px)').matches) return;
      const elements = [...(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary') ?? [])].filter(element => element.getClientRects().length);
      const first = elements[0], last = elements.at(-1);
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
    document.addEventListener('keydown', keyboard);
    return () => { document.removeEventListener('keydown', keyboard); if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); else trigger.current?.focus(); };
  }, [visible, full, onOpen]);
  return <>
    {available && !full && <button ref={trigger} className="copilot-trigger" onClick={() => onOpen(true)}>打开班务助理</button>}
    {visible && !full && <button className="copilot-backdrop" aria-label="关闭助理抽屉" onClick={() => onOpen(false)}/>}
    <div ref={panel} tabIndex={-1} hidden={!visible} className={full ? 'copilot-workspace' : 'copilot-panel'} role={full ? undefined : 'dialog'} aria-label="班务助理" aria-modal={!full && visible && matchMedia('(max-width: 700px)').matches ? true : undefined}>
      {!full && <header className="copilot-heading"><span>班务助理</span><button onClick={() => onOpen(false)} aria-label="关闭班务助理">关闭</button></header>}
      {(visited || visible) && <UnifiedTeacherAI embedded={!full} candidate={candidate}/>}
    </div>
  </>;
}
