import { useRef, useState } from "react";

export type FeedbackRecord = {
  id: string;
  description: string;
  page: string;
  createdAt: string;
  status: "sending" | "sent" | "failed";
  error?: string | null;
};

export function useFeedback() {
  const [records, setRecords] = useState<FeedbackRecord[]>([]);
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "failed">("idle");
  const [startedAt, setStartedAt] = useState(0);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const inFlight = useRef(false);
  const historyInFlight = useRef(false);

  async function loadHistory() {
    if (historyInFlight.current) return;
    historyInFlight.current = true;
    setHistoryLoading(true); setHistoryError("");
    try {
      const response = await fetch("/api/feedback", { credentials: "same-origin" });
      const body = await response.json() as { records?: FeedbackRecord[]; error?: string };
      if (!response.ok) throw new Error(body.error ?? "读取反馈记录失败");
      setRecords((current) => {
        const merged = new Map((body.records ?? []).map((record) => [record.id, record]));
        for (const record of current) {
          const saved = merged.get(record.id);
          if (!saved || saved.status === "sending") merged.set(record.id, record);
        }
        return [...merged.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 50);
      });
    } catch (reason) { setHistoryError(reason instanceof Error ? reason.message : "读取反馈记录失败"); }
    finally { historyInFlight.current = false; setHistoryLoading(false); }
  }

  async function send(description: string, page: string) {
    if (inFlight.current || !description.trim()) return;
    inFlight.current = true;
    const record: FeedbackRecord = { id: crypto.randomUUID(), description: description.trim(), page, createdAt: new Date().toISOString(), status: "sending" };
    setStartedAt(Date.now()); setStatus("sending");
    setRecords((current) => [record, ...current].slice(0, 50));
    try {
      const response = await fetch("/api/feedback", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: record.id, description: record.description, page }) });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "反馈发送失败，请稍后重试");
      setStatus("sent");
      setRecords((current) => current.map((item) => item.id === record.id ? { ...item, status: "sent" } : item));
    } catch (reason) {
      const error = reason instanceof TypeError ? "网络中断，发送结果待确认，请重新读取反馈记录" : reason instanceof Error ? reason.message : "网络中断，发送结果待确认，请查看反馈记录";
      setStatus("failed");
      setRecords((current) => current.map((item) => item.id === record.id ? { ...item, status: "failed", error } : item));
    } finally { inFlight.current = false; }
  }

  function clearIndicator() { if (!inFlight.current) setStatus("idle"); }
  return { records, status, startedAt, historyLoading, historyError, loadHistory, send, clearIndicator };
}
