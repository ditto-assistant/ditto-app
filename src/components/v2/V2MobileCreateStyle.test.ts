import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")

describe("mobile directory Create control", () => {
  it("keeps the themed 44px button treatment after the global icon reset", () => {
    const start = styles.indexOf("/* The drawer's primary Create action")
    expect(start).toBeGreaterThan(styles.indexOf("/* App-wide icon controls"))
    const rule = styles.slice(start)
    expect(rule).toContain("@media (max-width: 1023px)")
    expect(rule).toContain(
      ".v2-mobile-app-menu .v2-chat-contacts__toolbar .v2-create-control.is-compact"
    )
    expect(rule).toContain("min-width: 44px;")
    expect(rule).toContain("min-height: 44px;")
    expect(rule).toContain("border: 1px solid var(--v2-line) !important;")
    expect(rule).toContain("background: var(--v2-raised) !important;")
    expect(rule).toContain("box-shadow: var(--v2-focus-ring) !important;")
  })
})
