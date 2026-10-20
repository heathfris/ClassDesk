import { dateOnly } from "./business";
import { shanghaiToday } from "./temporal";
const number = (value: string) => /^\d+$/.test(value) ? Number(value) : value.includes("十") ? (value[0] === "十" ? 1 : "零一二三四五六七八九".indexOf(value[0])) * 10 + (value.at(-1) === "十" ? 0 : "零一二三四五六七八九".indexOf(value.at(-1)!)) : "零一二三四五六七八九".indexOf(value);
export function workflowInstant(value: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:\.\d{3})?(?:Z|[+-]\d{2}:[0-5]\d)$/.test(value) || !Number.isFinite(Date.parse(value))) return undefined;
  try { dateOnly(value.slice(0, 10)); } catch { return undefined; }
  return new Date(value).toISOString();
}
export function workflowDue(text: string, today = shanghaiToday()): string | undefined {
  const instant = text.match(/\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})?/);
  if (instant) {
    if (/(?:[01]?\d|2[0-3]):[0-5]\d|[\d零一二三四五六七八九十]+点/.test(text.replace(instant[0], ""))) return undefined;
    return workflowInstant(instant[0]);
  }
  // A time window is not a deadline. Do not select its first endpoint.
  if (/(?:[\d零一二三四五六七八九十]+(?::\d{2}|点)?\s*[-—~～至到]\s*[\d零一二三四五六七八九十]+(?::\d{2}|点))/.test(text.replace(/\d{4}-\d{2}-\d{2}/g, ""))) return undefined;
  const clocks = text.replace(/[+-]\d{2}:\d{2}/g, "").match(/(?:[01]?\d|2[0-3]):[0-5]\d|(?:晚上|下午|上午|早上)?[\d零一二三四五六七八九十]+点(?:[\d零一二三四五六七八九十]+分|半)?/g);
  if (new Set(clocks).size > 1) return undefined;
  const clock = text.match(/([01]?\d|2[0-3]):([0-5]\d)/);
  const spoken = text.match(/(晚上|下午|上午|早上)?([\d零一二三四五六七八九十]+)点(?:([\d零一二三四五六七八九十]+)分|(半))?/);
  if (!clock && !spoken) return undefined;
  let hour = clock ? Number(clock[1]) : number(spoken![2]), minute = clock ? Number(clock[2]) : spoken![4] ? 30 : spoken![3] ? number(spoken![3]) : 0;
  if (!clock && /晚上|下午/.test(spoken![1] ?? "") && hour < 12) hour += 12;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return undefined;
  let date = text.match(/\d{4}-\d{2}-\d{2}/)?.[0];
  const relative = text.match(/今天|明天|后天/);
  if (!date && relative) date = new Date(Date.parse(today) + ({ 今天: 0, 明天: 1, 后天: 2 }[relative[0] as "今天" | "明天" | "后天"]) * 86400000).toISOString().slice(0, 10);
  if (!date) {
    const weekday = text.match(/(下周|本周|周|星期)([一二三四五六日天])/);
    if (weekday) {
      const current = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7, target = "一二三四五六日".indexOf(weekday[2].replace("天", "日"));
      const offset = target - current + (weekday[1] === "下周" ? 7 : 0);
      if (offset < 0 && weekday[1] !== "本周") return undefined; // An unqualified past weekday needs a date card.
      date = new Date(Date.parse(today) + offset * 86400000).toISOString().slice(0, 10);
    }
  }
  if (!date) return undefined;
  dateOnly(date);
  return new Date(`${date}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00+08:00`).toISOString();
}
