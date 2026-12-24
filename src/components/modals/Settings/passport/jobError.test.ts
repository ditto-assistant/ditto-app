import { describe, expect, it } from "vitest"
import { importJobErrorMessage } from "./jobError"

const t = (text: string) => text

describe("importJobErrorMessage", () => {
  it.each([
    ["job timed out", "paste", /timed out/],
    [
      "passport: parse failed: This export is too large to import. Reference: abc",
      "chatgpt",
      /archive is too large/,
    ],
    [
      "passport: parse failed: normalize chatgpt: zip: not a valid zip file",
      "chatgpt",
      /couldn’t read this export/,
    ],
    [
      "passport: parse failed: normalize paste: paste payload has no memories",
      "paste",
      /couldn’t find memories in this JSON/,
    ],
    ["load staged bundle: s3 403", "claude", /couldn’t finish this import/],
    ["", "claude", /couldn’t finish this import/],
  ])("maps %j from %s", (reason, vendor, expected) => {
    const message = importJobErrorMessage(reason, vendor, t)
    expect(message).toMatch(expected)
    expect(message).not.toMatch(/passport:|normalize|s3/)
  })
})
