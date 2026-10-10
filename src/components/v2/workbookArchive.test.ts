import { Inflate, strToU8, zipSync } from "fflate"
import { afterEach, expect, it, vi } from "vitest"
import {
  assertWorkbookArchive,
  WORKBOOK_ARCHIVE_LIMITS,
} from "./workbookArchive"
import { newWorkbook, readWorkbook } from "./workbookEngine"
import * as compatibility from "./workbookCompatibility"

afterEach(() => vi.restoreAllMocks())
const buffer = (bytes: Uint8Array) => new Uint8Array(bytes).buffer
const lieAboutExpandedSizes = (bytes: Uint8Array) => {
  const result = bytes.slice()
  const view = new DataView(result.buffer)
  for (let offset = 0; offset + 46 <= result.length; offset++) {
    const signature = view.getUint32(offset, true)
    if (signature === 0x04034b50 && view.getUint32(offset + 22, true) > 8192)
      view.setUint32(offset + 22, 1, true)
    if (signature === 0x02014b50 && view.getUint32(offset + 24, true) > 8192)
      view.setUint32(offset + 24, 1, true)
  }
  return buffer(result)
}

it("bounds actual inflated bytes even when ZIP sizes lie", () => {
  const zip = zipSync({ "xl/sharedStrings.xml": new Uint8Array(100_000) })
  expect(zip.byteLength).toBeLessThan(1000)
  expect(() =>
    assertWorkbookArchive(lieAboutExpandedSizes(zip), {
      entries: 10,
      entryBytes: 8192,
      totalBytes: 16384,
    })
  ).toThrow("safe import limit")
})
it("bounds the aggregate across entries and accepts exact actual boundaries", () => {
  const zip = buffer(
    zipSync({ "a.xml": new Uint8Array(4096), "b.xml": new Uint8Array(4096) })
  )
  expect(() =>
    assertWorkbookArchive(zip, {
      entries: 2,
      entryBytes: 4096,
      totalBytes: 8192,
    })
  ).not.toThrow()
  expect(() =>
    assertWorkbookArchive(zip, {
      entries: 2,
      entryBytes: 4096,
      totalBytes: 8191,
    })
  ).toThrow("safe import limit")
  expect(() =>
    assertWorkbookArchive(zip, {
      entries: 1,
      entryBytes: 4096,
      totalBytes: 8192,
    })
  ).toThrow("invalid ZIP")
  const dishonest = lieAboutExpandedSizes(
    zipSync({ "a.xml": new Uint8Array(4096), "b.xml": new Uint8Array(9000) })
  )
  expect(() =>
    assertWorkbookArchive(dishonest, {
      entries: 2,
      entryBytes: 10000,
      totalBytes: 12000,
    })
  ).toThrow("safe import limit")
})
it("rejects expanded worksheet data before ExcelJS materialization", async () => {
  const zip = zipSync({
    "xl/workbook.xml": strToU8("<workbook/>"),
    "xl/worksheets/sheet1.xml": new Uint8Array(
      WORKBOOK_ARCHIVE_LIMITS.entryBytes * 3
    ),
  })
  expect(zip.byteLength).toBeLessThan(200_000)
  const workbook = newWorkbook()
  vi.spyOn(compatibility, "compatibleWorkbook").mockReturnValue(workbook)
  vi.spyOn(compatibility, "restoreExpressionNames").mockResolvedValue()
  const load = vi.spyOn(workbook.xlsx, "load").mockResolvedValue(workbook)
  const inflate = vi.spyOn(Inflate.prototype, "push")
  await expect(readWorkbook(lieAboutExpandedSizes(zip))).rejects.toThrow(
    "safe import limit"
  )
  expect(load).not.toHaveBeenCalled()
  expect(inflate.mock.calls.length).toBeLessThan(
    Math.floor(zip.byteLength / 1024)
  )
  expect(inflate.mock.calls.at(-1)?.[1]).toBe(false)
})

it("accepts an exported workbook Buffer view without inspecting surrounding bytes", async () => {
  const exported = await newWorkbook().xlsx.writeBuffer()
  const padded = new Uint8Array(exported.byteLength + 8)
  padded.set(new Uint8Array(exported), 4)
  const view = padded.subarray(4, -4)
  expect(() =>
    assertWorkbookArchive(view as unknown as ArrayBuffer)
  ).not.toThrow()
  expect(() => assertWorkbookArchive(padded.buffer)).toThrow("invalid ZIP")
  await expect(readWorkbook(exported)).resolves.toBeDefined()
})
