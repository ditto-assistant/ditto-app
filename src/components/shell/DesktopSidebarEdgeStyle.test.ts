import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/shell/app.css"), "utf8")
const desktopCanvasStart = styles.indexOf(
  "@media (min-width: 1024px) {\n  /* Desktop uses one quiet split-pane canvas. */"
)
const desktopCanvasEnd = styles.indexOf(
  "/* File rows gained a sibling overflow menu",
  desktopCanvasStart
)
const desktopCanvasStyles = styles.slice(desktopCanvasStart, desktopCanvasEnd)
const desktopNavigationStyles = styles.slice(
  styles.indexOf("/* Desktop navigation")
)

describe("V2 desktop sidebar edge contract", () => {
  it("keeps the stage inset while the sidebar meets the top, left, and bottom edges", () => {
    expect(desktopCanvasStyles).toMatch(
      /\.product-shell \{[\s\S]*?padding: 8px 8px 8px 0;/
    )
    expect(desktopCanvasStyles).toMatch(
      /\.desktop-sidebar \{\s*margin-block: -8px;\s*border-radius: 0 var\(--app-radius-panel\) var\(--app-radius-panel\) 0;/
    )
    expect(desktopNavigationStyles).toMatch(
      /\.desktop-sidebar \{\s*position: relative;\s*border-radius: 0 var\(--app-radius-panel\) var\(--app-radius-panel\) 0;/
    )
  })
})
