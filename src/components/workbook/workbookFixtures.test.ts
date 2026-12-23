import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import ExcelJS from "exceljs"
import { compatibleWorkbook } from "./workbookCompatibility"
import {
  applyEdits,
  calculateWorkbook,
  readWorkbook,
  safeCellText,
  writeWorkbook,
} from "./workbookEngine"

const directory = resolve(process.cwd(), "scripts/tests/fixtures/workbooks/poi")
const names = [
  "SimpleMultiCell.xlsx",
  "formula-eval.xlsx",
  "shared_formulas.xlsx",
  "DataValidations-49244.xlsx",
  "styles.xlsx",
  "DateFormatTests.xlsx",
  "simple-monthly-budget.xlsx",
]
async function fixture(name: string): Promise<ExcelJS.Workbook> {
  const bytes = readFileSync(resolve(directory, name))
  return readWorkbook(Uint8Array.from(bytes).buffer)
}
function content(book: ExcelJS.Workbook) {
  return book.worksheets.map((sheet) => {
    const cells: unknown[] = []
    sheet.eachRow((row) =>
      row.eachCell((cell) => {
        cells.push({
          address: cell.address,
          value:
            cell.isMerged && cell.master.address !== cell.address
              ? { mergedInto: cell.master.address }
              : cell.type === ExcelJS.ValueType.Formula
                ? { formula: cell.formula }
                : cell.value,
          style: cell.style,
          validation: cell.dataValidation,
        })
      })
    )
    return {
      name: sheet.name,
      state: sheet.state,
      merges: [...(sheet.model.merges ?? [])].sort(),
      cells,
    }
  })
}

describe("independent Apache POI XLSX fixtures", () => {
  for (const name of names) {
    it(`imports, exports and reopens ${name} without changing cells or formatting`, async () => {
      const book = await fixture(name)
      const before = content(book)
      const reopened = await readWorkbook(await writeWorkbook(book))
      expect(content(reopened)).toEqual(before)
    })
  }
  it("reads numeric values independently verified in worksheet XML", async () => {
    const book = await fixture("SimpleMultiCell.xlsx")
    expect(book.worksheets[0].getCell("A1").value).toBe(1)
    expect(book.worksheets[0].getCell("E5").value).toBe(15)
  })
  it("recalculates a real Excel SUM after input edits and preserves it on export", async () => {
    const book = await fixture("formula-eval.xlsx"),
      sheet = book.worksheets[0]
    expect(sheet.getCell("D1").result).toBe(6.75)
    expect(calculateWorkbook(book).get(`${sheet.name}!D1`)).toBe(6.75)
    applyEdits(book, [{ sheet: sheet.name, address: "A1", value: 10 }])
    expect(calculateWorkbook(book).get(`${sheet.name}!D1`)).toBe(15.75)
    const reopened = await readWorkbook(await writeWorkbook(book))
    expect(reopened.worksheets[0].getCell("D1").result).toBe(15.75)
  })
  it("exports the budget with its named expressions intact", async () => {
    const book = await fixture("simple-monthly-budget.xlsx")
    const before = content(book)
    const reopened = await readWorkbook(await writeWorkbook(book))
    expect(content(reopened)).toEqual(before)
    expect(content(book)).toEqual(before)
    expect(book.worksheets[0].getCell("E4").result).toBe(2336)
  })
  it(" calculates imported 1904 calendar TEXT correctly", async () => {
    const book = await fixture("DateFormatTests.xlsx")
    expect(calculateWorkbook(book).get("Tests!A2")).toBe("11-10-52")
  })
  it("preserves imported 1904 dates and formula results on export", async () => {
    const book = await fixture("DateFormatTests.xlsx")
    const before = content(book)
    expect(book.properties.date1904).toBe(true)
    const reopened = await readWorkbook(await writeWorkbook(book))
    expect(content(reopened)).toEqual(before)
    expect(content(book)).toEqual(before)
  })
  it("respects the 1900 leap-year quirk and 1904 date system", () => {
    for (const [date1904, date, expected] of [
      [false, "1900-01-01", 1],
      [false, "1900-03-01", 61],
      [true, "1904-01-01", 0],
    ] as const) {
      const book = new ExcelJS.Workbook(),
        sheet = book.addWorksheet("Dates")
      book.properties.date1904 = date1904
      sheet.getCell("A1").value = new Date(`${date}T00:00:00Z`)
      sheet.getCell("B1").value = { formula: "A1+0" }
      expect(calculateWorkbook(book).get("Dates!B1")).toBe(expected)
    }
  })
  it("resolves direct named cell and range references", () => {
    const book = new ExcelJS.Workbook(),
      sheet = book.addWorksheet("O'Brien")
    sheet.getCell("A1").value = 2
    sheet.getCell("A2").value = 3
    book.definedNames.add("'O''Brien'!$A$1:$A$2", "Amounts")
    book.definedNames.add("'O''Brien'!$A$1", "FirstAmount")
    sheet.getCell("B1").value = { formula: "SUM(Amounts)+FirstAmount" }
    expect(calculateWorkbook(book).get("O'Brien!B1")).toBe(7)
  })
  it(" calculates the monthly budget's table expression names", async () => {
    const book = await fixture("simple-monthly-budget.xlsx"),
      sheet = book.worksheets[0]
    expect(calculateWorkbook(book).get(`${sheet.name}!E4`)).toBe(2336)
  })
  it("matches every stored formula result in the budget and date-format fixtures", async () => {
    for (const name of ["simple-monthly-budget.xlsx", "DateFormatTests.xlsx"]) {
      const book = await fixture(name),
        calculated = calculateWorkbook(book)
      for (const sheet of book.worksheets)
        sheet.eachRow((row) =>
          row.eachCell((cell) => {
            if (
              cell.type !== ExcelJS.ValueType.Formula ||
              cell.result === undefined
            )
              return
            const result = calculated.get(`${sheet.name}!${cell.address}`)
            if (typeof cell.result === "number")
              expect(
                result,
                `${name}:${sheet.name}!${cell.address}`
              ).toBeCloseTo(cell.result, 8)
            else if (typeof cell.result !== "object")
              expect(result, `${name}:${sheet.name}!${cell.address}`).toBe(
                cell.result
              )
          })
        )
    }
  })
  it("recalculates budget edits and retains names through model restoration and export", async () => {
    const book = await fixture("simple-monthly-budget.xlsx"),
      sheet = book.worksheets[0]
    const model = structuredClone(book.model)
    applyEdits(book, [{ sheet: sheet.name, address: "C11", value: 1000 }])
    const results = calculateWorkbook(book)
    expect(results.get(`${sheet.name}!E4`)).toBe(2536)
    const reopened = await readWorkbook(await writeWorkbook(book))
    expect(reopened.definedNames.model).toEqual(book.definedNames.model)
    expect(reopened.worksheets[0].getCell("E4").result).toBe(2536)
    const copy = compatibleWorkbook()
    copy.model = model
    expect(copy.definedNames.model).toEqual(model.definedNames)
    expect(calculateWorkbook(copy).get(`${sheet.name}!E4`)).toBe(2336)
  })

  it("uses the workbook calendar for DATE, YEAR, MONTH and DAY", () => {
    for (const date1904 of [false, true]) {
      const book = compatibleWorkbook(),
        sheet = book.addWorksheet("Calendar")
      book.properties.date1904 = date1904
      sheet.getCell("A1").value = { formula: "DATE(2025,1,1)" }
      sheet.getCell("B1").value = { formula: "YEAR(A1)" }
      sheet.getCell("C1").value = { formula: "MONTH(A1)" }
      sheet.getCell("D1").value = { formula: "DAY(A1)" }
      const result = calculateWorkbook(book)
      expect(result.get("Calendar!A1")).toBe(date1904 ? 44196 : 45658)
      expect(result.get("Calendar!B1")).toBe(2025)
      expect(result.get("Calendar!C1")).toBe(1)
      expect(result.get("Calendar!D1")).toBe(1)
    }
  })
  it("does not expand strings or function names and bounds circular names", () => {
    const book = compatibleWorkbook(),
      sheet = book.addWorksheet("Names")
    book.definedNames.model = [
      { name: "Amount", ranges: ["2+3"] },
      { name: "Loop", ranges: ["OtherLoop+1"] },
      { name: "OtherLoop", ranges: ["Loop+1"] },
    ]
    sheet.getCell("A1").value = { formula: 'Amount&" Amount "&SUM(1,2)' }
    sheet.getCell("B1").value = { formula: "Loop" }
    expect(calculateWorkbook(book).get("Names!A1")).toBe("5 Amount 3")
    expect(calculateWorkbook(book).get("Names!B1")).toBe("#CIRC!")
  })
  it("renders every imported cell including styled empty strings without throwing", async () => {
    for (const name of names) {
      const book = await fixture(name)
      for (const sheet of book.worksheets)
        sheet.eachRow((row) =>
          row.eachCell((cell) => {
            expect(
              () => safeCellText(cell),
              `${name}:${cell.address}`
            ).not.toThrow()
          })
        )
    }
  })
})
