import { describe, expect, it } from "vitest"
import { fileMatchesAccept } from "./accept"

const file = (name: string, type = "") => new File(["x"], name, { type })

describe("fileMatchesAccept", () => {
  it("matches by extension (case-insensitive)", () => {
    expect(fileMatchesAccept(file("export.zip"), ".zip,.jex")).toBe(true)
    expect(fileMatchesAccept(file("Notes.JEX"), ".zip,.jex")).toBe(true)
  })

  it("rejects an unsupported single file", () => {
    expect(fileMatchesAccept(file("resume.pdf"), ".zip,.jex")).toBe(false)
    expect(fileMatchesAccept(file("photo.png"), ".zip")).toBe(false)
  })

  it("matches by MIME type token", () => {
    expect(
      fileMatchesAccept(file("x", "application/zip"), "application/zip")
    ).toBe(true)
  })

  it("accepts anything when the list is empty", () => {
    expect(fileMatchesAccept(file("whatever.pdf"), "")).toBe(true)
    expect(fileMatchesAccept(file("whatever.pdf"), "  , ")).toBe(true)
  })
})
