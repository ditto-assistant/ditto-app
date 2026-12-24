import { describe, expect, it } from "vitest"

import { clipboardFiles, textBesideFiles } from "./clipboardFiles"

const pdf = new File(["%PDF"], "Q3 report.pdf", { type: "application/pdf" })
const csv = new File(["a,b"], "résumé.csv", { type: "text/csv" })

const clipboard = (value: {
  files?: File[]
  items?: Array<{ kind: string; getAsFile: () => File | null }>
  text?: string
}) =>
  ({
    files: value.files ?? [],
    items: value.items ?? [],
    getData: () => value.text ?? "",
  }) as unknown as DataTransfer

describe("clipboardFiles", () => {
  it("reads the file list, or the items when the list is empty", () => {
    const items = [
      { kind: "string", getAsFile: () => null },
      { kind: "file", getAsFile: () => pdf },
    ]
    expect(clipboardFiles(clipboard({ files: [csv], items }))).toEqual([csv])
    expect(clipboardFiles(clipboard({ items }))).toEqual([pdf])
    expect(clipboardFiles(null)).toEqual([])
  })
})

describe("textBesideFiles", () => {
  it.each([
    ["a Finder name", "Q3 report.pdf"],
    ["several names", "Q3 report.pdf\rre\u0301sume\u0301.csv"],
    ["paths", "/home/me/Q3 report.pdf\n/home/me/résumé.csv\n"],
    ["file URLs", "file:///home/me/Q3%20report.pdf"],
    ["nothing", ""],
  ])("drops %s", (_label, text) => {
    expect(textBesideFiles(clipboard({ text }), [pdf, csv])).toBe("")
  })

  it("keeps text that says something else", () => {
    const text = "Please read\nQ3 report.pdf"
    expect(textBesideFiles(clipboard({ text }), [pdf])).toBe(text)
  })
})
