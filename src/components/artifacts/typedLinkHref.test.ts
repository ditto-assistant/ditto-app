import { describe, expect, it } from "vitest"
import { typedLinkHref } from "./typedLinkHref"

describe("typedLinkHref", () => {
  it.each([
    ["example.com/page", "https://example.com/page"],
    ["  www.example.com ", "https://www.example.com"],
    ["example.com?q=a:b", "https://example.com?q=a:b"],
    ["example.com:8080/page", "https://example.com:8080/page"],
    ["me@example.com", "mailto:me@example.com"],
  ])("completes %s", (typed, href) => {
    expect(typedLinkHref(typed)).toBe(href)
  })

  it.each([
    "https://example.com/page",
    "http://example.com",
    "HTTPS://example.com",
    "mailto:me@example.com",
    "/files/all",
    "#summary",
    "../notes.md",
  ])("keeps %s", (typed) => {
    expect(typedLinkHref(typed)).toBe(typed)
  })

  it.each([
    "",
    "   ",
    "https://",
    "example",
    "localhost:3000",
    "two words.com",
    "javascript:alert(1)",
    "javascript:alert(1.5)",
    "java\tscript:alert(1)",
    "data:text/html,<b>hi</b>",
    "vbscript:msgbox(1)",
    "file:///etc/passwd",
    "user:secret@example.com",
  ])("refuses %j", (typed) => {
    expect(typedLinkHref(typed)).toBeUndefined()
  })
})
