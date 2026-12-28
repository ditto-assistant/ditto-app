import { describe, expect, it } from "vitest"
import { parseUrl } from "./parseUrl"

describe("parseUrl", () => {
  it("parses absolute addresses, and relative ones against a base", () => {
    expect(parseUrl("https://example.com/a")?.href).toBe(
      "https://example.com/a"
    )
    expect(parseUrl("/b?c=1", "https://example.com/a")?.href).toBe(
      "https://example.com/b?c=1"
    )
  })

  it("returns undefined for an address it can't parse", () => {
    expect(parseUrl("/b")).toBeUndefined()
    expect(parseUrl("not a url")).toBeUndefined()
    expect(parseUrl("https://", "https://example.com")).toBeUndefined()
  })
})
