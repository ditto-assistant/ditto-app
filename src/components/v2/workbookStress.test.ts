import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import JSZip from "jszip"
import {
  newWorkbook,
  calculateWorkbook,
  readWorkbook,
  writeWorkbook,
  applyEdits,
} from "./workbookEngine"

describe("large business workbook round trips", () => {
  it("calculates and preserves 45000 cells at the 5000-row boundary", async () => {
    const book = newWorkbook(),
      sheet = book.worksheets[0]
    for (let row = 1; row <= 5000; row++) {
      for (let col = 1; col <= 8; col++)
        sheet.getCell(row, col).value = row * col
      sheet.getCell(row, 9).value = { formula: `SUM(A${row}:H${row})` }
    }
    sheet.getCell("I5000").numFmt = "$#,##0.00"
    const start = performance.now()
    const values = calculateWorkbook(book)
    const calculatedMs = performance.now() - start
    expect(values.get(`${sheet.name}!I1`)).toBe(36)
    expect(values.get(`${sheet.name}!I5000`)).toBe(180000)
    applyEdits(book, [{ sheet: sheet.name, address: "A5000", value: 7 }])
    const bytes = await writeWorkbook(book)
    const zip = await JSZip.loadAsync(bytes)
    const xml = await zip.file("xl/worksheets/sheet1.xml")!.async("string")
    // Inspect actual XLSX values independently of the application importer.
    expect(xml).toMatch(
      /<c\b[^>]*r="I5000"[^>]*>\s*<f>SUM\(A5000:H5000\)<\/f><v>175007<\/v>/
    )
    const reopened = await readWorkbook(bytes)
    expect(reopened.worksheets[0].getCell("I5000").formula).toBe(
      "SUM(A5000:H5000)"
    )
    expect(reopened.worksheets[0].getCell("I5000").result).toBe(175007)
    expect(reopened.worksheets[0].getCell("I5000").numFmt).toBe("$#,##0.00")
    expect(reopened.worksheets[0].actualRowCount).toBe(5000)
    const metricsDirectory = join(process.cwd(), ".tmp", "workbook-stress")
    mkdirSync(metricsDirectory, { recursive: true })
    writeFileSync(
      join(metricsDirectory, "metrics.json"),
      JSON.stringify({
        rows: 5000,
        cells: 45000,
        calculatedMs: Math.round(calculatedMs),
        roundTripMs: Math.round(performance.now() - start),
        bytes: bytes.byteLength,
      })
    )
  }, 60000)
  it("rejects corrupted XLSX data without inventing an empty workbook", async () => {
    await expect(
      readWorkbook(new TextEncoder().encode("not an XLSX ZIP").buffer)
    ).rejects.toThrow()
  })
})
