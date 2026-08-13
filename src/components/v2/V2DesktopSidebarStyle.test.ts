import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")

describe("V2 desktop rail style contract", () => {
  it("gives the rail its own column instead of collapsing the sidebar away", () => {
    expect(styles).toMatch(
      /\.v2-product-shell\.has-desktop-global-rail \{[\s\S]*?grid-template-columns: 82px minmax\(0, 1fr\);/
    )
  })

  it("dresses the rail in the same panel material as the sidebar", () => {
    // Both live in the dark-mode panel rule and the light-mode shadow rule, so
    // the two columns read as one object in either theme.
    expect(styles).toMatch(
      /\.v2-desktop-sidebar,\s*\n\s*\.v2-desktop-global-rail,\s*\n\s*\.v2-shell-stage \{/
    )
    expect(styles).toMatch(
      /html:not\(\.dark\) \.v2-product-shell \.v2-desktop-global-rail,/
    )
  })

  it("keeps the memory dropdown compact in the rail", () => {
    expect(styles).toMatch(
      /\.v2-global-rail-workspace \.v2-workspace-trigger \{[\s\S]*?min-height: 44px;/
    )
    expect(styles).toMatch(
      /\.v2-workspace-context\.is-compact[\s\S]*?:is\(\.v2-workspace-trigger-label, \.v2-workspace-trigger-caret\) \{[\s\S]*?display: none;/
    )
  })

  it("keeps rail controls at the 44px touch-target minimum", () => {
    expect(styles).toMatch(
      /\.v2-global-rail-header \.v2-avatar-button,[\s\S]*?\.v2-global-rail-expand \{[\s\S]*?min-height: 44px;/
    )
  })

  it("retires the collapsed-sidebar trigger the rail replaced", () => {
    expect(styles).not.toContain("v2-collapsed-sidebar-trigger")
    expect(styles).not.toContain("is-desktop-sidebar-collapsed")
  })
})
