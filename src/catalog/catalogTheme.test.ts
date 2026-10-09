import { describe, expect, it } from "vitest"
import { normalizeCatalogTheme } from "./catalogTheme"

describe("catalog theme input", () => {
  it("only admits the two theme tokens from URL and form input", () => {
    expect(normalizeCatalogTheme("light")).toBe("light")
    expect(normalizeCatalogTheme("dark")).toBe("dark")
    for (const input of [
      null,
      "",
      "LIGHT",
      '"><img src=x onerror=alert(1)>',
      "dark onclick=alert(1)",
    ]) {
      expect(normalizeCatalogTheme(input)).toBe("dark")
    }
  })
})
