import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")
const revealStyles = styles.slice(
  styles.indexOf("/* Mobile sidebar reveal"),
  styles.indexOf("/* End mobile sidebar reveal. */")
)

describe("V2 mobile sidebar reveal style contract", () => {
  it("scales and slides the mounted shell stage over a stationary sidebar", () => {
    expect(revealStyles).toContain(
      "--v2-mobile-sidebar-reveal-width: min(100vw, max(84vw, 320px), 720px)"
    )
    expect(revealStyles).toContain(
      "--v2-mobile-sidebar-visible-edge: calc(\n      100vw - var(--v2-mobile-sidebar-reveal-width)\n    )"
    )
    expect(revealStyles).toContain("--v2-mobile-sidebar-stage-scale: 0.72")
    expect(revealStyles).toContain("box-shadow: -8px 0 20px rgb(0 0 0 / 0.08)")
    expect(revealStyles).toContain("var(--v2-mobile-sidebar-drag-offset, 0px)")
    expect(revealStyles).toContain("border-radius: 24px")
    expect(revealStyles).toContain("transform-origin: left center")
    expect(revealStyles).toContain(
      "scale(var(--v2-mobile-sidebar-stage-scale))"
    )
    expect(revealStyles).toContain("transition:\n      transform")
    expect(revealStyles).toContain("z-index: 1")
    expect(revealStyles).toContain("touch-action: none")
    expect(revealStyles).toContain("transition: none")
    expect(revealStyles).toContain("animation: none")
    expect(revealStyles).not.toContain("transition: width")
  })

  it("preserves vertical scrolling while recognizing horizontal edge gestures", () => {
    expect(revealStyles).toMatch(
      /\.v2-product-shell \{[\s\S]*?touch-action: pan-y;/
    )
  })

  it("keeps installed PWAs from handing the drawer swipe to browser history", () => {
    expect(revealStyles).toMatch(
      /body\.platform-pwa \.v2-product-shell \{[\s\S]*?overscroll-behavior-x: none;/
    )
  })

  it("keeps the mobile menu distinct from the foreground sheet", () => {
    expect(revealStyles).toContain("background: var(--v2-canvas)")
    expect(revealStyles).toContain("box-shadow: none")
    expect(revealStyles).toContain("width: 100%")
  })

  it("keeps the sidebar at least 320px wide without overflowing the viewport", () => {
    expect(revealStyles).toContain("max(84vw, 320px)")
    expect(revealStyles).toContain("100vw")
  })

  it("uses the full viewport when the Settings navigation drawer opens", () => {
    expect(revealStyles).toMatch(
      /\.v2-sidebar-overlay \{[\s\S]*?position: absolute;[\s\S]*?inset: 0;/
    )
  })

  it("keeps the Settings directory header below the device safe area", () => {
    expect(styles).toMatch(
      /\.v2-mobile-settings-directory \{[\s\S]*?padding: calc\(10px \+ env\(safe-area-inset-top\)\) 12px 14px;/
    )
  })
})
