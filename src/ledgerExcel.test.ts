import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";

import { buildLedgerWorkbook, type LedgerSheetData } from "./ledgerExcel";

const data: LedgerSheetData = {
  header: "23 数媒春 班 教员：张老师 班主任： 李老师",
  fileName: "23 数媒春-学术指标作业完成率.xlsx",
  columns: [
    { studentId: "s1", name: "学生甲", attendanceOrder: 1 },
    { studentId: "s2", name: "学生乙", attendanceOrder: 8 },
  ],
  blocks: [
    { ledgerOn: "2026-09-15", marks: { 练习: { s1: "submitted", s2: "null" }, 作业: { s2: "submitted" } } },
    { ledgerOn: "2026-09-18", marks: { 练习: { s1: "submitted" }, 作业: {} } },
  ],
};

async function sheet(): Promise<ExcelJS.Worksheet> {
  const buffer = await buildLedgerWorkbook(data);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  return workbook.getWorksheet("班级作业记录表") as ExcelJS.Worksheet;
}

describe("ledger Excel export", () => {
  it("writes the header into A1 spanning the student columns", async () => {
    const worksheet = await sheet();
    expect(worksheet.getCell("A1").value).toBe(data.header);
    expect(worksheet.getCell("A1").font.name).toBe("宋体");
    expect(worksheet.getCell("A1").font.bold).toBe(true);
  });

  it("writes the roster order and names", async () => {
    const worksheet = await sheet();
    expect(worksheet.getCell("C2").value).toBe(1);
    expect(worksheet.getCell("D2").value).toBe(8);
    expect(worksheet.getCell("C3").value).toBe("学生甲");
    expect(worksheet.getCell("D3").value).toBe("学生乙");
    expect(worksheet.getCell("E3").value).toBe("总计");
    expect(worksheet.getCell("F3").value).toBe("完成率");
  });

  it("lays out three rows per date with ticks and nulls", async () => {
    const worksheet = await sheet();
    expect(worksheet.getCell("A4").value).toBe("9月15");
    expect(worksheet.getCell("B4").value).toBe("课堂练习");
    expect(worksheet.getCell("B5").value).toBe("作业提交");
    expect(worksheet.getCell("B6").value).toBe("作业完成");
    expect(worksheet.getCell("C4").value).toBe("√");
    expect(worksheet.getCell("D4").value).toBe("null");
    expect(worksheet.getCell("D5").value).toBe("√");

    expect(worksheet.getCell("A7").value).toBe("9月18");
    expect(worksheet.getCell("C7").value).toBe("√");
    expect(worksheet.getCell("D7").value).toBeNull();
  });

  it("merges the date cell across its three rows and keeps the completion row empty", async () => {
    const worksheet = await sheet();
    expect(worksheet.getCell("A4").isMerged).toBe(true);
    expect(worksheet.getCell("B6").font.bold).toBe(true);
    expect(worksheet.getCell("C6").value).toBeNull();
  });

  it("leaves the total and completion-rate values unset", async () => {
    const worksheet = await sheet();
    expect(worksheet.getCell("E4").value).toBeNull();
    expect(worksheet.getCell("F4").value).toBeNull();
    expect(worksheet.getCell("F4").numFmt).toBe("0.0%");
  });
});
