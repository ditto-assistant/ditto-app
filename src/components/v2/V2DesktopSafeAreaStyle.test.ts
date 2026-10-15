import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(
  resolve("src/components/v2/V2StudioShell.css"),
  "utf8"
)
const ios = String.raw`body\.platform-native\.platform-ios\s+\.v2-studio-shell[^{]*`

describe("V2 desktop shell on native iPad", () => {
  it("adds the status inset to every column of the shared top band", () => {
    expect(styles).toMatch(
      new RegExp(
        String.raw`${ios}\.v2-shell-header\[data-device\]\s*\{[^}]*height: calc\(var\(--v2-desktop-header-height\) \+ var\(--v2-desktop-safe-top\)\);[^}]*padding-top: var\(--v2-desktop-safe-top\);`
      )
    )
    expect(styles).toMatch(
      new RegExp(
        String.raw`${ios}\.v2-studio-rail\s*\{\s*padding-top: calc\(4px \+ var\(--v2-desktop-safe-top\)\);`
      )
    )
    expect(styles).toMatch(
      new RegExp(
        String.raw`${ios}\.v2-studio-panel\s*\{\s*padding-top: var\(--v2-desktop-safe-top\);`
      )
    )
    expect(styles).toMatch(
      new RegExp(
        String.raw`${ios}\.v2-shell-sidebar-controls\s*\{[^}]*var\(--v2-desktop-safe-top\)`
      )
    )
  })
})
