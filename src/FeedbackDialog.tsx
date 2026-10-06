import { useEffect, useRef, useState } from "react";
import { useCardReflection } from "./useCardReflection";
import type { FeedbackRecord } from "./useFeedback";

export default function FeedbackDialog({ onClose, onSubmit, sending, records, historyLoading, historyError, onHistory }: {
  onClose: () => void;
  onSubmit: (description: string) => void;
  sending: boolean;
  records: FeedbackRecord[];
  historyLoading: boolean;
  historyError: string;
  onHistory: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const { cardRef, moveCard, resetCard } = useCardReflection();
  const [description, setDescription] = useState("");
  const [view, setView] = useState<"compose" | "history">("compose");
  useEffect(() => {
    const dialog = dialogRef.current!;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialog.showModal();
    return () => { dialog.close(); document.body.style.overflow = previous; };
  }, []);

  return <dialog ref={dialogRef} className="feedback-backdrop" aria-labelledby="feedback-title"
    onCancel={(event) => { event.preventDefault(); onClose(); }} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="feedback-stage" onPointerMove={moveCard} onPointerLeave={resetCard} onPointerCancel={resetCard}><section ref={cardRef} className="login-panel feedback-panel">
      <button type="button" className="feedback-close" aria-label="关闭问题反馈" onClick={onClose}>×</button>
      <h2 id="feedback-title">问题反馈</h2>
      <div className="feedback-tabs" role="tablist" aria-label="反馈功能">
        <button type="button" role="tab" id="feedback-compose-tab" aria-selected={view === "compose"} aria-controls="feedback-compose" onClick={() => setView("compose")}>填写反馈</button>
        <button type="button" role="tab" id="feedback-history-tab" aria-selected={view === "history"} aria-controls="feedback-history" onClick={() => { setView("history"); onHistory(); }}>反馈记录</button>
      </div>
      {view === "compose" ? <form id="feedback-compose" role="tabpanel" aria-labelledby="feedback-compose-tab" onSubmit={(event) => { event.preventDefault(); if (!sending && description.trim()) onSubmit(description.trim()); }}>
        <label htmlFor="feedback-description">问题或优化建议</label>
        <textarea id="feedback-description" autoFocus value={description} onChange={(event) => setDescription(event.target.value)} maxLength={2000} required placeholder="可以描述遇到的问题，也可以告诉我们你希望优化的地方或想增加的功能。" />
        <div className="feedback-hint"><span>{description.length}/2000</span></div>
        {sending && <p className="muted feedback-pending-hint" role="status">上一条反馈正在发送，可以关闭此窗口。</p>}
        <button className="primary" disabled={sending || !description.trim()}>提交反馈</button>
      </form> : <div id="feedback-history" className="feedback-history" role="tabpanel" aria-labelledby="feedback-history-tab">
        <p className="muted">最近 50 条 · 仅自己可见</p>
        {historyLoading && <p className="muted" role="status">正在读取记录…</p>}
        {historyError && <p className="error" role="alert">{historyError}</p>}
        {!historyLoading && !historyError && !records.length && <p className="feedback-history-empty">暂时没有反馈记录。</p>}
        <div className="feedback-history-list">{records.map((record) => {
          const uncertain = record.status === "sending" && Date.now() - Date.parse(record.createdAt) > 120_000;
          return <article key={record.id} className="feedback-record">
            <header><time dateTime={record.createdAt}>{new Date(record.createdAt).toLocaleString("zh-CN", { hour12: false })}</time><span className={`feedback-record-state ${record.status}`}>{record.status === "sent" ? "已发送" : record.status === "failed" ? "发送失败" : uncertain ? "结果待确认" : "发送中"}</span></header>
            <p>{record.description}</p>
            {record.status === "failed" && <><small>{record.error || "发送失败，请稍后重试"}</small><button type="button" className="text-button" onClick={() => { setDescription(record.description); setView("compose"); }}>重新填写</button></>}
          </article>;
        })}</div>
      </div>}
    </section></div>
  </dialog>;
}
