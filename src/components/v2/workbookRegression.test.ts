import { describe, expect, it } from "vitest"
import ExcelJS from "exceljs"
import {
  applyEdits,
  assertWorkbookSize,
  calculateWorkbook,
  clipboardRange,
  editDimensions,
  newWorkbook,
  parseCellInput,
  parseClipboardGrid,
  parseWorkbookResponse,
  readWorkbook,
  sortCellRange,
  writeWorkbook,
} from "./workbookEngine"
import {
  fillCellRange,
  parseRangeAddress,
  summarizeRange,
  translateFormula,
} from "./workbookOperations"

const range = { top: 1, bottom: 2, left: 1, right: 3 }

describe("formula-fill regressions", () => {
  it("keeps whitespace-separated function names intact", () => {
    expect(translateFormula("LOG10 (A1)+SUM (B1:B2)", 1, 1)).toBe(
      "LOG10 (B2)+SUM (C2:C3)"
    )
  })
  it("preserves sheet names with escaped apostrophes and quoted cell-looking text", () => {
    expect(translateFormula(`'O''Brien A1'!B2&"A1""B2"&$C$3`, 2, 1)).toBe(
      `'O''Brien A1'!C4&"A1""B2"&$C$3`
    )
  })
  it("preserves structured reference names and rejects references outside Excel bounds", () => {
    expect(translateFormula("SUM(Table1[A1])+XFD1048576", 1, 1)).toBe(
      "SUM(Table1[A1])+#REF!"
    )
  })
  it("fills right independently for every selected row", () => {
    const book = newWorkbook(),
      sheet = book.worksheets[0]
    sheet.getCell("A1").value = { formula: "$D1+E$1" }
    sheet.getCell("A2").value = "Second record"
    fillCellRange(sheet, range, "right")
    expect(sheet.getCell("C1").formula).toBe("$D1+G$1")
    expect(sheet.getCell("B2").value).toBe("Second record")
    expect(sheet.getCell("C2").value).toBe("Second record")
  })
  it("does not fill protected sheets or modify their values", async () => {
    const sheet = newWorkbook().worksheets[0]
    sheet.getCell("A1").value = 99
    await sheet.protect("fixture", { spinCount: 1 })
    expect(() => fillCellRange(sheet, range, "down")).toThrow(/protected/)
    expect(sheet.getCell("A2").value).toBeNull()
  })
  it("copies dates and nested styles without aliasing the source", () => {
    const sheet = newWorkbook().worksheets[0]
    sheet.getCell("A1").value = new Date("2026-10-06T00:00:00Z")
    sheet.getCell("A1").font = { color: { argb: "FF123456" } }
    fillCellRange(sheet, { top: 1, bottom: 2, left: 1, right: 1 }, "down")
    expect(sheet.getCell("A2").value).toEqual(sheet.getCell("A1").value)
    expect(sheet.getCell("A2").value).not.toBe(sheet.getCell("A1").value)
    sheet.getCell("A2").font.color!.argb = "FF000000"
    expect(sheet.getCell("A1").font.color!.argb).toBe("FF123456")
  })
})

describe("clipboard and patch data safety", () => {
  it("handles CRLF, empty cells and a final newline", () => {
    expect(
      parseClipboardGrid("1\t\r\n\t3\r\n", "Sheet1", 1, 1).map(
        (edit) => edit.value
      )
    ).toEqual([1, null, null, 3])
  })
  it("rejects incomplete quoted cells and oversized clipboard contents", () => {
    expect(() => parseClipboardGrid('"unfinished', "Sheet1", 1, 1)).toThrow(
      /incomplete/
    )
    expect(() =>
      parseClipboardGrid("x".repeat(1_000_001), "Sheet1", 1, 1)
    ).toThrow(/1 MB/)
  })
  it("preserves explicitly literal formulas and identifiers on clipboard round trips", () => {
    const sheet = newWorkbook().worksheets[0]
    sheet.getCell("A1").value = "=not a formula"
    sheet.getCell("B1").value = "001234"
    const edits = parseClipboardGrid(
      clipboardRange(sheet, { top: 1, bottom: 1, left: 1, right: 2 }),
      "Sheet1",
      2,
      1
    )
    const book = newWorkbook()
    applyEdits(book, edits)
    expect(book.worksheets[0].getCell("A2").type).not.toBe(
      ExcelJS.ValueType.Formula
    )
    expect(book.worksheets[0].getCell("A2").value).toBe("=not a formula")
    expect(book.worksheets[0].getCell("B2").value).toBe("001234")
  })
  it("prevents hidden-sheet writes before modifying an earlier valid patch", () => {
    const book = newWorkbook(),
      hidden = book.addWorksheet("Hidden")
    hidden.state = "hidden"
    expect(() =>
      applyEdits(book, [
        { sheet: "Sheet1", address: "A1", value: "Changed" },
        { sheet: "Hidden", address: "A1", value: 1 },
      ])
    ).toThrow(/hidden/)
    expect(book.worksheets[0].getCell("A1").value).toBeNull()
  })
  it("honors dropdown blank and numeric literal choices", () => {
    const book = newWorkbook(),
      sheet = book.worksheets[0]
    sheet.getCell("A1").dataValidation = {
      type: "list",
      formulae: ['"1,2"'],
      allowBlank: false,
    }
    expect(() =>
      applyEdits(book, [{ sheet: "Sheet1", address: "A1", value: null }])
    ).toThrow()
    applyEdits(book, [{ sheet: "Sheet1", address: "A1", value: 2 }])
    expect(sheet.getCell("A1").value).toBe(2)
  })
  it("rejects excessive AI edits and nonfinite or unsafe addresses", () => {
    const book = newWorkbook()
    expect(() =>
      parseWorkbookResponse(
        JSON.stringify({
          type: "proposal",
          title: "Too large",
          message: "",
          edits: Array.from({ length: 257 }, (_, i) => ({
            sheet: "Sheet1",
            address: `A${i + 1}`,
            value: 1,
          })),
        }),
        book
      )
    ).toThrow()
    for (const address of ["A0", "A5001", "CW1", "A1:B2"])
      expect(() =>
        applyEdits(book, [{ sheet: "Sheet1", address, value: 1 }])
      ).toThrow()
    expect(() =>
      applyEdits(book, [{ sheet: "Sheet1", address: "A1", value: Infinity }])
    ).toThrow()
    expect(parseCellInput("'001234")).toBe("001234")
  })
})

describe("workbook exchange and summaries", () => {
  it("round trips dates, dropdowns, freeze panes, dimensions and hidden sheets through XLSX", async () => {
    const book = newWorkbook(),
      sheet = book.worksheets[0]
    sheet.getCell("A1").value = new Date("2026-10-06T00:00:00Z")
    sheet.getCell("A1").numFmt = "yyyy-mm-dd"
    sheet.getCell("B1").value = "Yes"
    sheet.getCell("B1").dataValidation = {
      type: "list",
      formulae: ['"Yes,No"'],
      allowBlank: true,
      showErrorMessage: true,
    }
    sheet.views = [{ state: "frozen", xSplit: 0, ySplit: 1 }]
    sheet.getColumn(1).width = 28
    sheet.getRow(1).height = 36
    book.addWorksheet("Hidden").state = "hidden"
    const reopened = await readWorkbook(await writeWorkbook(book)),
      first = reopened.worksheets[0]
    expect(first.getCell("A1").value).toEqual(sheet.getCell("A1").value)
    expect(first.getCell("B1").dataValidation).toMatchObject({
      type: "list",
      formulae: ['"Yes,No"'],
    })
    expect(first.views[0]).toMatchObject({ state: "frozen", ySplit: 1 })
    expect(first.getColumn(1).width).toBe(28)
    expect(first.getRow(1).height).toBe(36)
    expect(reopened.getWorksheet("Hidden")!.state).toBe("hidden")
  })
  it("rejects malformed XLSX and empty or oversized workbooks", async () => {
    await expect(
      readWorkbook(new TextEncoder().encode("not a zip").buffer)
    ).rejects.toThrow()
    expect(() => assertWorkbookSize(new ExcelJS.Workbook())).toThrow(
      /no worksheets/
    )
    const book = newWorkbook()
    book.worksheets[0].getCell("A5001").value = "Too far"
    expect(() => assertWorkbookSize(book)).toThrow(/5,000/)
  })
  it("retains blank-label data, skips empty rows and picks a unique summary name", () => {
    const book = newWorkbook(),
      sheet = book.worksheets[0]
    sheet.addRows([
      ["Team", "Value"],
      ["A", -5],
      [null, 900],
      ["A", "not numeric"],
      ["B", 0],
      [null, null],
    ])
    book.addWorksheet("Summary 1")
    const result = summarizeRange(
      book,
      sheet,
      { top: 1, bottom: 6, left: 1, right: 2 },
      calculateWorkbook(book)
    )
    expect(result.name).toBe("Summary 2")
    expect([1, 2, 3].map((col) => result.getCell(2, col).value)).toEqual([
      "A",
      2,
      -5,
    ])
    expect([1, 2, 3].map((col) => result.getCell(3, col).value)).toEqual([
      "",
      1,
      900,
    ])
    expect([1, 2, 3].map((col) => result.getCell(4, col).value)).toEqual([
      "B",
      1,
      0,
    ])
    expect(result.rowCount).toBe(4)
  })
  it("does not create sheets when the summary selection is unusable", () => {
    const book = newWorkbook(),
      sheet = book.worksheets[0]
    expect(() =>
      summarizeRange(
        book,
        sheet,
        { top: 1, bottom: 1, left: 1, right: 2 },
        new Map()
      )
    ).toThrow()
    expect(() =>
      summarizeRange(
        book,
        sheet,
        { top: 1, bottom: 5, left: 1, right: 2 },
        new Map()
      )
    ).toThrow()
    expect(book.worksheets).toHaveLength(1)
  })
  it("sorts descending while keeping blank records last", () => {
    const sheet = newWorkbook().worksheets[0]
    sheet.addRows([
      [2, "two"],
      [null, "blank"],
      [10, "ten"],
    ])
    sortCellRange(sheet, { top: 1, bottom: 3, left: 1, right: 2 }, true)
    expect([1, 2, 3].map((row) => sheet.getCell(row, 2).value)).toEqual([
      "ten",
      "two",
      "blank",
    ])
  })
  it("does not alter merged rows or protected structures", async () => {
    const book = newWorkbook(),
      sheet = book.worksheets[0]
    sheet.mergeCells("A1:B1")
    expect(() => editDimensions(book, "Sheet1", "row", 1, true)).toThrow(
      /Unmerge/
    )
    expect(sheet.getCell("B1").isMerged).toBe(true)
    sheet.unMergeCells("A1:B1")
    await sheet.protect("fixture", { spinCount: 1 })
    expect(() => editDimensions(book, "Sheet1", "column", 1, true)).toThrow(
      /protected/
    )
  })
  it("accepts the supported last cell and absolute reversed ranges", () => {
    expect(parseRangeAddress("CV5000")).toEqual({
      top: 5000,
      bottom: 5000,
      left: 100,
      right: 100,
    })
    expect(parseRangeAddress("$D$4:$B$2")).toEqual({
      top: 2,
      bottom: 4,
      left: 2,
      right: 4,
    })
  })
})

it("round trips explicitly literal formulas and numeric identifiers through XLSX", async () => {
  const book = newWorkbook()
  applyEdits(book, [
    { sheet: "Sheet1", address: "A1", value: "=1+2", literal: true },
    { sheet: "Sheet1", address: "B1", value: "001234", literal: true },
    { sheet: "Sheet1", address: "C1", value: "=1+2" },
  ])
  const reopened = await readWorkbook(await writeWorkbook(book)),
    sheet = reopened.worksheets[0]
  expect(sheet.getCell("A1").value).toBe("=1+2")
  expect(sheet.getCell("A1").type).toBe(ExcelJS.ValueType.String)
  expect(sheet.getCell("B1").value).toBe("001234")
  expect(sheet.getCell("C1").result).toBe(3)
})
