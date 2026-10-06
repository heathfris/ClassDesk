import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useCardReflection } from "./useCardReflection";

export default function FeedbackDialog({ name, role, page, onClose }: { name: string; role: string; page: string; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const { cardRef, moveCard, resetCard } = useCardReflection();
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const dialog = dialogRef.current!;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialog.showModal();
    return () => { dialog.close(); document.body.style.overflow = previous; };
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (submitting || !description.trim()) return;
    setSubmitting(true); setError("");
    try {
      const response = await fetch("/api/feedback", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ description: description.trim(), page }) });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "反馈发送失败，请稍后再试");
      setSent(true);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "反馈发送失败，请稍后再试"); }
    finally { setSubmitting(false); }
  }
  return <dialog ref={dialogRef} className="feedback-backdrop" aria-labelledby="feedback-title"
    onCancel={(event) => { event.preventDefault(); if (!submitting) onClose(); }} onClick={(event) => { if (event.target === event.currentTarget && !submitting) onClose(); }}>
    <div className="feedback-stage" onPointerMove={moveCard} onPointerLeave={resetCard} onPointerCancel={resetCard}><section ref={cardRef} className="login-panel feedback-panel">
      <button type="button" className="feedback-close" aria-label="关闭问题反馈" disabled={submitting} onClick={onClose}>×</button>
      <h2 id="feedback-title">问题反馈</h2>
      {sent ? <div className="feedback-success"><p role="status">反馈已发送，谢谢你的帮助。</p><button type="button" className="primary" onClick={onClose}>完成</button></div> : <form onSubmit={submit}>
        <p className="feedback-identity">{name} · {role}</p>
        <label htmlFor="feedback-description">问题描述</label>
        <textarea id="feedback-description" autoFocus disabled={submitting} value={description} onChange={(event) => setDescription(event.target.value)} maxLength={2000} required placeholder="例如：在哪个页面，做了什么操作，出现了什么问题。" />
        <div className="feedback-hint"><span>将附上你的姓名与当前页面，发送给管理员。</span><span>{description.length}/2000</span></div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={submitting || !description.trim()}>{submitting ? "发送中…" : "提交反馈"}</button>
      </form>}
    </section></div>
  </dialog>;
}
