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
