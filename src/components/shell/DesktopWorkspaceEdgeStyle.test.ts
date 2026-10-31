import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(
  resolve("src/components/shell/DesktopWorkspaceEdge.css"),
  "utf8"
)

describe("V2 desktop workspace edge contract", () => {
  it("keeps the sidebar card rule while using the full viewport", () => {
    expect(styles).toMatch(/^@media \(min-width: 1024px\) \{[\s\S]*\}\s*$/)
    expect(styles).toMatch(
      /\.product-shell \{\s*gap: 0;\s*padding: 0;\s*background: var\(--app-surface\);\s*\}/
    )
    expect(styles).toMatch(
      /\.desktop-sidebar \{\s*position: relative;\s*z-index: 1;\s*margin-block: 0;\s*border: 1px solid var\(--app-line\);\s*border-radius: 0 var\(--app-radius-panel\) var\(--app-radius-panel\) 0;\s*\}/
    )
    expect(styles).toMatch(
      /\.shell-stage \{\s*margin-left: calc\(-1 \* var\(--app-radius-panel\)\);\s*border: 0;\s*border-radius: 0;\s*padding-left: var\(--app-radius-panel\);\s*\}/
    )
  })
})
