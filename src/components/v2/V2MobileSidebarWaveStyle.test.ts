import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")
const shellSource = readFileSync(
  resolve("src/components/v2/V2Shell.tsx"),
  "utf8"
)

describe("V2 mobile sidebar material", () => {
  it("contains a subtle decorative wave inside opaque themed navigation", () => {
    const reveal = styles.slice(
      styles.indexOf("/* Mobile sidebar reveal"),
      styles.indexOf("/* End mobile sidebar reveal. */")
    )
    expect(reveal).toMatch(
      /\.v2-sidebar-overlay \{[^}]*background: var\(--v2-canvas\);/
    )
    expect(reveal).toMatch(
      /\.v2-mobile-sidebar,[\s\S]*?background: var\(--v2-canvas\);/
    )
    expect(reveal).not.toContain("wave-grid.webp")
    expect(reveal).not.toContain("linear-gradient(")
    expect(shellSource).toContain("<V2MobileSidebarWave")
    expect(styles).toMatch(
      /\.v2-mobile-sidebar-wave \{[^}]*position: absolute;[^}]*pointer-events: none;[^}]*opacity: 0\.12;/
    )
    expect(styles).toContain("var(--v2-canvas) 65%")
    expect(styles).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{\s*\.v2-mobile-sidebar-wave \{\s*display: none;/
    )
  })

  it("styles the app mark as one raised wave-grid tile", () => {
    expect(styles).toMatch(
      /\.v2-app-mark \{[\s\S]*?border-radius: 18%;[\s\S]*?background: linear-gradient\(/
    )
  })
})
