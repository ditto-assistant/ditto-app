import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(
  resolve("src/components/v2/V2DesktopWorkspaceEdge.css"),
  "utf8"
)

describe("V2 desktop workspace edge contract", () => {
  it("uses the full viewport as one workspace with a single sidebar divider", () => {
    expect(styles).toMatch(/^@media \(min-width: 1024px\) \{[\s\S]*\}\s*$/)
    expect(styles).toMatch(
      /\.v2-product-shell \{\s*gap: 0;\s*padding: 0;\s*background: var\(--v2-surface\);\s*\}/
    )
    expect(styles).toMatch(
      /\.v2-desktop-sidebar \{\s*margin-block: 0;\s*border: 0;\s*border-right: 1px solid var\(--v2-line\);\s*border-radius: 0;\s*\}/
    )
    expect(styles).toMatch(
      /\.v2-shell-stage \{\s*border: 0;\s*border-radius: 0;\s*\}/
    )
  })
})
