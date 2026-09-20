import type ExcelJS from "exceljs";

export type LedgerMark = "submitted" | "null";

export interface LedgerColumn {
  studentId: string;
  name: string;
  attendanceOrder: number;
}

export interface LedgerBlock {
  ledgerOn: string;
  marks: { 练习: Record<string, LedgerMark>; 作业: Record<string, LedgerMark> };
}

export interface LedgerSheetData {
  header: string;
  fileName: string;
  columns: LedgerColumn[];
  blocks: LedgerBlock[];
}

const KIND_ROWS = [
  { kind: "练习" as const, label: "课堂练习" },
  { kind: "作业" as const, label: "作业提交" },
];
const COMPLETION_ROW_LABEL = "作业完成";

const MEDIUM: Partial<ExcelJS.Border> = { style: "medium" };
const THIN: Partial<ExcelJS.Border> = { style: "thin" };
const NO_BORDER: Partial<ExcelJS.Border> = {};

function columnLetter(index: number): string {
  let value = index;
  let letters = "";
  while (value > 0) {
    const remainder = (value - 1) % 26;
    letters = String.fromCharCode(65 + remainder) + letters;
    value = Math.floor((value - 1) / 26);
  }
  return letters;
}

function ledgerDateLabel(ledgerOn: string): string {
  const [, month, day] = ledgerOn.split("-");
  return `${Number(month)}月${Number(day)}`;
}

/**
 * 按 `23 数媒春-学术指标作业完成率.xlsx` 模板重建工作表：
 * 每日期 3 行（课堂练习 / 作业提交 / 作业完成），学生列自 C 起，总计 AB、完成率 AC 仅保留表头。
 */
export function buildLedgerWorksheet(workbook: ExcelJS.Workbook, data: LedgerSheetData): ExcelJS.Worksheet {
  const sheet = workbook.addWorksheet("班级作业记录表");
  const studentCount = data.columns.length;
  const firstColumn = 3;
  const lastStudentColumn = firstColumn + studentCount - 1;
  const totalColumn = lastStudentColumn + 1;
  const rateColumn = totalColumn + 1;

  sheet.getCell("A1").value = data.header;
  sheet.mergeCells(`A1:${columnLetter(lastStudentColumn)}1`);
  sheet.getCell("A1").font = { name: "宋体", size: 12, bold: true };
  sheet.getCell("A1").alignment = { horizontal: "left", vertical: "top" };
  sheet.getRow(1).height = 15.6;

  sheet.getCell("A2").value = "序号";
  sheet.mergeCells("A2:B2");
  sheet.getCell("A2").font = { name: "宋体", size: 9, bold: true };
  sheet.getCell("A2").alignment = { horizontal: "right" };
  sheet.getCell("A2").border = { left: MEDIUM, right: MEDIUM, top: MEDIUM, bottom: MEDIUM };

  sheet.mergeCells(`${columnLetter(totalColumn)}2:${columnLetter(rateColumn)}2`);
  sheet.getCell(2, totalColumn).font = { name: "宋体", size: 9, bold: true };
  sheet.getCell(2, rateColumn).font = { name: "宋体", size: 11 };
  sheet.getCell(2, rateColumn).border = { left: NO_BORDER, right: MEDIUM, top: MEDIUM, bottom: MEDIUM };

  sheet.getRow(3).height = 45;
  sheet.getCell("A3").value = "日期";
  sheet.getCell("A3").font = { name: "宋体", size: 12 };
  sheet.getCell("A3").border = { left: MEDIUM, top: MEDIUM, bottom: MEDIUM };
  sheet.getCell("B3").value = "姓名";
  sheet.getCell("B3").font = { name: "宋体", size: 12 };
  sheet.getCell("B3").alignment = { horizontal: "right", vertical: "top" };
  sheet.getCell("B3").border = { right: MEDIUM, top: MEDIUM, bottom: MEDIUM };

  data.columns.forEach((column, index) => {
    const columnIndex = firstColumn + index;
    const orderCell = sheet.getCell(2, columnIndex);
    orderCell.value = column.attendanceOrder;
    orderCell.font = { name: "宋体", size: 9, bold: true };
    orderCell.alignment = { horizontal: "center" };
    orderCell.border = {
      left: index === 0 ? MEDIUM : THIN,
      right: THIN,
      top: MEDIUM,
      bottom: THIN,
    };
    const nameCell = sheet.getCell(3, columnIndex);
    nameCell.value = column.name;
    nameCell.font = { name: "宋体", size: 11, bold: true };
    nameCell.alignment = { vertical: "middle" };
    nameCell.border = {
      left: index === 0 ? MEDIUM : THIN,
      right: THIN,
      top: THIN,
      bottom: MEDIUM,
    };
    sheet.getColumn(columnIndex).width = 3.22;
  });

  sheet.getCell(3, totalColumn).value = "总计";
  sheet.getCell(3, totalColumn).font = { name: "宋体", size: 11, bold: true };
  sheet.getCell(3, totalColumn).border = { left: MEDIUM, right: THIN, top: THIN, bottom: THIN };
  sheet.getCell(3, rateColumn).value = "完成率";
  sheet.getCell(3, rateColumn).font = { name: "宋体", size: 11, bold: true };
  sheet.getCell(3, rateColumn).border = { left: THIN, right: MEDIUM, top: THIN, bottom: THIN };
  sheet.getColumn(totalColumn).width = 4.22;
  sheet.getColumn(rateColumn).width = 6.55;
  sheet.getCell(4, rateColumn).numFmt = "0.0%";

  sheet.getColumn(2).width = 11.66;
  sheet.getColumn(1).width = 8.33;

  let rowIndex = 4;
  for (const block of data.blocks) {
    const startRow = rowIndex;
    for (const { kind, label } of KIND_ROWS) {
      const labelCell = sheet.getCell(rowIndex, 2);
      labelCell.value = label;
      labelCell.font = { name: "宋体", size: 10, bold: true };
      labelCell.border = { left: MEDIUM, right: MEDIUM, top: THIN, bottom: THIN };
      const marks = block.marks[kind];
      data.columns.forEach((column, index) => {
        const cell = sheet.getCell(rowIndex, firstColumn + index);
        const mark = marks[column.studentId];
        if (mark === "submitted") cell.value = "√";
        else if (mark === "null") cell.value = "null";
        else cell.value = null;
        cell.font = { name: "宋体", size: 12 };
        cell.border = {
          left: index === 0 ? NO_BORDER : THIN,
          right: THIN,
          top: THIN,
          bottom: THIN,
        };
      });
      sheet.getCell(rowIndex, totalColumn).border = { left: MEDIUM, right: THIN, top: THIN, bottom: THIN };
      sheet.getCell(rowIndex, rateColumn).border = { left: THIN, right: MEDIUM, top: THIN, bottom: THIN };
      sheet.getRow(rowIndex).height = 15.6;
      rowIndex += 1;
    }

    const completionCell = sheet.getCell(rowIndex, 2);
    completionCell.value = COMPLETION_ROW_LABEL;
    completionCell.font = { name: "宋体", size: 10, bold: true };
    completionCell.border = { left: MEDIUM, right: MEDIUM, top: THIN, bottom: MEDIUM };
    data.columns.forEach((_column, index) => {
      const cell = sheet.getCell(rowIndex, firstColumn + index);
      cell.font = { name: "宋体", size: 12 };
      cell.border = {
        left: index === 0 ? NO_BORDER : THIN,
        right: THIN,
        top: THIN,
        bottom: MEDIUM,
      };
    });
    sheet.getCell(rowIndex, totalColumn).border = { left: MEDIUM, right: THIN, top: THIN, bottom: MEDIUM };
    sheet.getCell(rowIndex, rateColumn).border = { left: THIN, right: MEDIUM, top: THIN, bottom: MEDIUM };
    sheet.getRow(rowIndex).height = 16.2;

    const dateCell = sheet.getCell(startRow, 1);
    dateCell.value = ledgerDateLabel(block.ledgerOn);
    dateCell.font = { name: "宋体", size: 12 };
    dateCell.alignment = { horizontal: "center", vertical: "middle" };
    dateCell.border = { left: MEDIUM, top: THIN, bottom: THIN };
    sheet.mergeCells(startRow, 1, startRow + 2, 1);

    rowIndex += 1;
  }

  sheet.views = [{ state: "frozen", ySplit: 3 }];
  return sheet;
}

export async function buildLedgerWorkbook(data: LedgerSheetData): Promise<ArrayBuffer> {
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  buildLedgerWorksheet(workbook, data);
  return await workbook.xlsx.writeBuffer() as ArrayBuffer;
}
