import { describe, expect, it } from "vitest"
import { fileNamesForNotice, isMarkdownFilename } from "./attachmentNames"

const t = ((text: string, values?: Record<string, unknown>) =>
  text.replace(/\{\{(\w+)\}\}/g, (_, key) =>
    String(values?.[key])
  )) as unknown as Parameters<typeof fileNamesForNotice>[1]
const files = (...names: string[]) => names.map((name) => ({ name }))

describe("fileNamesForNotice", () => {
  it("lists up to three names and counts the rest", () => {
    expect(fileNamesForNotice(files("a.zip"), t)).toBe("a.zip")
    expect(
      fileNamesForNotice(files("a.zip", "b.exe", "c.iso", "d.bin", "e.dmg"), t)
    ).toBe("a.zip, b.exe, c.iso, 2 more")
  })

  it("keeps the ending of a long name", () => {
    const name = fileNamesForNotice(files(`${"x".repeat(200)}.zip`), t)
    expect(name.length).toBe(48)
    expect(name).toMatch(/…x+\.zip$/)
  })
})

describe("isMarkdownFilename", () => {
  it.each([
    undefined,
    "",
    "pasted text",
    "v1.2",
    "a.md",
    "a.MDX",
    "a.markdown",
  ])("takes %s as Markdown", (name) =>
    expect(isMarkdownFilename(name)).toBe(true)
  )
  it.each(["a.txt", "a.LOG", "a.ini", "notes.md.log"])(
    "takes %s as plain text",
    (name) => expect(isMarkdownFilename(name)).toBe(false)
  )
})
