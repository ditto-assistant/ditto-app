import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")
const tokens = readFileSync(resolve("src/components/v2/v2-tokens.css"), "utf8")

describe("V2 mobile dock geometry", () => {
  it("sizes the dock from one token pair", () => {
    expect(tokens).toContain("--v2-mobile-dock-height: 52px")
    expect(tokens).toContain("--v2-mobile-dock-search: 52px")
  })

  // The dock used to be written three times over: two legacy mobile blocks and
  // the command-region block, each with its own
  // hardcoded pixels. They drifted (58 / 63 / 62), so the token was decorative
  // and shrinking the dock meant hunting every copy. Every rule reads the
  // token now.
  // Selectors that END at the dock element, so descendant rules that size an
  // icon or a pill are left out of the height check.
  const dockRules = [
    ...styles.matchAll(/[^{}]*\.v2-(?:tab-bar|dock-cluster)\s*\{([\s\S]*?)\}/g),
  ].map((match) => match[1])

  it("matches every dock rule in the sheet", () => {
    expect(dockRules.length).toBeGreaterThanOrEqual(6)
  })

  it("never hardcodes a dock height", () => {
    for (const rule of dockRules) {
      expect(rule).not.toMatch(/(?:min-)?height:\s*\d/)
    }
  })

  it("never hardcodes the detached search diameter", () => {
    const searchRules = [
      ...styles.matchAll(
        /\.v2-tab-button\.is-detached-temporary \{([\s\S]*?)\}/g
      ),
    ].map((match) => match[1])
    expect(searchRules.length).toBeGreaterThanOrEqual(3)
    for (const rule of searchRules) {
      expect(rule).not.toMatch(/width:\s*\d/)
    }
  })

  it("reserves only the active composer row now that primary navigation lives in the drawer", () => {
    const commandRegion = styles.match(
      /\.v2-product-shell \.v2-mobile-command-region \{([^}]*)\}/
    )?.[1]
    expect(commandRegion).toContain("grid-template-rows: auto;")
    expect(commandRegion).toContain("row-gap: 0;")
    expect(commandRegion).not.toContain("--v2-mobile-dock-height")
    const feed = readFileSync(resolve("src/components/ChatFeed.tsx"), "utf8")
    expect(feed).not.toContain("V2MobileNavigation")
    expect(styles).toMatch(
      /\.v2-product-shell \.v2-mobile-command-region\.is-composer-hidden \{\s*display: none;/
    )
  })

  it("keeps every dock control above the 44px touch minimum", () => {
    // 52px cluster minus its 3px padding leaves a 46px row for the pills, and
    // the detached search is the full 52px circle.
    expect(styles).toMatch(
      /html:not\(\.dark\) \.v2-product-shell \.v2-dock-cluster \.v2-tab-button \{[\s\S]*?min-height: 46px;/
    )
  })

  it("does not add fixed space below the native iOS dock", () => {
    expect(styles).toMatch(
      /body\.platform-native\.platform-ios\s+\.v2-product-shell\s+\.v2-mobile-command-region \{[\s\S]*?padding-bottom: env\(safe-area-inset-bottom, 0px\);/
    )
  })
})
