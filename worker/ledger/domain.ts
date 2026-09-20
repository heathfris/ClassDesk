import { HttpError } from "../http";

export type LedgerKind = "练习" | "作业";
export type LedgerMark = "submitted" | "null";

export const LEDGER_KINDS: readonly LedgerKind[] = ["练习", "作业"];
export const LEDGER_HEADER_SETTING_KEY = "completion_ledger.header";

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;

/**
 * 截止时刻对应的北京时间日期。物化按布置日期建块，两者比较必须用同一时区日期。
 */
export function beijingDay(value: string): string {
  return new Date(new Date(value).getTime() + BEIJING_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * 只有截止日期不早于布置日期的任务才进入台账。
 * 截止早于布置日期是历史脏数据（例如 9.18 截止、却记作 9.20 布置），不是真实作业。
 */
export function isLedgerEligible(assignedOn: string, dueAt: string): boolean {
  return assignedOn <= beijingDay(dueAt);
}

export interface LedgerStudent {
  studentId: string;
  name: string;
  attendanceOrder: number;
  ledgerBlankFrom: string | null;
}

export interface LedgerSubmissionFact {
  studentId: string;
  assignedOn: string;
  kind: string;
}

export interface LedgerSettings {
  template: string;
  values: {
    className: string;
    timeRange: string;
    teacher: string;
    headTeacher: string;
  };
}

export function isLedgerKind(kind: string): kind is LedgerKind {
  return kind === "练习" || kind === "作业";
}

/**
 * 台账 A 列日期标签，例如 `2026-09-07` → `9月7`。
 */
export function ledgerDateLabel(ledgerOn: string): string {
  const [, month, day] = ledgerOn.split("-");
  return `${Number(month)}月${Number(day)}`;
}

/**
 * 一个格子的标记；空值优先于已交，其余返回 null 表示空白。
 */
export function resolveMark(
  ledgerOn: string,
  kind: LedgerKind,
  student: Pick<LedgerStudent, "studentId" | "ledgerBlankFrom">,
  submissions: readonly LedgerSubmissionFact[],
): LedgerMark | null {
  if (student.ledgerBlankFrom && ledgerOn >= student.ledgerBlankFrom) return "null";
  const submitted = submissions.some((fact) =>
    fact.studentId === student.studentId
    && fact.assignedOn === ledgerOn
    && fact.kind === kind
  );
  return submitted ? "submitted" : null;
}

export function buildBlockMarks(
  students: readonly LedgerStudent[],
  submissions: readonly LedgerSubmissionFact[],
  ledgerOn: string,
  kind: LedgerKind,
): Record<string, LedgerMark> {
  const marks: Record<string, LedgerMark> = {};
  for (const student of students) {
    const mark = resolveMark(ledgerOn, kind, student, submissions);
    if (mark) marks[student.studentId] = mark;
  }
  return marks;
}

export function defaultLedgerSettings(): LedgerSettings {
  return {
    template: "{className} 班             上课时间段：{timeRange}       教员：{teacher}       班主任： {headTeacher}",
    values: {
      className: "23 数媒春",
      timeRange: "08：00-18：00",
      teacher: "",
      headTeacher: "",
    },
  };
}

function readField(source: Record<string, unknown>, key: string, fallback: string): string {
  const value = source[key];
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "string" || value.length > 120) throw new HttpError(400, "台账表头设置无效");
  return value;
}

export function readLedgerSettings(value: unknown): LedgerSettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new HttpError(400, "台账表头设置无效");
  const body = value as Record<string, unknown>;
  const defaults = defaultLedgerSettings();
  const rawValues = body.values;
  if (rawValues !== undefined && (typeof rawValues !== "object" || rawValues === null || Array.isArray(rawValues))) {
    throw new HttpError(400, "台账表头设置无效");
  }
  const values = (rawValues ?? {}) as Record<string, unknown>;
  const template = body.template === undefined || body.template === null
    ? defaults.template
    : typeof body.template === "string" && body.template.trim() && body.template.length <= 200
      ? body.template
      : (() => { throw new HttpError(400, "台账表头设置无效"); })();
  return {
    template,
    values: {
      className: readField(values, "className", defaults.values.className),
      timeRange: readField(values, "timeRange", defaults.values.timeRange),
      teacher: readField(values, "teacher", defaults.values.teacher),
      headTeacher: readField(values, "headTeacher", defaults.values.headTeacher),
    },
  };
}

export function renderLedgerHeader(settings: LedgerSettings): string {
  return settings.template.replace(/\{(\w+)\}/g, (whole, key: string) => {
    const value = (settings.values as Record<string, string>)[key];
    return value === undefined ? whole : value;
  });
}

export function ledgerFilename(className: string): string {
  return `${className}-学术指标作业完成率.xlsx`;
}
