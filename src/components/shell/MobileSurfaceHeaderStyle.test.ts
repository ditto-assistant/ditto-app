import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/shell/app.css"), "utf8")
const tokens = readFileSync(resolve("src/components/shell/tokens.css"), "utf8")

describe("V2 mobile surface header rhythm", () => {
  it("uses one height token for Chats, Folders, and Social", () => {
    const mobileHeaderContract = styles.match(
      /\/\* Mobile destinations share one content-header rhythm[\s\S]*?html\.dark\s+\.product-shell/
    )?.[0]

    expect(tokens).toContain("--app-mobile-surface-header: 56px")
    expect(mobileHeaderContract).toContain(".thread-directory > header")
    expect(mobileHeaderContract).toContain(".storage-folders > header")
    expect(mobileHeaderContract).toContain(".friends-header")
    expect(mobileHeaderContract).toContain(
      "min-height: var(--app-mobile-surface-header)"
    )
  })

  it("removes route-specific top insets below the shared shell header", () => {
    expect(styles).toMatch(/\.home-surface\s*\{[\s\S]*?padding-block-start: 0;/)
    expect(styles).toMatch(
      /\.files-surface \.depth-scroll\s*\{[\s\S]*?padding-block-start: 0;/
    )
    expect(styles).toMatch(
      /\.friends-surface > \.depth-scroll\s*\{[\s\S]*?padding-block-start: var\(--app-space-2\);/
    )
    expect(styles).toMatch(
      /\.friends-surface \.segmented\s*\{[\s\S]*?margin-block-start: 0;/
    )
  })

  it("adds an iOS buffer above the aligned Friends controls", () => {
    expect(styles).toMatch(
      /body\.platform-ios\s+\.product-shell\s+\.friends-header \{[\s\S]*?min-height: calc\(var\(--app-mobile-surface-header\) \+ var\(--app-space-2\)\);[\s\S]*?padding-block: calc\(1px \+ var\(--app-space-2\)\) 1px;/
    )
  })

  it("gives connected chats one mobile title bar without dropping controls", () => {
    const connectorHeaderContract = styles.match(
      /\.shell-header\[data-mobile-thread-layout="connector"\][\s\S]*?\.card-indicator-anchor \{[\s\S]*?\n  \}/
    )?.[0]

    expect(connectorHeaderContract).toContain(
      "grid-template-columns: 44px minmax(0, 1fr) minmax(144px, 180px) auto"
    )
    expect(connectorHeaderContract).toContain("> .workspace-context")
    expect(connectorHeaderContract).toContain("> .card-indicator-anchor")
    expect(styles).toMatch(
      /\.shell-header \{[\s\S]*?min-height: calc\(64px \+ env\(safe-area-inset-top\)\);[\s\S]*?padding: env\(safe-area-inset-top\) 16px 0;/
    )
  })
})

it("keeps multiline skip links clear of header controls until focused", () => {
  const link = styles.match(/\.skip-link\s*\{([^}]*)\}/)?.[1]
  expect(link).toContain("transform: translateY(calc(-100% - 8px))")
  expect(styles).toMatch(
    /\.skip-link:focus-visible\s*\{\s*transform: translateY\(0\)/
  )
})
