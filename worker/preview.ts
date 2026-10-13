// Fail closed: new APIs need an explicit decision before preview accounts can access them.
const PREVIEW_READ_PATHS = new Set([
  "/api/auth/me", "/api/students", "/api/assignment-options", "/api/assignment-submissions",
  "/api/assignments", "/api/attendance", "/api/completion-ledger", "/api/student-completion",
]);

export function previewRequestAllowed(request: Request): boolean {
  const { pathname } = new URL(request.url);
  if (pathname === "/api/auth/logout" && request.method === "POST") return true;
  return request.method === "GET" && (PREVIEW_READ_PATHS.has(pathname) || /^\/api\/assignments\/[^/]+$/.test(pathname));
}

function maskName(name: string): string {
  const letters = Array.from(name);
  return letters.slice(0, 1).join("") + "*".repeat(Math.max(0, letters.length - 1));
}

function maskStudentNumber(number: string): string {
  return number.slice(0, 4) + "*".repeat(Math.max(0, number.length - 4));
}

interface StudentIdentity { studentId: string; accountId: string; name: string; studentNumber: string; attendanceOrder: number }

export async function previewResponse(response: Response, db: D1Database): Promise<Response> {
  const identities = await db.prepare(`SELECT students.id AS studentId, accounts.id AS accountId,
    accounts.display_name AS name, accounts.student_number AS studentNumber, students.attendance_order AS attendanceOrder
    FROM students JOIN accounts ON accounts.id = students.account_id`).all<StudentIdentity>();
  const snapshots = await db.prepare("SELECT DISTINCT student_name_snapshot AS name FROM assignment_targets").all<{ name: string }>();
  const ids = new Map<string, string>();
  const replacements = new Map<string, string>();
  for (const identity of identities.results) {
    ids.set(identity.studentId, `preview-student-${identity.attendanceOrder}`);
    ids.set(identity.accountId, `preview-account-${identity.attendanceOrder}`);
    if (identity.name) replacements.set(identity.name, maskName(identity.name));
    if (identity.studentNumber) replacements.set(identity.studentNumber, maskStudentNumber(identity.studentNumber));
  }
  for (const { name } of snapshots.results) if (name) replacements.set(name, maskName(name));
  // One pass prevents replacements from being matched and changed again.
  const escaped = [...replacements.keys()].sort((a, b) => b.length - a.length)
    .map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const pattern = escaped.length ? new RegExp(escaped.join("|"), "gu") : null;
  const text = (value: string) => ids.get(value) ?? (pattern ? value.replace(pattern, (match) => replacements.get(match)!) : value);
  function redact(value: unknown, key = ""): unknown {
    if (Array.isArray(value)) return value.map((item) => redact(item, key));
    if (value !== null && typeof value === "object") {
      return Object.fromEntries(Object.entries(value)
        .filter(([name]) => !["checkInCode", "checkin_code"].includes(name))
        .map(([name, item]) => [text(name), redact(item, name)]));
    }
    if (typeof value !== "string") return value;
    if (key === "name" || key === "displayName") return maskName(value);
    if (key === "studentNumber") return maskStudentNumber(value);
    // Notes and filenames can contain identities outside the roster.
    if (["note", "originalFilename", "objectKey"].includes(key)) return value ? "预览模式下隐藏" : value;
    return text(value);
  }
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "private, no-store");
  return Response.json(redact(await response.json()), { status: response.status, headers });
}
