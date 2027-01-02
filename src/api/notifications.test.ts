import { describe, expect, it } from "vitest"
import { InboxRowSchema, normalizeInboxRow } from "./notifications"

const href = (value: unknown) =>
  normalizeInboxRow(
    InboxRowSchema.parse({
      id: "n-1",
      type: "system",
      metadata: { href: value },
    })
  ).href

describe("normalizeInboxRow", () => {
  it("keeps a link into the app", () => {
    expect(href("/settings/apps?tab=mcp")).toBe("/settings/apps?tab=mcp")
  })

  it.each([
    "javascript:void(0)",
    "data:text/html,x",
    "https://example.com/",
    "//example.com/",
    "/.//example.com/",
    7,
  ])("drops %j", (value) => {
    expect(href(value)).toBe("")
  })
})
