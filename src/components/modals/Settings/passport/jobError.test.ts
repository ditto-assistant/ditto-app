import { describe, expect, it } from "vitest"
import { exportJobErrorMessage, importJobErrorMessage } from "./jobError"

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

describe("exportJobErrorMessage", () => {
  it.each([
    ["job timed out", /longer than expected/],
    [
      "passport: workspace access revoked: job is no longer runnable",
      /no longer have access/,
    ],
    ["upload export: s3 bucket-name 403", /couldn’t finish this export/],
    ["", /couldn’t finish this export/],
  ])("maps %j", (reason, expected) => {
    const message = exportJobErrorMessage(reason, t)
    expect(message).toMatch(expected)
    expect(message).not.toMatch(/passport:|s3|revoked/)
  })
})
