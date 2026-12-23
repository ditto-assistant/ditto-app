import { describe, expect, it } from "vitest"
import {
  compatibleWorkbook,
  expandWorkbookFormula,
  workbookText,
} from "./workbookCompatibility"
import { readWorkbook, writeWorkbook } from "./workbookEngine"

describe("scoped defined names", () => {
  it("retains global ranges and same-named local expressions through XLSX persistence", async () => {
    const book = compatibleWorkbook()
    book.addWorksheet("Budget").getCell("A1").value = 10
    const names = [
      { name: "Tax", ranges: ["Budget!$A$1"] },
      { name: "Tax", ranges: ["0.2"], localSheetId: 0 },
    ]
    book.definedNames.model = names
    expect(book.definedNames.model).toHaveLength(2)
    const restored = await readWorkbook(await writeWorkbook(book))
    expect(restored.definedNames.model).toEqual(expect.arrayContaining(names))
  })
  it("does not produce chained ranges by expanding either named operand of colon", () => {
    const book = compatibleWorkbook()
    book.addWorksheet("Budget")
    book.definedNames.model = [{ name: "MyName", ranges: ["Budget!$A$1:$A$5"] }]
    expect(expandWorkbookFormula(book, "SUM(MyName:B1)", "Budget")).toBe(
      "SUM(MyName:B1)"
    )
    expect(expandWorkbookFormula(book, "SUM(B1:MyName)", "Budget")).toBe(
      "SUM(B1:MyName)"
    )
    expect(expandWorkbookFormula(book, "SUM(MyName)", "Budget")).toBe(
      "SUM(Budget!$A$1:$A$5)"
    )
  })
})

describe("late meridiem literal regression", () => {
  it.each([
    ["h:mm a/p \\A", "12:00 p A"],
    ['h:mm a/p "P"', "12:00 p P"],
    ['h:mm a/p "A P"', "12:00 p A P"],
  ])("preserves literal case in %s", (format, expected) => {
    expect(workbookText(0.5, format, false)).toBe(expected)
  })
  it("preserves uppercase AM/PM and plain literal formats", () => {
    expect(workbookText(0.5, 'h:mm AM/PM "A"', false)).toBe("12:00 PM A")
    expect(workbookText(0.5, '"A P"', false)).toBe("A P")
  })
})
