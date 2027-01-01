import { describe, expect, it } from "vitest"
import ExcelJS from "exceljs"
import {
  applyEdits,
  calculateWorkbook,
  cellInput,
  clipboardRange,
  editDimensions,
  newWorkbook,
  parseClipboardGrid,
  parseWorkbookResponse,
  readWorkbook,
  sortCellRange,
  workbookContext,
  WorkbookTooLargeError,
  writeWorkbook,
} from "./workbookEngine"

describe("workbook editing", () => {
  it("round trips XLSX sheets, styles, merges, values and formulas after edits", async () => {
    const original = new ExcelJS.Workbook()
    const sheet = original.addWorksheet("Budget")
    sheet.getCell("A1").value = "Budget"
    sheet.getCell("A1").font = { bold: true, name: "Arial" }
    sheet.mergeCells("A1:B1")
    sheet.getCell("B2").value = 100
    sheet.getCell("C2").value = 20
    sheet.getCell("D2").value = { formula: "B2-C2", result: 80 }
    original.addWorksheet("Other").getCell("A1").value = "Untouched"
    const imported = await readWorkbook(
      new Uint8Array(await original.xlsx.writeBuffer()).buffer
    )
    applyEdits(imported, [{ sheet: "Budget", address: "C2", value: 30 }])
    expect(calculateWorkbook(imported).get("Budget!D2")).toBe(70)
    const restored = await readWorkbook(await writeWorkbook(imported))
    expect(restored.getWorksheet("Budget")!.getCell("D2").result).toBe(70)
    expect(cellInput(restored.getWorksheet("Budget")!.getCell("D2"))).toBe(
      "=B2-C2"
    )
    expect(restored.getWorksheet("Budget")!.getCell("A1").font.bold).toBe(true)
    expect(restored.getWorksheet("Budget")!.getCell("B1").isMerged).toBe(true)
    expect(restored.getWorksheet("Other")!.getCell("A1").text).toBe("Untouched")
  })
  it("recalculates ranges and cross-sheet dependencies", () => {
    const workbook = newWorkbook(),
      sheet = workbook.worksheets[0]
    applyEdits(workbook, [
      { sheet: "Sheet1", address: "A1", value: 3 },
      { sheet: "Sheet1", address: "A2", value: 7 },
      { sheet: "Sheet1", address: "B1", value: "=SUM(A1:A2)" },
      { sheet: "Sheet1", address: "C1", value: "=IF(B1>5,B1*2,0)" },
    ])
    const other = workbook.addWorksheet("Other")
    other.getCell("A1").value = { formula: "Sheet1!C1+1" }
    expect(calculateWorkbook(workbook).get("Other!A1")).toBe(21)
    sheet.getCell("A2").value = 10
    expect(calculateWorkbook(workbook).get("Other!A1")).toBe(27)
  })
  it("resolves sheet references irrespective of name casing", () => {
    const workbook = newWorkbook()
    workbook.worksheets[0].getCell("A1").value = 10
    const other = workbook.addWorksheet("Other")
    other.getCell("A1").value = { formula: "sheet1!A1+1" }
    other.getCell("A2").value = { formula: "SUM(sheet1!A1:A1)" }
    const values = calculateWorkbook(workbook)
    expect(values.get("Other!A1")).toBe(11)
    expect(values.get("Other!A2")).toBe(10)
  })
  it("does not leave stale cached values for unsupported or circular formulas", async () => {
    const workbook = newWorkbook(),
      sheet = workbook.worksheets[0]
    sheet.getCell("A1").value = { formula: "A1+1", result: 42 }
    sheet.getCell("B1").value = { formula: "UNKNOWNFUNCTION(3)", result: 99 }
    const values = calculateWorkbook(workbook)
    expect(values.get("Sheet1!A1")).toBe("#CIRC!")
    expect(String(values.get("Sheet1!B1"))).toMatch(/^#/)
    await expect(writeWorkbook(workbook)).rejects.toThrow(
      /Cannot safely export/
    )
    expect(sheet.getCell("A1").result).toBe(42)
  })
  it("keeps literal leading-equals text distinct from formula cells", () => {
    const workbook = newWorkbook()
    const sheet = workbook.worksheets[0]
    sheet.getCell("A1").value = "=1+2"
    sheet.getCell("B1").value = { formula: "A1" }
    expect(calculateWorkbook(workbook).get("Sheet1!B1")).toBe("=1+2")
  })

  it("retains blank-cell identity and trailing range cells in statistics", () => {
    const workbook = newWorkbook()
    const sheet = workbook.worksheets[0]
    sheet.getCell("A1").value = 10
    sheet.getCell("A3").value = 20
    sheet.getCell("B1").value = { formula: "AVERAGE(A1:A4)" }
    sheet.getCell("B2").value = { formula: "COUNT(A1:A4)" }
    sheet.getCell("B3").value = { formula: "COUNTA(A1:A4)" }
    sheet.getCell("B4").value = { formula: "COUNTBLANK(A1:A4)" }
    const values = calculateWorkbook(workbook)
    expect(values.get("Sheet1!B1")).toBe(15)
    expect(values.get("Sheet1!B2")).toBe(2)
    expect(values.get("Sheet1!B3")).toBe(2)
    expect(values.get("Sheet1!B4")).toBe(2)
  })

  it("keeps cached formula errors typed for dependent formulas and IFERROR", () => {
    const workbook = newWorkbook(),
      sheet = workbook.worksheets[0]
    sheet.getCell("A1").value = { formula: "1/0" }
    sheet.getCell("B1").value = { formula: "A1+1" }
    sheet.getCell("C1").value = { formula: "IFERROR(A1,42)" }
    sheet.getCell("A2").value = { formula: "NA()" }
    const values = calculateWorkbook(workbook)
    expect(values.get("Sheet1!A1")).toBe("#DIV/0!")
    expect(values.get("Sheet1!B1")).toBe("#DIV/0!")
    expect(values.get("Sheet1!C1")).toBe(42)
    expect(values.get("Sheet1!A2")).toBe("#N/A")
  })
  it("preserves imported error cells through calculation and XLSX export", async () => {
    const original = newWorkbook()
    const sheet = original.worksheets[0]
    sheet.getCell("A1").value = { error: "#DIV/0!" }
    sheet.getCell("B1").value = {
      formula: "A1+1",
      result: { error: "#DIV/0!" },
    }
    sheet.getCell("C1").value = { formula: "IFERROR(A1,123)", result: 123 }
    sheet.getCell("D1").value = { formula: "IF(ISERROR(A1),7,9)", result: 7 }
    const imported = await readWorkbook(
      new Uint8Array(await original.xlsx.writeBuffer()).buffer
    )
    expect(imported.worksheets[0].getCell("A1").type).toBe(
      ExcelJS.ValueType.Error
    )
    const values = calculateWorkbook(imported)
    expect(values.get("Sheet1!B1")).toBe("#DIV/0!")
    expect(values.get("Sheet1!C1")).toBe(123)
    expect(values.get("Sheet1!D1")).toBe(7)
    const exported = await readWorkbook(await writeWorkbook(imported))
    expect(exported.worksheets[0].getCell("A1").value).toEqual({
      error: "#DIV/0!",
    })
    expect(exported.worksheets[0].getCell("B1").result).toEqual({
      error: "#DIV/0!",
    })
    expect(exported.worksheets[0].getCell("C1").result).toBe(123)
    expect(exported.worksheets[0].getCell("D1").result).toBe(7)
  })
  it.each(["#tag", "#VALUE!"])(
    "exports formula string %s as text rather than an error",
    async (text) => {
      const workbook = newWorkbook()
      const sheet = workbook.worksheets[0]
      sheet.getCell("A1").value = { formula: `"${text}"`, result: text }
      sheet.getCell("A2").value = { formula: `"${text}"` }
      const reopened = await readWorkbook(await writeWorkbook(workbook))
      expect(reopened.worksheets[0].getCell("A1").result).toBe(text)
      expect(reopened.worksheets[0].getCell("A2").result).toBe(text)
    }
  )

  it("validates every patch before mutating anything", () => {
    const workbook = newWorkbook()
    expect(() =>
      applyEdits(workbook, [
        { sheet: "Sheet1", address: "A1", value: 4 },
        { sheet: "Missing", address: "A2", value: 6 },
      ])
    ).toThrow("Unknown worksheet")
    expect(workbook.worksheets[0].getCell("A1").value).toBe(null)
    expect(() =>
      applyEdits(workbook, [
        { sheet: "Sheet1", address: "A1", value: 4 },
        { sheet: "Sheet1", address: "A1", value: 6 },
      ])
    ).toThrow("Duplicate")
  })
  it("rejects editing merged child cells and protected sheets", async () => {
    const workbook = newWorkbook(),
      sheet = workbook.worksheets[0]
    sheet.mergeCells("A1:B1")
    expect(() =>
      applyEdits(workbook, [{ sheet: "Sheet1", address: "B1", value: "bad" }])
    ).toThrow("top-left")
    await sheet.protect("test", {})
    expect(() =>
      applyEdits(workbook, [{ sheet: "Sheet1", address: "A1", value: "bad" }])
    ).toThrow("protected")
  })
  it("rejects unknown AI fields, duplicate edits, and invented worksheets", () => {
    const workbook = newWorkbook()
    expect(() =>
      parseWorkbookResponse(
        '{"type":"proposal","title":"test","message":"test","edits":[{"sheet":"Missing","address":"A1","value":1}]}',
        workbook
      )
    ).toThrow()
    expect(() =>
      parseWorkbookResponse(
        '{"type":"proposal","title":"test","message":"test","edits":[{"sheet":"Sheet1","address":"A1","value":1,"code":"alert(1)"}]}',
        workbook
      )
    ).toThrow()
    expect(
      parseWorkbookResponse(
        '```json\n{"type":"answer","message":"Ready"}\n```',
        workbook
      )
    ).toEqual({ type: "answer", message: "Ready" })
    expect(
      parseWorkbookResponse(
        'The total is 240.\n{"type":"answer","message":"Ready"}',
        workbook
      )
    ).toEqual({ type: "answer", message: "Ready" })
  })
})

describe("what Ditto gets of a workbook", () => {
  it("tells a workbook that is too large from any other failure", () => {
    const workbook = newWorkbook()
    workbook.worksheets[0].getCell("A1").value = "x".repeat(150_001)
    expect(() => workbookContext(workbook)).toThrow(WorkbookTooLargeError)
    workbook.worksheets[0].eachRow = () => {
      throw new Error("another failure")
    }
    expect(() => workbookContext(workbook)).toThrow("another failure")
    expect(() => workbookContext(workbook)).not.toThrow(WorkbookTooLargeError)
  })
})

describe("spreadsheet ranges", () => {
  it("round trips quoted multiline cells and numeric TSV values", () => {
    const book = newWorkbook(),
      sheet = book.worksheets[0]
    sheet.getCell("A1").value = 'line 1\nline "2"\tend'
    sheet.getCell("B1").value = 24
    const text = clipboardRange(sheet, { top: 1, bottom: 1, left: 1, right: 2 })
    const edits = parseClipboardGrid(text, "Sheet1", 2, 2)
    applyEdits(book, edits)
    expect(sheet.getCell("B2").value).toBe(sheet.getCell("A1").value)
    expect(sheet.getCell("C2").value).toBe(24)
  })
  it("copies formula-like rich text as literal text but keeps formulas", () => {
    const book = newWorkbook(),
      sheet = book.worksheets[0]
    sheet.getCell("A1").value = { richText: [{ text: "=1+2" }] }
    sheet.getCell("B1").value = { formula: "1+2", result: 3 }
    const text = clipboardRange(sheet, {
      top: 1,
      bottom: 1,
      left: 1,
      right: 2,
    })
    const edits = parseClipboardGrid(text, "Sheet1", 2, 1)
    expect(edits).toEqual([
      { sheet: "Sheet1", address: "A2", value: "=1+2", literal: true },
      { sheet: "Sheet1", address: "B2", value: "=1+2" },
    ])
    applyEdits(book, edits)
    expect(sheet.getCell("A2").type).toBe(ExcelJS.ValueType.String)
    expect(sheet.getCell("B2").type).toBe(ExcelJS.ValueType.Formula)
  })
  it("rejects out-of-bounds paste without changing cells", () => {
    expect(() => parseClipboardGrid("a\tb", "Sheet1", 1, 100)).toThrow(
      /exceeds/
    )
  })
  it("sorts whole records numerically and retains their styles", () => {
    const sheet = newWorkbook().worksheets[0]
    sheet.addRows([
      [20, "twenty"],
      [3, "three"],
    ])
    sheet.getCell("B2").font = { bold: true }
    sortCellRange(sheet, { top: 1, bottom: 2, left: 1, right: 2 }, false)
    expect(sheet.getCell("A1").value).toBe(3)
    expect(sheet.getCell("B1").value).toBe("three")
    expect(sheet.getCell("B1").font.bold).toBe(true)
  })
  it("sorts hyperlinks and rich text by visible text", () => {
    const sheet = newWorkbook().worksheets[0]
    sheet.getCell("A1").value = {
      text: "Zulu",
      hyperlink: "https://example.com/z",
    }
    sheet.getCell("A2").value = { richText: [{ text: "Alpha" }] }
    sheet.getCell("B1").value = "z-row"
    sheet.getCell("B2").value = "a-row"
    sortCellRange(sheet, { top: 1, bottom: 2, left: 1, right: 2 }, false)
    expect(sheet.getCell("A1").text).toBe("Alpha")
    expect(sheet.getCell("B1").value).toBe("a-row")
    expect(sheet.getCell("A2").value).toEqual({
      text: "Zulu",
      hyperlink: "https://example.com/z",
    })
  })
  it("does not change a formula-containing sort range", () => {
    const sheet = newWorkbook().worksheets[0]
    sheet.addRows([
      [2, 4],
      [1, { formula: "A2*2" }],
    ])
    expect(() =>
      sortCellRange(sheet, { top: 1, bottom: 2, left: 1, right: 2 }, false)
    ).toThrow(/formulas/)
    expect(sheet.getCell("A1").value).toBe(2)
  })
  it("inserts and removes a row without losing literal values", () => {
    const book = newWorkbook(),
      sheet = book.worksheets[0]
    sheet.addRows([["first"], ["second"]])
    editDimensions(book, "Sheet1", "row", 2, false)
    expect(sheet.getCell("A3").value).toBe("second")
    editDimensions(book, "Sheet1", "row", 2, true)
    expect(sheet.getCell("A2").value).toBe("second")
  })
  it("keeps column widths with their columns when one is inserted or deleted", async () => {
    const book = newWorkbook(),
      sheet = book.worksheets[0]
    sheet.addRow(["a", "b", "c", "d"])
    sheet.getColumn(3).width = 30
    const widths = (count: number, from = sheet) =>
      Array.from({ length: count }, (_, i) => from.getColumn(i + 1).width)

    editDimensions(book, "Sheet1", "column", 2, false)
    expect(sheet.getCell("D1").value).toBe("c")
    expect(widths(6)).toEqual([
      undefined,
      undefined,
      undefined,
      30,
      undefined,
      undefined,
    ])

    editDimensions(book, "Sheet1", "column", 1, true)
    expect(sheet.getCell("C1").value).toBe("c")
    expect(widths(5)).toEqual([undefined, undefined, 30, undefined, undefined])

    const restored = await readWorkbook(await writeWorkbook(book))
    expect(widths(4, restored.worksheets[0])).toEqual([
      undefined,
      undefined,
      30,
      undefined,
    ])

    editDimensions(book, "Sheet1", "column", 3, true)
    expect(widths(4)).toEqual([undefined, undefined, undefined, undefined])
  })
  it("keeps row heights with their rows when one is inserted or deleted", () => {
    const book = newWorkbook(),
      sheet = book.worksheets[0]
    sheet.addRows([["first"], ["second"], ["third"]])
    sheet.getRow(2).height = 40
    const heights = () => [1, 2, 3, 4].map((row) => sheet.getRow(row).height)

    editDimensions(book, "Sheet1", "row", 2, false)
    expect(heights()).toEqual([undefined, undefined, 40, undefined])
    editDimensions(book, "Sheet1", "row", 1, true)
    expect(heights()).toEqual([undefined, 40, undefined, undefined])
  })
  it("blocks structural edits when another sheet has references", () => {
    const book = newWorkbook()
    book.addWorksheet("Other").getCell("A1").value = { formula: "Sheet1!A1" }
    expect(() => editDimensions(book, "Sheet1", "column", 1, false)).toThrow(
      /formulas/
    )
  })
})

describe("late workbook formula and validation regressions", () => {
  it.each(["WEBSERVICE", "HYPERLINK"])(
    "keeps %s disabled but lets IFERROR handle its error directly and through cells",
    (fn) => {
      const book = newWorkbook(),
        sheet = book.worksheets[0]
      sheet.getCell("A1").value = { formula: `${fn}("http://x")` }
      sheet.getCell("A2").value = {
        formula: `IFERROR(${fn}("http://x"),"offline")`,
      }
      sheet.getCell("A3").value = { formula: 'IFERROR(A1,"offline")' }
      const values = calculateWorkbook(book)
      expect(values.get("Sheet1!A1")).toBe("#NAME?")
      expect(values.get("Sheet1!A2")).toBe("offline")
      expect(values.get("Sheet1!A3")).toBe("offline")
    }
  )
  it("accepts list options irrespective of case while rejecting other values and forbidden blanks", () => {
    const book = newWorkbook(),
      sheet = book.worksheets[0]
    sheet.getCell("A1").dataValidation = {
      type: "list",
      formulae: ['"Apple,Pear"'],
      allowBlank: false,
    }
    applyEdits(book, [{ sheet: "Sheet1", address: "A1", value: "apple" }])
    expect(sheet.getCell("A1").value).toBe("apple")
    expect(() =>
      applyEdits(book, [{ sheet: "Sheet1", address: "A1", value: "Banana" }])
    ).toThrow()
    expect(() =>
      applyEdits(book, [{ sheet: "Sheet1", address: "A1", value: "" }])
    ).toThrow()
    expect(sheet.getCell("A1").value).toBe("apple")
  })
})
