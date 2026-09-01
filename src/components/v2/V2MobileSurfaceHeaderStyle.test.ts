import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")
const tokens = readFileSync(resolve("src/components/v2/v2-tokens.css"), "utf8")

describe("V2 mobile surface header rhythm", () => {
  it("uses one height token for Chats, Folders, and Social", () => {
    const mobileHeaderContract = styles.match(
      /\/\* Mobile destinations share one content-header rhythm[\s\S]*?html\.dark\s+\.v2-product-shell/
    )?.[0]

    expect(tokens).toContain("--v2-mobile-surface-header: 56px")
    expect(mobileHeaderContract).toContain(".v2-thread-directory > header")
    expect(mobileHeaderContract).toContain(".v2-storage-folders > header")
    expect(mobileHeaderContract).toContain(".v2-friends-header")
    expect(mobileHeaderContract).toContain(
      "min-height: var(--v2-mobile-surface-header)"
    )
  })

  it("removes route-specific top insets below the shared shell header", () => {
    expect(styles).toMatch(
      /\.v2-home-surface\s*\{[\s\S]*?padding-block-start: 0;/
    )
    expect(styles).toMatch(
      /\.v2-files-surface \.v2-depth-scroll\s*\{[\s\S]*?padding-block-start: 0;/
    )
    expect(styles).toMatch(
      /\.v2-friends-surface > \.v2-depth-scroll\s*\{[\s\S]*?padding-block-start: var\(--v2-space-2\);/
    )
    expect(styles).toMatch(
      /\.v2-friends-surface \.v2-segmented\s*\{[\s\S]*?margin-block-start: 0;/
    )
  })

  it("adds an iOS buffer above the aligned Friends controls", () => {
    expect(styles).toMatch(
      /body\.platform-ios\s+\.v2-product-shell\s+\.v2-friends-header \{[\s\S]*?min-height: calc\(var\(--v2-mobile-surface-header\) \+ var\(--v2-space-2\)\);[\s\S]*?padding-block: calc\(1px \+ var\(--v2-space-2\)\) 1px;/
    )
  })
})
