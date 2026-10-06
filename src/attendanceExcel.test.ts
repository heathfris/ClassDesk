import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { buildAttendanceWorkbook, buildDefaultAttendanceWorkbook } from "./attendanceExcel";

async function template() {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("考勤模板");
  sheet.mergeCells("E1:F1"); sheet.getCell("E1").value = "9.20";
  sheet.getCell("E2").value = "上午"; sheet.getCell("F2").value = "下午";
  sheet.getCell("B3").value = "20230001"; sheet.getCell("C3").value = "学生甲";
  sheet.getCell("B4").value = "20230002"; sheet.getCell("C4").value = "学生乙";
  sheet.getCell("C4").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFFF00" } };
  sheet.getCell("F3").value = "旧记录"; sheet.getColumn(2).width = 22; sheet.getRow(3).height = 22.05;
  sheet.mergeCells("A6:N6");
  return workbook.xlsx.writeBuffer();
}

describe("attendance template export", () => {
  it("uses existing sessions, preserves template identities and styles, and leaves excluded/unused cells blank", async () => {
    const result = await buildAttendanceWorkbook(await template(), "班级(9.20-9.24) .xlsx", {
      sessions: [{ id: "s1", date: "2026-10-06", period: "morning" }],
      records: [{ sessionId: "s1", studentNumber: "20230001", status: "absent", excluded: false }, { sessionId: "s1", studentNumber: "20230002", status: "absent", excluded: false }],
    });
    expect(result.filename).toBe("班级(10.6).xlsx");
    const reopened = new ExcelJS.Workbook(); await reopened.xlsx.load(result.buffer);
    const sheet = reopened.worksheets[0];
    expect(sheet.getCell("E1").value).toBe("10.6");
    expect(sheet.getCell("E3").value).toBe("未到");
    expect(sheet.getCell("F3").value).toBe("null");
    expect(sheet.getCell("E4").value).toBeNull();
    expect(sheet.getCell("C3").value).toBe("学生甲");
    expect(sheet.getColumn(2).width).toBe(22);
    expect(sheet.getRow(3).height).toBe(22.05);
    expect(sheet.getCell("C4").fill).toEqual(expect.objectContaining({ fgColor: { argb: "FFFFFF00" } }));
  });
  it("extends the template when all records span more than five dates", async () => {
    const sessions = Array.from({ length: 7 }, (_, i) => ({ id: `s${i}`, date: `2026-10-${String(i + 5).padStart(2, "0")}`, period: "morning" as const }));
    const result = await buildAttendanceWorkbook(await template(), "班级.xlsx", { sessions, records: sessions.map(s => ({ sessionId: s.id, studentNumber: "20230001", status: "leave", excluded: false })) });
    const reopened = new ExcelJS.Workbook(); await reopened.xlsx.load(result.buffer);
    expect(result.filename).toBe("班级(10.5-10.11).xlsx");
    expect(reopened.worksheets[0].getCell("Q1").value).toBe("10.11");
    expect(reopened.worksheets[0].getCell("Q3").value).toBe("请假");
    expect(reopened.worksheets[0].getCell("R3").value).toBe("null");
  });
  it("reopens all attendance states with the original blank-present rule and updated exemption heading", async () => {
    const result = await buildDefaultAttendanceWorkbook({
      students: [
        { studentNumber: "20230001", name: "模拟已到", gender: "male", excluded: false },
        { studentNumber: "20230002", name: "模拟未到", gender: "female", excluded: false },
        { studentNumber: "20230003", name: "模拟请假", gender: "male", excluded: false },
        { studentNumber: "20230004", name: "模拟免考勤", gender: "male", excluded: true },
      ],
      sessions: [{ id: "s1", date: "2026-10-06", period: "morning" }],
      records: [
        { sessionId: "s1", studentNumber: "20230001", status: "present", excluded: false },
        { sessionId: "s1", studentNumber: "20230002", status: "absent", excluded: false },
        { sessionId: "s1", studentNumber: "20230003", status: "leave", excluded: false },
      ],
    });
    const reopened = new ExcelJS.Workbook(); await reopened.xlsx.load(result.buffer);
    const sheet = reopened.worksheets[0];
    expect(sheet.getCell("E3").value).toBeNull();
    expect(sheet.getCell("E4").value).toBe("未到");
    expect(sheet.getCell("E5").value).toBe("请假");
    expect(sheet.getCell("F3").value).toBe("null");
    expect(sheet.getCell("A6").value).toBe("*考公考研/长期请假：");
    expect(sheet.getCell("E7").value).toBeNull();
    expect(sheet.getCell("F7").value).toBeNull();
  });

  it("does not export an empty attendance range", async () => {
    await expect(buildAttendanceWorkbook(await template(), "班级.xlsx", { sessions: [], records: [] })).rejects.toThrow("没有考勤场次");
  });
  it("does not put another class's attendance into a real roster template", async () => {
    await expect(buildAttendanceWorkbook(await template(), "班级.xlsx", {
      sessions: [{ id: "s1", date: "2026-10-06", period: "morning" }],
      records: [{ sessionId: "s1", studentNumber: "99990001", status: "present", excluded: false }],
    })).rejects.toThrow("模板学号与考勤记录不匹配");
  });
});
