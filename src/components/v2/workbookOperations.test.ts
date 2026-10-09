import { describe, expect, it } from "vitest"
import ExcelJS from "exceljs"
import {
  fillCellRange,
  parseRangeAddress,
  summarizeRange,
  translateFormula,
} from "./workbookOperations"
import { applyEdits, calculateWorkbook } from "./workbookEngine"

describe("Ditto spreadsheet operations", () => {
  it("accepts reversed ranges and rejects addresses outside the supported workbook", () => {
    expect(parseRangeAddress("d6:b2")).toEqual({
      top: 2,
      bottom: 6,
      left: 2,
      right: 4,
    })
    expect(parseRangeAddress("$A$1")).toEqual({
      top: 1,
      bottom: 1,
      left: 1,
      right: 1,
    })
    for (const value of ["A0", "CW1", "A5001", "A:A", "not an address"])
      expect(parseRangeAddress(value)).toBeNull()
  })
  it("moves relative formulas while preserving absolute references, functions and strings", () => {
    expect(
      translateFormula(
        "SUM(A1:B2)+$C3+D$4+$E$5+LOG10(A1)+\"A1\"+'A1 budget'!A1+Sheet1!B2",
        2,
        1
      )
    ).toBe("SUM(B3:C4)+$C5+E$4+$E$5+LOG10(B3)+\"A1\"+'A1 budget'!B3+Sheet1!C4")
    expect(translateFormula("A1", -1, 0)).toBe("#REF!")
  })
  it("fills and recalculates formulas without sharing styles", () => {
    const book = new ExcelJS.Workbook(),
      sheet = book.addWorksheet("Budget")
    sheet.getCell("A1").value = 5
    sheet.getCell("A2").value = 10
    sheet.getCell("B1").value = { formula: "A1*2" }
    sheet.getCell("B1").font = { bold: true }
    fillCellRange(sheet, { top: 1, bottom: 2, left: 2, right: 2 }, "down")
    expect(sheet.getCell("B2").formula).toBe("A2*2")
    expect(calculateWorkbook(book).get("Budget!B2")).toBe(20)
    sheet.getCell("B2").font = { bold: false }
    expect(sheet.getCell("B1").font.bold).toBe(true)
  })
  it("rejects merged fills before modifying cells", () => {
    const book = new ExcelJS.Workbook(),
      sheet = book.addWorksheet("Data")
    sheet.getCell("A1").value = "Keep"
    sheet.mergeCells("A2:B2")
    expect(() =>
      fillCellRange(sheet, { top: 1, bottom: 2, left: 1, right: 2 }, "down")
    ).toThrow()
    expect(sheet.getCell("B1").value).toBeNull()
  })
})

it("validates the whole paste or AI patch before touching any cell", () => {
  const book = new ExcelJS.Workbook(),
    sheet = book.addWorksheet("Data")
  sheet.getCell("A1").value = "Keep"
  sheet.getCell("B1").dataValidation = {
    type: "list",
    formulae: ['"Yes,No"'],
    showErrorMessage: true,
  }
  expect(() =>
    applyEdits(book, [
      { sheet: "Data", address: "A1", value: "Changed" },
      { sheet: "Data", address: "B1", value: "Invalid" },
    ])
  ).toThrow()
  expect(sheet.getCell("A1").value).toBe("Keep")
  applyEdits(book, [{ sheet: "Data", address: "B1", value: "Yes" }])
  expect(sheet.getCell("B1").value).toBe("Yes")
})

it("groups selected records and totals calculated values into a separate summary", () => {
  const book = new ExcelJS.Workbook(),
    sheet = book.addWorksheet("Sales")
  sheet.addRows([
    ["Team", "Revenue"],
    ["A", 10],
    ["B", 20],
    ["A", { formula: "B2*2" }],
  ])
  const summary = summarizeRange(
    book,
    sheet,
    { top: 1, bottom: 4, left: 1, right: 2 },
    calculateWorkbook(book)
  )
  expect(summary.getCell("A2").value).toBe("A")
  expect(summary.getCell("B2").value).toBe(2)
  expect(summary.getCell("C2").value).toBe(30)
  expect(sheet.getCell("B4").formula).toBe("B2*2")
})

it("includes blank group labels and their numeric rows in summaries", () => {
  const book = new ExcelJS.Workbook(),
    sheet = book.addWorksheet("Data")
  sheet.addRows([
    ["Group", "Value"],
    [null, 5],
    ["Other", 7],
    [null, 3],
  ])
  const summary = summarizeRange(
    book,
    sheet,
    { top: 1, bottom: 4, left: 1, right: 2 },
    new Map()
  )
  expect(summary.getRow(2).values).toEqual([undefined, "", 2, 8])
  expect(summary.getRow(3).values).toEqual([undefined, "Other", 1, 7])
})
