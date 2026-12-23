import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(
  resolve("src/components/shell/StudioShell.css"),
  "utf8"
)
const ios = String.raw`body\.platform-native\.platform-ios\s+\.studio-shell[^{]*`

describe("V2 desktop shell on native iPad", () => {
  it("adds the status inset to every column of the shared top band", () => {
    expect(styles).toMatch(
      new RegExp(
        String.raw`${ios}\.shell-header\[data-device\]\s*\{[^}]*height: calc\(\s*var\(--app-desktop-header-height\) \+ var\(--app-desktop-safe-top\)\s*\);[^}]*padding-top: var\(--app-desktop-safe-top\);`
      )
    )
    // No icon rail any more (DITTO-1753): the pane and the top-bar controls
    // are the columns of the band.
    expect(styles).not.toMatch(/\.v2-studio-rail\b/)
    expect(styles).toMatch(
      new RegExp(
        String.raw`${ios}\.studio-panel\s*\{\s*padding-top: var\(--app-desktop-safe-top\);`
      )
    )
    expect(styles).toMatch(
      new RegExp(
        String.raw`${ios}\.shell-sidebar-controls\s*\{[^}]*var\(--app-desktop-safe-top\)`
      )
    )
  })
})
