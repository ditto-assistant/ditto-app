import { describe, expect, it } from "vitest"

import { clipboardFiles, textBesideFiles } from "./clipboardFiles"

const pdf = new File(["%PDF"], "Q3 report.pdf", { type: "application/pdf" })
const png = new File(["x"], "image.png", { type: "image/png" })
const csv = new File(["a,b"], "résumé.csv", { type: "text/csv" })

const clipboard = (value: {
  files?: File[]
  items?: Array<{ kind: string; getAsFile: () => File | null }>
  text?: string
  html?: string
}) =>
  ({
    files: value.files ?? [],
    items: value.items ?? [],
    getData: (type: string) =>
      (type === "text/html" ? value.html : value.text) ?? "",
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

  it("leaves out a picture of the copied text", () => {
    const cells = { text: "A\tB", html: "<table><tr><td>A</td></tr></table>" }
    expect(clipboardFiles(clipboard({ files: [png], ...cells }))).toEqual([])
    expect(clipboardFiles(clipboard({ files: [pdf], ...cells }))).toEqual([pdf])
  })

  it.each([
    ["comes from a web page", { html: '<img src="https://x.test/a.png">' }],
    ["is part of the copied text", { text: "Hi", html: "<p>Hi <img></p>" }],
    ["comes with text of unknown origin", { text: "Hi" }],
  ])("keeps a picture that %s", (_label, value) => {
    expect(clipboardFiles(clipboard({ files: [png], ...value }))).toEqual([png])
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

  it("drops the address of a copied picture", () => {
    const text = "https://x.test/a.png"
    expect(textBesideFiles(clipboard({ text }), [png])).toBe("")
    expect(textBesideFiles(clipboard({ text }), [pdf])).toBe(text)
  })

  it("keeps text that says something else", () => {
    const text = "Please read\nQ3 report.pdf"
    expect(textBesideFiles(clipboard({ text }), [pdf])).toBe(text)
  })
})
