import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import type ExcelJS from "exceljs"
import {
  calculateWorkbook,
  newWorkbook,
  readWorkbook,
  writeWorkbook,
} from "./workbookEngine"
import {
  renameSheet,
  renameSheetInFormula,
  sheetNameTaken,
} from "./workbookSheets"

const sheets = new Set(["sheet1", "jan", "mar", "café", "a1", "1"])
const rewrite = (formula: string, to = "My data", from = "Sheet1") =>
  renameSheetInFormula(formula, from, to, (name) =>
    sheets.has(name.toLowerCase())
  )

describe("renameSheetInFormula", () => {
  it.each([
    ["Sheet1!A1+1", "'My data'!A1+1"],
    ["sheet1!$A$1:$B$2", "'My data'!$A$1:$B$2"],
    ["SUM('Sheet1'!A1,-Sheet1!B2)", "SUM('My data'!A1,-'My data'!B2)"],
    ["Sheet1!A1:Sheet1!B2", "'My data'!A1:'My data'!B2"],
    ["A1:Sheet1!B2", "A1:'My data'!B2"],
    ["$A$1:Sheet1!B2", "$A$1:'My data'!B2"],
    ["SUM(Jan:Sheet1!A1)", "SUM('Jan:My data'!A1)"],
    ["SUM(Café:Sheet1!A1)", "SUM('Café:My data'!A1)"],
    ["SUM('Jan:Sheet1'!A1)", "SUM('Jan:My data'!A1)"],
    ["Sheet1!Rate", "'My data'!Rate"],
  ])("changes %s", (before, after) => expect(rewrite(before)).toBe(after))

  it.each([
    "1+2",
    "Sheet10!A1+MySheet1!A1",
    "'My Sheet1'!A1",
    '"Sheet1!A1"&A1',
    "[1]Sheet1!A1",
    "'[Other.xlsx]Sheet1'!A1",
    "Sheet1+Sheet1[Total]",
    "#REF!+A1",
  ])("leaves %s", (formula) => expect(rewrite(formula)).toBe(formula))

  it.each([
    ["Plans", "Plans!A1"],
    ["Q1", "'Q1'!A1"],
    ["2026", "'2026'!A1"],
    ["R1C1", "'R1C1'!A1"],
    ["It's", "'It''s'!A1"],
    ["Café", "'Café'!A1"],
    ["a$&b", "'a$&b'!A1"],
  ])("quotes %s where it must", (to, after) =>
    expect(rewrite("Sheet1!A1", to)).toBe(after)
  )

  it("finds a name written with quotes", () =>
    expect(rewrite("'It''s'!A1", "Plans", "It's")).toBe("Plans!A1"))
})

describe("renameSheet", () => {
  const book = () => {
    const workbook = newWorkbook()
    workbook.addWorksheet("Report")
    workbook.worksheets[0].getCell("A1").value = 5
    return workbook
  }
  const formula = (workbook: ExcelJS.Workbook, address: string) =>
    workbook.worksheets[1].getCell(address).formula

  it.each(["My data", "It's", "Q1", "2026", "Café", "R1C1"])(
    "keeps every total the same after a rename to %s, also in the saved file",
    async (name) => {
      const workbook = book()
      const [data, report] = workbook.worksheets
      report.getCell("A1").value = { formula: "Sheet1!A1*2" }
      report.getCell("A2").value = { formula: "1+2" }
      workbook.definedNames.add("Sheet1!$A$1", "Rate")
      report.getCell("A3").value = { formula: "Rate+1" }
      report.getCell("B1").dataValidation = {
        type: "list",
        formulae: ["Sheet1!$A$1:$A$3"],
      }
      report.addConditionalFormatting({
        ref: "A1",
        rules: [
          { type: "expression", priority: 1, formulae: ["Sheet1!$A$1>1"] },
        ],
      } as ExcelJS.ConditionalFormattingOptions)
      renameSheet(workbook, data, name)
      const check = (subject: ExcelJS.Workbook) => {
        expect(subject.worksheets[0].name).toBe(name)
        expect([...calculateWorkbook(subject).values()]).toEqual([10, 3, 6])
        const rest = JSON.stringify([
          subject.worksheets[1].getCell("B1").dataValidation.formulae,
          subject.worksheets[1].model,
          subject.definedNames.model,
        ])
        expect(rest).not.toContain("Sheet1")
      }
      check(workbook)
      check(await readWorkbook(await writeWorkbook(workbook)))
    }
  )

  it("does not shift a name that looks like a cell in shared formulas", async () => {
    const workbook = book()
    const [data, report] = workbook.worksheets
    data.getCell("A2").value = 7
    report.getCell("A1").value = {
      formula: "Sheet1!A1",
      shareType: "shared",
      ref: "A1:A2",
    } as ExcelJS.CellFormulaValue
    report.getCell("A2").value = {
      sharedFormula: "A1",
    } as ExcelJS.CellSharedFormulaValue
    expect(formula(workbook, "A2")).toBe("Sheet1!A2")
    renameSheet(workbook, data, "Q1 plan")
    expect(formula(workbook, "A1")).toBe("'Q1 plan'!A1")
    expect(formula(workbook, "A2")).toBe("'Q1 plan'!A2")
    expect([...calculateWorkbook(workbook).values()]).toEqual([5, 7])
    const saved = await readWorkbook(await writeWorkbook(workbook))
    expect(formula(saved, "A1")).toBe("'Q1 plan'!A1")
    expect(formula(saved, "A2")).toBe("'Q1 plan'!A2")
    expect([...calculateWorkbook(saved).values()]).toEqual([5, 7])
  })

  it("keeps the results of a real file with shared formulas", async () => {
    const file = readFileSync(
      "scripts/tests/fixtures/workbooks/poi/shared_formulas.xlsx"
    )
    const workbook = await readWorkbook(new Uint8Array(file).buffer)
    const before = [...calculateWorkbook(workbook).values()]
    renameSheet(workbook, workbook.worksheets[0], "Renamed sheet")
    expect([...calculateWorkbook(workbook).values()]).toEqual(before)
  })

  it.each([
    ['INDIRECT("Sheet1!A1")'],
    ['INDIRECT("\'"&"sheet1"&"\'!A1")'],
    ['HYPERLINK("#Sheet1!A1","Go")'],
  ])("refuses, changing nothing, when %s names the sheet", (text) => {
    const workbook = book()
    workbook.worksheets[1].getCell("C3").value = { formula: text }
    expect(() =>
      renameSheet(workbook, workbook.worksheets[0], "Plans")
    ).toThrow(
      "The formula in Report, cell C3, has “Sheet1” written inside quotes"
    )
    expect(workbook.worksheets[0].name).toBe("Sheet1")
  })

  it("refuses, changing nothing, when a dropdown names the sheet in quotes", () => {
    const workbook = book()
    const [data, report] = workbook.worksheets
    report.getCell("A1").value = { formula: "Sheet1!A1" }
    report.getCell("B1").dataValidation = {
      type: "list",
      formulae: ['INDIRECT("Sheet1!A1")'],
    }
    expect(() => renameSheet(workbook, data, "Plans")).toThrow(
      "A dropdown, formatting rule or named range has “Sheet1”"
    )
    expect(formula(workbook, "A1")).toBe("Sheet1!A1")
  })

  it.each([
    'INDIRECT("Sheet10!A1")',
    'HYPERLINK("https://example.com/sheet1","Sheet1")',
    '"See Sheet1!"',
  ])("does not mind %s", (text) => {
    const workbook = book()
    workbook.worksheets[1].getCell("C3").value = { formula: text }
    renameSheet(workbook, workbook.worksheets[0], "Plans")
    expect(formula(workbook, "C3")).toBe(text)
  })

  it("says what is wrong with a name", () => {
    const workbook = book()
    const [data, report] = workbook.worksheets
    const attempt = (name: string) => () => renameSheet(workbook, data, name)
    expect(attempt("report")).toThrow("already named “Report”")
    report.state = "hidden"
    expect(attempt("report")).toThrow("A hidden sheet is already named")
    expect(attempt("a/b")).toThrow("can't contain")
    expect(attempt("x".repeat(32))).toThrow("up to 31 characters")
    expect(attempt("'a")).toThrow("apostrophe")
    expect(attempt("history")).toThrow("“History”")
    expect(data.name).toBe("Sheet1")
  })

  it("takes a change of letter case only", () => {
    const workbook = book()
    renameSheet(workbook, workbook.worksheets[0], "SHEET1")
    expect(workbook.worksheets[0].name).toBe("SHEET1")
    expect(sheetNameTaken(workbook, "sheet1")).toBe(true)
  })
})
