import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")
const shellSource = readFileSync(
  resolve("src/components/v2/V2Shell.tsx"),
  "utf8"
)
const finalDesktopStyles = styles.slice(
  styles.lastIndexOf("@media (min-width: 960px)")
)

describe("V2 desktop sidebar style contract", () => {
  it("uses flat theme surfaces instead of decorative gradients", () => {
    expect(finalDesktopStyles).toContain("background: var(--v2-canvas)")
    expect(finalDesktopStyles).toContain("background: var(--v2-surface)")
    expect(finalDesktopStyles).toContain("background-image: none")
    expect(finalDesktopStyles).toContain("box-shadow: none !important")
    expect(finalDesktopStyles).toContain("backdrop-filter: none")
    expect(finalDesktopStyles).not.toContain("linear-gradient(")
    expect(finalDesktopStyles).not.toContain("radial-gradient(")
  })

  it("uses one shared sidebar implementation instead of desktop rail states", () => {
    expect(shellSource).toContain("<V2UnifiedSidebarBoundary />")
    expect(shellSource).toContain(
      "<V2UnifiedSidebarBoundary onClose={props.onClose} />"
    )
    expect(shellSource).toContain(
      "function V2UnifiedSidebarBoundary(props: { onClose?: () => void })"
    )
    expect(shellSource).not.toContain("V2GlobalRail")
    expect(shellSource).not.toContain("has-desktop-global-rail")
    expect(shellSource).not.toContain("shouldShowV2MasterSidebar")
    expect(finalDesktopStyles).not.toContain("has-desktop-global-rail")
    expect(finalDesktopStyles).not.toContain("v2-desktop-global-rail")
  })
})
