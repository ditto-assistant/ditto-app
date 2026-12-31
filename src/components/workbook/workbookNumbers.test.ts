import { describe, expect, it } from "vitest"
import {
  applyEdits,
  calculateWorkbook,
  cellEditText,
  clipboardRange,
  newWorkbook,
  parseClipboardGrid,
  readWorkbook,
  workbookContext,
  writeWorkbook,
} from "./workbookEngine"
import { formatNumber, parseFormattedNumber } from "./workbookNumbers"
import { summarizeRange } from "./workbookOperations"

const edit = (address: string, value: string | number, literal?: boolean) => ({
  sheet: "Sheet1",
  address,
  value,
  literal,
})

describe("money and percentages", () => {
  it.each([
    ["50%", 0.5],
    ["12.5%", 0.125],
    ["7%", 0.07],
    ["-5%", -0.05],
    ["1,250%", 12.5],
    ["$1,200", 1200],
    ["$1,200.50", 1200.5],
    ["$5", 5],
    ["$0.99", 0.99],
    ["$1200", 1200],
    ["-$1,200", -1200],
    ["($1,200.00)", -1200],
    ["£40", 40],
    ["€1,234,567.89", 1234567.89],
    ["1,200", 1200],
    ["-1,200.75", -1200.75],
  ])("reads %s and shows it the same way", (text, value) => {
    const number = parseFormattedNumber(text)!
    expect(number.value).toBe(value)
    expect(formatNumber(number.value, number.numFmt)).toBe(text)
  })

  it("reads amounts copied with padding", () => {
    expect(parseFormattedNumber(" $1,200.00 ")?.value).toBe(1200)
  })

  it.each([
    "007%",
    "$0012",
    "0,123",
    "1,20",
    "12,34,567",
    "1,2345",
    "€1.200",
    "1.200,50",
    "$",
    "%",
    "$1,200 each",
    "50% off",
    "$5-$10",
    "-$-5",
    "$5%",
    "555-1234",
    "(50)",
    "$1234567890123456",
    "001234",
    "2026-12-31",
  ])("leaves %s as text", (text) => {
    expect(parseFormattedNumber(text)).toBeUndefined()
  })

  it("counts typed amounts in formulas and summaries", () => {
    const book = newWorkbook()
    const sheet = book.worksheets[0]
    applyEdits(book, [
      edit("A1", "Item"),
      edit("B1", "Price"),
      edit("A2", "Pears"),
      edit("B2", "50%"),
      edit("A3", "Pears"),
      edit("B3", "$1,200"),
      edit("C1", "=SUM(B2:B3)"),
      edit("C2", "=B3*2"),
    ])
    const calculated = calculateWorkbook(book)
    expect(calculated.get("Sheet1!C1")).toBe(1200.5)
    expect(calculated.get("Sheet1!C2")).toBe(2400)
    const summary = summarizeRange(
      book,
      sheet,
      { top: 1, bottom: 3, left: 1, right: 2 },
      calculated
    )
    expect(summary.getCell("C2").value).toBe(1200.5)
  })

  it("keeps the value and its look through an .xlsx file", async () => {
    const book = newWorkbook()
    applyEdits(book, [
      edit("A1", "50%"),
      edit("A2", "$1,200"),
      edit("A3", "€9.50"),
      edit("A4", "($1,200)"),
      edit("A5", "001234", true),
    ])
    const sheet = (await readWorkbook(await writeWorkbook(book))).worksheets[0]
    const cells = ["A1", "A2", "A3", "A4"].map((at) => sheet.getCell(at))
    expect(cells.map((cell) => cell.value)).toEqual([0.5, 1200, 9.5, -1200])
    expect(cells.map((cell) => formatNumber(cell.value, cell.numFmt))).toEqual([
      "50%",
      "$1,200",
      "€9.50",
      "($1,200)",
    ])
    expect(sheet.getCell("A5").value).toBe("001234")
  })

  it("formats only the edited cell when cells share a style", async () => {
    const book = newWorkbook()
    const style = { font: { bold: true } }
    for (const at of ["A1", "A2"]) {
      book.worksheets[0].getCell(at).value = 1
      book.worksheets[0].getCell(at).style = style
    }
    const reopened = await readWorkbook(await writeWorkbook(book))
    applyEdits(reopened, [edit("A1", "50%")])
    const sheet = reopened.worksheets[0]
    expect(sheet.getCell("A1").numFmt).toBe("0%")
    expect(sheet.getCell("A1").font.bold).toBe(true)
    expect(sheet.getCell("A2").numFmt).not.toBe("0%")
  })

  it("keeps a chosen format that already shows the whole amount", () => {
    const book = newWorkbook()
    const cell = book.worksheets[0].getCell("A1")
    cell.numFmt = "$#,##0.00"
    applyEdits(book, [edit("A1", "$1,200")])
    expect(cell.numFmt).toBe("$#,##0.00")
    applyEdits(book, [edit("A1", "12.5%")])
    expect(formatNumber(cell.value, cell.numFmt)).toBe("12.5%")
  })

  it("copies amounts with their look and text amounts as text", () => {
    const book = newWorkbook()
    const sheet = book.worksheets[0]
    applyEdits(book, [
      edit("A1", "50%"),
      edit("B1", "$1,200"),
      edit("C1", "$5", true),
    ])
    const text = clipboardRange(sheet, { top: 1, bottom: 1, left: 1, right: 3 })
    expect(text).toBe("50%\t$1,200\t'$5")
    applyEdits(book, parseClipboardGrid(text, "Sheet1", 2, 1))
    expect(["A2", "B2", "C2"].map((at) => sheet.getCell(at).value)).toEqual([
      0.5,
      1200,
      "$5",
    ])
  })

  it("never copies a rounded amount", () => {
    const book = newWorkbook()
    const sheet = book.worksheets[0]
    sheet.getCell("A1").value = 1200.456
    sheet.getCell("A1").numFmt = "$#,##0.00"
    sheet.getCell("B1").value = 0.12345
    sheet.getCell("B1").numFmt = "0%"
    expect(
      clipboardRange(sheet, { top: 1, bottom: 1, left: 1, right: 2 })
    ).toBe("1200.456\t12.345%")
    expect(cellEditText(sheet.getCell("A1"))).toBe("1200.456")
    expect(cellEditText(sheet.getCell("B1"))).toBe("12.345%")
  })

  it("keeps the unit in the text that chats read", () => {
    const book = newWorkbook()
    applyEdits(book, [edit("A1", "€40"), edit("A2", 7)])
    expect(JSON.parse(workbookContext(book)).sheets[0].cells).toEqual({
      A1: "€40",
      A2: 7,
    })
  })

  it("accepts a percentage from a dropdown", () => {
    const book = newWorkbook()
    const cell = book.worksheets[0].getCell("A1")
    cell.dataValidation = {
      type: "list",
      formulae: ['"25%,50%"'],
      showErrorMessage: true,
    }
    applyEdits(book, [edit("A1", "50%")])
    expect(cell.value).toBe(0.5)
    expect(() => applyEdits(book, [edit("A1", "60%")])).toThrow()
  })
})
