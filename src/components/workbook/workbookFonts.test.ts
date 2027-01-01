import { expect, it } from "vitest"
import { newWorkbook, readWorkbook, writeWorkbook } from "./workbookEngine"
import { cellFontName, cellFontStack } from "./workbookFonts"

it("shows a formatted cell in the same font before and after it is saved", async () => {
  const book = newWorkbook()
  const [sheet] = book.worksheets
  const percent = sheet.getCell("A1")
  percent.value = 0.6
  percent.numFmt = "0%"
  sheet.getCell("A2").value = 3
  const chosen = sheet.getCell("A3")
  chosen.value = 4
  chosen.font = { name: "Calibri" }
  const before = ["A1", "A2", "A3"].map((at) =>
    cellFontName(sheet.getCell(at).font)
  )

  const reopened = await readWorkbook(
    (await writeWorkbook(book)) as ArrayBuffer
  )
  const saved = reopened.worksheets[0]
  // The file really names Calibri here, which is what used to show.
  expect(saved.getCell("A1").font.name).toBe("Calibri")
  expect(
    ["A1", "A2", "A3"].map((at) => cellFontName(saved.getCell(at).font))
  ).toEqual(before)
  expect(before).toEqual(["Arial", "Arial", "Calibri"])
})

it("falls back to a similar font", () => {
  expect(cellFontStack(undefined)).toBe('"Arial", Arial, sans-serif')
  expect(cellFontStack({ name: "Calibri" })).toMatch(/sans-serif$/)
  expect(cellFontStack({ name: "Times New Roman" })).toMatch(/, serif$/)
  expect(cellFontStack({ name: "PT Sans" })).toMatch(/sans-serif$/)
  expect(cellFontStack({ name: "Courier New" })).toMatch(/monospace$/)
})
