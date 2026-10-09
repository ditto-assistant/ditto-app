import ExcelJS from "exceljs"
import { expect, it } from "vitest"
import {
  parseLegacyWorkbook,
  recoverLegacyWorkbook,
  legacyWorkbookRecoveryWarning,
} from "./legacyWorkbookSnapshot"
it("recovers saved preview cells, formulas, styles and multiple sheets without the engine", () => {
  const snapshot = {
    id: "saved",
    sheetOrder: ["budget", "other"],
    styles: { money: { n: { pattern: "$#,##0.00" }, bl: 1 } },
    sheets: {
      budget: {
        name: "Budget",
        cellData: {
          0: { 0: { v: 2400, s: "money" }, 1: { f: "=A1*2", v: 4800 } },
        },
      },
      other: { name: "Other", cellData: { 0: { 0: { v: "Keep me" } } } },
    },
  }
  const parsed = parseLegacyWorkbook(
    "```univer\n" + JSON.stringify(snapshot) + "\n```"
  )!
  const book = recoverLegacyWorkbook(parsed)
  expect(book.worksheets).toHaveLength(2)
  expect(book.getWorksheet("Budget")!.getCell("A1").value).toBe(2400)
  expect(book.getWorksheet("Budget")!.getCell("A1").font.bold).toBe(true)
  expect(book.getWorksheet("Budget")!.getCell("B1").formula).toBe("A1*2")
  expect(book.getWorksheet("Other")!.getCell("A1").value).toBe("Keep me")
})
it("rejects invalid saved snapshots instead of opening a blank workbook", () => {
  expect(() => parseLegacyWorkbook('```univer\n{"id":"broken"}\n```')).toThrow()
})

it("rejects a null sheets object with the descriptive snapshot error", () => {
  expect(() =>
    parseLegacyWorkbook(
      '```univer\n{"id":"bad","sheetOrder":["one"],"styles":{},"sheets":null}\n```'
    )
  ).toThrow("snapshot is invalid")
})
it.each(["{broken", "null", '{"one":{}}'])(
  "recovers cells read-only when optional validations are malformed: %s",
  (data) => {
    const book = recoverLegacyWorkbook({
      id: "one",
      styles: {},
      sheetOrder: ["one"],
      sheets: {
        one: { name: "Keep", cellData: { 0: { 0: { v: "Recover me" } } } },
      },
      resources: [{ name: "SHEET_DATA_VALIDATION_PLUGIN", data }],
    })
    expect(book.worksheets[0]!.getCell("A1").value).toBe("Recover me")
    expect(legacyWorkbookRecoveryWarning(book)).toContain("view-only")
  }
)

it.each(["[broken", "[1]", '["Yes",null]', 5])(
  "skips a malformed list formula while retaining cells and valid validation: %s",
  async (formula1) => {
    const range = { startRow: 0, endRow: 0, startColumn: 0, endColumn: 0 }
    const book = recoverLegacyWorkbook({
      id: "one",
      styles: {},
      sheetOrder: ["one"],
      sheets: {
        one: { name: "Keep", cellData: { 0: { 0: { v: "Recover me" } } } },
      },
      resources: [
        {
          name: "SHEET_DATA_VALIDATION_PLUGIN",
          data: JSON.stringify({
            one: [
              {
                type: "list",
                formula1,
                ranges: [{ ...range, startColumn: 1, endColumn: 1 }],
              },
              { type: "list", formula1: '["Yes","No"]', ranges: [range] },
            ],
          }),
        },
      ],
    })
    const sheet = book.worksheets[0]
    expect(sheet.getCell("A1").value).toBe("Recover me")
    const reopened = new ExcelJS.Workbook()
    await reopened.xlsx.load(await book.xlsx.writeBuffer())
    expect(
      reopened.worksheets[0].getCell("A1").dataValidation.formulae
    ).toEqual(['"Yes,No"'])
    expect(
      reopened.worksheets[0].getCell("B1").dataValidation?.type
    ).toBeUndefined()
    expect(legacyWorkbookRecoveryWarning(book)).toContain("view-only")
  }
)
it.each(["cellData", "rowData", "columnData"] as const)(
  "skips invalid %s indices while preserving valid neighbors",
  (map) => {
    const sheet = {
      name: "Keep",
      cellData: { "0": { "0": { v: "Keep" } } } as Record<
        string,
        Record<string, { v: string }>
      >,
      rowData: { "0": { h: 33 } } as Record<string, { h: number }>,
      columnData: { "0": { w: 112 } } as Record<string, { w: number }>,
    }
    if (map === "cellData") {
      sheet.cellData.abc = { "0": { v: "Bad" } }
      for (const key of ["abc", "-1", "1.5", "100"])
        sheet.cellData["0"][key] = { v: "Bad" }
      sheet.cellData["5000"] = { "0": { v: "Bad" } }
    } else if (map === "rowData") {
      for (const key of ["abc", "-1", "1.5", "5000"])
        sheet.rowData[key] = { h: 999 }
    } else
      for (const key of ["abc", "-1", "1.5", "100"])
        sheet.columnData[key] = { w: 999 }
    const book = recoverLegacyWorkbook({
      id: "one",
      styles: {},
      sheetOrder: ["one"],
      sheets: { one: sheet },
    })
    const recovered = book.worksheets[0]
    expect(recovered.getCell("A1").value).toBe("Keep")
    expect(recovered.rowCount).toBe(1)
    expect(recovered.columnCount).toBe(1)
    expect(recovered.getRow(1).height).toBeCloseTo(33 / 1.33)
    expect(recovered.getColumn(1).width).toBe(16)
    expect(legacyWorkbookRecoveryWarning(book)).toContain("view-only")
  }
)
it.each(["#808080", "FF808080"])(
  "preserves six/eight digit recovered border color %s",
  (color) => {
    const book = recoverLegacyWorkbook({
      id: "one",
      sheetOrder: ["one"],
      styles: {},
      sheets: {
        one: {
          name: "Keep",
          cellData: {
            0: {
              0: {
                v: "Styled",
                s: { bd: { t: { s: 1, cl: { rgb: color } } } },
              },
            },
          },
        },
      },
    })
    expect(book.worksheets[0].getCell("A1").border.top?.color?.argb).toBe(
      "FF808080"
    )
  }
)
