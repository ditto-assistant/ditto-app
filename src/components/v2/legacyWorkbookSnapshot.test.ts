import { expect, it } from "vitest"
import {
  parseLegacyWorkbook,
  recoverLegacyWorkbook,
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
