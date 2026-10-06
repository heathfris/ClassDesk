import type ExcelJS from "exceljs";

export type AttendanceExportData = {
  sessions: { id: string; date: string; period: "morning" | "afternoon" }[];
  records: { sessionId: string; studentNumber: string; status: "present" | "absent" | "leave"; excluded: boolean }[];
};

function dateLabel(date: string) {
  const [, month, day] = date.split("-");
  return `${Number(month)}.${Number(day)}`;
}

export async function buildAttendanceWorkbook(template: ArrayBuffer | ExcelJS.Buffer, templateName: string, data: AttendanceExportData) {
  if (!data.sessions.length) throw new Error("所选范围没有考勤场次");
  const { default: Excel } = await import("exceljs");
  const workbook = new Excel.Workbook();
  await workbook.xlsx.load(template as ExcelJS.Buffer);
  const sheet = workbook.worksheets[0];
  if (!sheet || !sheet.getCell("B1").text.includes("学号") && !sheet.getCell("B3").value) throw new Error("请选择提供的班级考勤 Excel 模板");
  const dates = [...new Set(data.sessions.map((item) => item.date))].sort();
  if (dates.length > 8190) throw new Error("记录过多，请缩小导出日期范围");
  const sessions = new Map(data.sessions.map((item) => [`${item.date}:${item.period}`, item.id]));
  const records = new Map(data.records.map((item) => [`${item.sessionId}:${item.studentNumber}`, item]));
  const lastColumn = Math.max(sheet.columnCount, 4 + dates.length * 2);
  const excludedNumbers: string[] = [];
  const recordNumbers = new Set(data.records.map((record) => record.studentNumber));
  let matchingStudents = 0;
  for (let row = 3; row <= sheet.rowCount; row++) {
    if (sheet.getCell(row, 2).type === Excel.ValueType.Merge || sheet.getCell(row, 3).type === Excel.ValueType.Merge) continue;
    const number = sheet.getCell(row, 2).text.trim();
    if (!number || !sheet.getCell(row, 3).text.trim()) continue;
    if (recordNumbers.has(number)) matchingStudents++;
    const fill = sheet.getCell(row, 3).fill;
    const excluded = fill?.type === "pattern" && fill.fgColor?.argb?.slice(-6).toUpperCase() === "FFFF00";
    if (excluded) excludedNumbers.push(number);
    for (let col = 5; col <= lastColumn; col++) sheet.getCell(row, col).value = null;
    if (excluded) continue;
    dates.forEach((date, index) => (["morning", "afternoon"] as const).forEach((period, half) => {
      const session = sessions.get(`${date}:${period}`);
      const record = session ? records.get(`${session}:${number}`) : undefined;
      const cell = sheet.getCell(row, 5 + index * 2 + half);
      if (index >= 5) cell.style = structuredClone(sheet.getCell(row, 5 + half).style);
      if (!session) cell.value = "null";
      else if (record && !record.excluded) cell.value = record.status === "absent" ? "未到" : record.status === "leave" ? "请假" : null;
    }));
  }
  if (!matchingStudents && data.records.length) throw new Error("模板学号与考勤记录不匹配，请选择对应班级的模板");
  if (lastColumn > 14) {
    for (const merge of [...(sheet.model.merges ?? [])]) {
      const divider = /^A(\d+):N\1$/.exec(merge);
      if (divider) { sheet.unMergeCells(merge); sheet.mergeCells(Number(divider[1]), 1, Number(divider[1]), lastColumn); }
    }
    if (sheet.pageSetup.printArea) sheet.pageSetup.printArea = sheet.pageSetup.printArea.replace(/:\$?[A-Z]+\$?(\d+)$/, `:${sheet.getColumn(lastColumn).letter}$1`);
  }
  for (let col = 5; col <= lastColumn; col += 2) {
    sheet.unMergeCells(1, col, 1, col + 1);
    sheet.mergeCells(1, col, 1, col + 1);
    sheet.getCell(1, col).value = dates[(col - 5) / 2] ? dateLabel(dates[(col - 5) / 2]) : null;
    sheet.getCell(2, col).value = "上午"; sheet.getCell(2, col + 1).value = "下午";
    if (col > 14) for (let half = 0; half < 2; half++) {
      sheet.getColumn(col + half).width = sheet.getColumn(5 + half).width;
      sheet.getCell(1, col + half).style = structuredClone(sheet.getCell(1, 5 + half).style);
      sheet.getCell(2, col + half).style = structuredClone(sheet.getCell(2, 5 + half).style);
    }
  }
  const base = templateName.replace(/\s*\([^)]*\)\s*(?=\.xlsx$)/i, "").replace(/\.xlsx$/i, "").trim();
  const range = dates.length === 1 ? dateLabel(dates[0]) : `${dateLabel(dates[0])}-${dateLabel(dates.at(-1)!)}`;
  return { buffer: await workbook.xlsx.writeBuffer(), filename: `${base}(${range}).xlsx`, excludedNumbers };
}
