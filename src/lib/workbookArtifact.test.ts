import { describe, expect, it } from "vitest"
import { isWorkbookRecord, workbookSourceURL } from "./workbookArtifact"

const copy = {
  title: "Budget copy.xlsx",
  path: "workbooks/1b2f copy.md",
  fileType: "md",
}
const url = "https://files.test/me/workbooks/budget.xlsx"
const record = (source = "", cells = '{"sheets":[]}') =>
  `# Budget.xlsx\n\n${source}Excel workbook. Download: ${url}\n\n\`\`\`json\n${cells}\n\`\`\``

describe("isWorkbookRecord", () => {
  it("trusts the metadata before the text is there", () => {
    const metadata = { workbookFormat: "xlsx" }
    expect(isWorkbookRecord({ ...copy, metadata }, undefined)).toBe(true)
  })

  it.each([
    ["saved from the editor", record(`[workbook-source]: ${url}\n\n`)],
    ["uploaded and never edited", record()],
    ["with cells the server wrapped", record("", '{"sheets":[{"a":\n"b"}]}')],
    ["never saved", ""],
  ])("recognises a copy without metadata: %s", (_, content) => {
    expect(isWorkbookRecord(copy, content)).toBe(true)
  })

  it("recognises a long record whose read was cut short", () => {
    const start = record().slice(0, -10)
    expect(isWorkbookRecord(copy, start, true)).toBe(true)
    expect(isWorkbookRecord(copy, start)).toBe(false)
  })

  it.each([
    ["whose text isn't loaded", copy, undefined],
    ["with text added after the cells", copy, `${record()}\n\nMy notes`],
    ["with other text", copy, "# Budget.xlsx\n\nMy notes"],
    ["that is empty", { ...copy, title: "Notes" }, ""],
    [
      "that only quotes a record",
      { ...copy, path: "a.md", title: "a" },
      record(),
    ],
  ])("leaves a document alone %s", (_, file, content) => {
    expect(isWorkbookRecord(file, content)).toBe(false)
  })
})

describe("workbookSourceURL", () => {
  it("finds the file of an uploaded workbook's copy", () => {
    expect(workbookSourceURL(record(), undefined)).toBe(url)
  })

  it("prefers the last save, then the metadata", () => {
    const saved = "https://files.test/me/workbooks/saved.xlsx"
    const metadata = { workbookFileURL: "https://files.test/me/first.xlsx" }
    expect(
      workbookSourceURL(record(`[workbook-source]: ${saved}\n\n`), metadata)
    ).toBe(saved)
    expect(workbookSourceURL(record(), metadata)).toBe(metadata.workbookFileURL)
  })
})
