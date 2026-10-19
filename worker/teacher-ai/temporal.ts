import { dateOnly } from "./business";

export const shanghaiToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date());
const shift = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
function quantity(text: string) {
  if (/^\d+$/.test(text)) return Number(text);
  const digits = "零一二三四五六七八九";
  if (text === "两") return 2;
  const [tens, ones] = text.split("十");
  if (text.includes("十")) return (tens ? digits.indexOf(tens) : 1) * 10 + (ones ? digits.indexOf(ones) : 0);
  return digits.indexOf(text);
}
// Date arithmetic does not replace the sanitized natural-language request.
export function queryRange(text: string, today = shanghaiToday()) {
  const dates = text.match(/\d{4}-\d{2}-\d{2}/g);
  const chinese = [...text.matchAll(/(\d{4})年(\d{1,2})月(\d{1,2})日(?:\s*(?:到|至)\s*(?:(\d{4})年)?(?:(\d{1,2})月)?(\d{1,2})日)?/g)];
  if (chinese.length) {
    // Do not combine mixed or disconnected date descriptions by guessing.
    if (dates?.length || chinese.length !== 1) return undefined;
    const [, year, month, day, toYear, toMonth, toDay] = chinese[0];
    const date = (y: string, m: string, d: string) => dateOnly(`${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`);
    const from = date(year, month, day), to = toDay ? date(toYear ?? year, toMonth ?? month, toDay) : from;
    return from <= to ? { from, to } : undefined;
  }
  if (dates?.length) {
    const from = dateOnly(dates[0]); const to = dateOnly(dates[1] ?? dates[0]);
    return from <= to ? { from, to } : undefined;
  }
  const recent = text.match(/(?:最近|近|过去)([\d零一二三四五六七八九十两]+)(?:个)?(天|日|周|星期)/)
    ?? text.match(/([\d零一二三四五六七八九十两]+)(?:个)?(天|日|周|星期)内/);
  if (recent) {
    const count = quantity(recent[1]) * (["周", "星期"].includes(recent[2]) ? 7 : 1);
    if (count < 1 || count > 3660 || !Number.isInteger(count)) return undefined;
    const to = /不含今天|不包括今天/.test(text) ? shift(today, -1) : today;
    return { from: shift(to, 1 - count), to };
  }
  if (/本周|这周|上周/.test(text)) {
    const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
    const monday = shift(today, -((weekday + 6) % 7));
    return /上周/.test(text) ? { from: shift(monday, -7), to: shift(monday, -1) } : { from: monday, to: today };
  }
  const relative = text.match(/今天|昨天|前天|明天|后天/);
  if (relative) {
    const offset: Record<string, number> = { 今天: 0, 昨天: -1, 前天: -2, 明天: 1, 后天: 2 };
    const day = shift(today, offset[relative[0]]); return { from: day, to: day };
  }
  return undefined;
}

// Bounded attendance filters: undefined inherits, null clears, ask requires a card.
export function attendancePeriod(text: string): "morning" | "afternoon" | "ask" | null | undefined {
  if (!/上午|下午|全部时段|所有时段/.test(text)) return undefined;
  if (/(?:不|不要|别)(?:只|仅)|上午\s*或\s*下午|下午\s*或\s*上午|(?:不看|不要看|排除)(?:全部|所有)时段/.test(text)) return "ask";
  const excluded = new Set<string>();
  const positive = text.replace(/(?:不包括|不包含|不含|不要|不|别|排除)(?:看|查询|查|统计|导出|包括|包含)?\s*(上午|下午)(?:\s*(?:和|与|及|、)\s*(上午|下午))?/g, (_, first: string, second?: string) => {
    excluded.add(first); if (second) excluded.add(second); return "";
  });
  const included = new Set(positive.match(/上午|下午/g) ?? []);
  if (/全部时段|所有时段/.test(positive) || !included.size && excluded.size) { included.add("上午"); included.add("下午"); }
  for (const period of excluded) included.delete(period);
  if (!included.size) return "ask";
  return included.size === 2 ? null : included.has("上午") ? "morning" : "afternoon";
}
