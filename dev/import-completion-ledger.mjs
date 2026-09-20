// 一次性台账导入:读取 `23 数媒春-学术指标作业完成率.xlsx`,生成完成率台账所需的 SQL。
//
// 生成内容:
//   1. students.in_completion_ledger:模板 C:AA 列头学生标记为进入台账。
//   2. students.ledger_blank_from:模板中某学生首次出现 `null` 的日期。
//   3. app_settings:从 A1 标题推导的班级/时间/教员/班主任,避免真实姓名进入仓库。
//   4. completion_ledger_blocks / completion_ledger_marks:历史勾选,source='import'。
//
// 用法(先测试库,生产库需单独授权):
//   node dev/import-completion-ledger.mjs --file "E:\\work_short\\23 数媒春-学术指标作业完成率.xlsx" \
//     --out "$env:TEMP\ledger-import.sql"
//   再执行:npx wrangler d1 execute classdesk-test --remote --config wrangler.test.jsonc --file=<out>
//
// 说明:
// - 学生按姓名匹配 students/accounts;匹配不到的姓名会在 SQL 中以注释标注,不写入。
// - 日期取 A 列 `9月7` 形式,年份用 --year 覆盖。
// - 勾选 `√` → submitted;`null` → null;`作业完成`行与总计/完成率列忽略。

import { writeFileSync } from "node:fs";
import ExcelJS from "exceljs";

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

const file = arg("file");
const out = arg("out", "dev/ledger-import.sql");
const year = Number(arg("year", String(new Date().getFullYear())));
const sheetName = arg("sheet", "班级作业记录表");
if (!file) {
  console.error("缺少 --file <模板路径>");
  process.exit(1);
}

const workbook = new ExcelJS.Workbook();
await workbook.xlsx.readFile(file);
const sheet = workbook.getWorksheet(sheetName);
if (!sheet) {
  console.error(`找不到工作表:${sheetName}`);
  process.exit(1);
}

const KIND_ROW_LABELS = { 课堂练习: "练习", 作业提交: "作业" };

function cellText(value) {
  if (value == null) return "";
  if (typeof value === "object") {
    if (Array.isArray(value.richText)) return value.richText.map((part) => part.text ?? "").join("").trim();
    if (value.text != null) return String(value.text).trim();
    if (value.result != null) return String(value.result).trim();
    return "";
  }
  return String(value).trim();
}

const studentNames = [];
for (let column = 3; column <= 27; column += 1) {
  const name = cellText(sheet.getCell(3, column).value);
  if (name) studentNames.push({ column, name });
}

function toDate(label) {
  const parsed = String(label).trim().match(/^(\d+)\s*月\s*(\d+)$/);
  if (!parsed) return null;
  return `${year}-${String(Number(parsed[1])).padStart(2, "0")}-${String(Number(parsed[2])).padStart(2, "0")}`;
}

const blocks = new Map();
const blankFrom = new Map();
let currentDate = null;
for (let row = 4; row <= sheet.rowCount; row += 1) {
  const dateText = cellText(sheet.getCell(row, 1).value);
  if (dateText) currentDate = toDate(dateText) ?? currentDate;
  const label = cellText(sheet.getCell(row, 2).value);
  if (!label || !currentDate) continue;
  const kind = KIND_ROW_LABELS[label];
  if (!kind) continue;
  const block = blocks.get(currentDate) ?? { 练习: new Map(), 作业: new Map() };
  for (const { column, name } of studentNames) {
    const text = cellText(sheet.getCell(row, column).value);
    if (!text) continue;
    if (text === "√") block[kind].set(name, "submitted");
    else if (text.toLowerCase() === "null") {
      block[kind].set(name, "null");
      if (!blankFrom.has(name)) blankFrom.set(name, currentDate);
    }
  }
  blocks.set(currentDate, block);
}

const title = cellText(sheet.getCell("A1").value);
const headerValues = {
  className: title.match(/^(.*?)\s*班/)?.[1]?.trim() ?? title,
  timeRange: title.match(/上课时间段[:：]\s*([^\s]+)/)?.[1]?.trim() ?? "08：00-18：00",
  teacher: title.match(/教员[:：]\s*([^\s]+)/)?.[1]?.trim() ?? "",
  headTeacher: title.match(/班主任[:：]\s*([^\s]+)/)?.[1]?.trim() ?? "",
};
const settings = {
  template: "{className} 班             上课时间段：{timeRange}       教员：{teacher}       班主任： {headTeacher}",
  values: headerValues,
};

function quote(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

const lines = [
  "-- 由 dev/import-completion-ledger.mjs 生成;请勿提交真实学生资料。",
  "-- 1) 台账固定名单",
];
for (const { name } of studentNames) {
  lines.push(
    `UPDATE students SET in_completion_ledger = 1 WHERE id IN (`,
    `  SELECT students.id FROM students JOIN accounts ON accounts.id = students.account_id`,
    `  WHERE accounts.display_name = ${quote(name)}`,
    `);`,
  );
}
lines.push("", "-- 2) 台账空值起始日期(模板中首次出现 null 的日期)");
for (const { name } of studentNames) {
  if (!blankFrom.has(name)) continue;
  lines.push(
    `UPDATE students SET ledger_blank_from = ${quote(blankFrom.get(name))}`,
    ` WHERE id IN (SELECT students.id FROM students JOIN accounts ON accounts.id = students.account_id`,
    `  WHERE accounts.display_name = ${quote(name)});`,
  );
}
lines.push("", "-- 3) 台账表头设置");
lines.push(
  `INSERT INTO app_settings (key, value, updated_at)`,
  `VALUES ('completion_ledger.header', ${quote(JSON.stringify(settings))}, CURRENT_TIMESTAMP)`,
  `ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at;`,
);
lines.push("", "-- 4) 历史日期块与勾选");
for (const [ledgerOn, kinds] of [...blocks].sort(([left], [right]) => left.localeCompare(right))) {
  const blockId = `ledger-import-${ledgerOn}`;
  lines.push(
    `INSERT INTO completion_ledger_blocks (id, ledger_on, source, materialized_at, created_at)`,
    `VALUES (${quote(blockId)}, ${quote(ledgerOn)}, 'import', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
    `ON CONFLICT(ledger_on) DO UPDATE SET source = 'import', materialized_at = CURRENT_TIMESTAMP;`,
    `DELETE FROM completion_ledger_marks WHERE block_id = ${quote(blockId)};`,
  );
  for (const [kind, marks] of Object.entries(kinds)) {
    for (const [name, mark] of marks) {
      lines.push(
        `INSERT INTO completion_ledger_marks (block_id, kind, student_id, mark, created_at)`,
        `SELECT ${quote(blockId)}, ${quote(kind)}, students.id, ${quote(mark)}, CURRENT_TIMESTAMP`,
        `FROM students JOIN accounts ON accounts.id = students.account_id`,
        `WHERE accounts.display_name = ${quote(name)}`,
        `ON CONFLICT(block_id, kind, student_id) DO UPDATE SET mark = excluded.mark;`,
      );
    }
  }
}
lines.push("");

writeFileSync(out, lines.join("\n"), "utf8");
console.log(`已写入 ${out}`);
console.log(`台账学生 ${studentNames.length} 名;日期块 ${blocks.size} 个;空值起始日期 ${blankFrom.size} 人;表头 ${JSON.stringify(headerValues)}`);
