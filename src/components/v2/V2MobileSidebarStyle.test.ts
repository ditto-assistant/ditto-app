import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")
const studioStyles = readFileSync(
  resolve("src/components/v2/V2StudioShell.css"),
  "utf8"
)
const revealStyles = styles.slice(
  styles.indexOf("/* Mobile sidebar reveal"),
  styles.indexOf("/* End mobile sidebar reveal. */")
)

describe("V2 mobile sidebar reveal style contract", () => {
  it("gives Studio phone drawers more space while reserving an outside dismiss target", () => {
    const geometry = studioStyles.match(
      /--v2-mobile-sidebar-reveal-width: min\((\d+)px, calc\(100vw - (\d+)px\)\);/
    )
    expect(geometry).not.toBeNull()
    const cap = Number(geometry![1])
    const dismiss = Number(geometry![2])
    for (const [viewport, width] of [
      [320, 272],
      [375, 327],
      [390, 342],
      [820, 400],
    ]) {
      const resolved = Math.min(cap, viewport - dismiss)
      expect(resolved).toBe(width)
      expect(viewport - resolved).toBeGreaterThanOrEqual(48)
    }
    expect(studioStyles).toMatch(
      /\.v2-studio-mobile-overlay \.v2-mobile-sidebar\.is-app-menu \{[^}]*width: var\(--v2-mobile-sidebar-reveal-width\);/
    )
    expect(studioStyles).toMatch(
      /\.v2-studio-shell \.v2-sidebar-stage-dismiss \{[^}]*left: var\(--v2-mobile-sidebar-reveal-width\);[^}]*width: calc\(100% - var\(--v2-mobile-sidebar-reveal-width\)\);/
    )
  })

  it("keeps Studio safe-area padding and transform-only drawer motion", () => {
    expect(studioStyles).toMatch(
      /\.v2-studio-sidebar\.is-mobile \{[^}]*padding-top: calc\(8px \+ env\(safe-area-inset-top\)\);[^}]*padding-bottom: max\(8px, env\(safe-area-inset-bottom\)\);/
    )
    expect(studioStyles).toContain(
      "transform: translateX(var(--v2-mobile-sidebar-drag-offset, 0px))"
    )
    expect(studioStyles).toContain(
      "transition: transform 240ms cubic-bezier(0.22, 1, 0.36, 1)"
    )
    const reduced = studioStyles.slice(
      studioStyles.indexOf("@media (prefers-reduced-motion: reduce)")
    )
    expect(reduced).toMatch(
      /\.v2-studio-mobile-overlay \.v2-mobile-sidebar\.is-app-menu \{[^}]*transition: none;[^}]*animation: none;/
    )
  })

  it("visually masks only a duplicate directory while keeping page context mounted", () => {
    expect(styles).toMatch(
      /\.v2-mobile-chat-directory:has\(\.v2-chat-contacts__directory\) \{[^}]*visibility: hidden;/
    )
    expect(revealStyles).not.toMatch(
      /\.v2-shell-stage\s*\{[^}]*(?:visibility: hidden|display: none)/
    )
  })

  it("keeps app-menu actions in one header row with 44px controls and a bounded body", () => {
    expect(styles).toMatch(
      /\.v2-mobile-app-menu__header \{[^}]*grid-template-columns: minmax\(0, 1fr\) 44px 44px;/
    )
    expect(styles).toMatch(
      /\.v2-mobile-app-menu__icon \{[^}]*width: 44px;[^}]*height: 44px;/
    )
    expect(styles).toMatch(
      /\.v2-mobile-app-menu__body \{[^}]*min-height: 0;[^}]*overflow: hidden;/
    )
    expect(styles).toMatch(
      /\.v2-mobile-app-menu__chats \{[^}]*min-height: 0;[^}]*flex: 1;[^}]*overflow: hidden;/
    )
    expect(styles).toMatch(/\.v2-mobile-app-menu__row \{[^}]*min-height: 48px;/)
  })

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

  it("fills the stationary viewport while keeping content on the reveal rail", () => {
    expect(revealStyles).toMatch(
      /\.v2-sidebar-overlay \{[\s\S]*?width: 100%;[\s\S]*?background: var\(--v2-canvas\);/
    )
    expect(revealStyles).toMatch(
      /\.v2-mobile-sidebar,[\s\S]*?\.v2-mobile-sidebar\.is-utility-sidebar:has\([\s\S]*?\) \{[\s\S]*?width: var\(--v2-mobile-sidebar-reveal-width\);[\s\S]*?overflow: visible;[\s\S]*?box-shadow: none;/
    )
  })

  it("lets the drawer chrome span the full reveal width", () => {
    expect(styles).toMatch(
      /\.v2-mobile-utility-sidebar \{[\s\S]*?gap: 0;[\s\S]*?padding: 0;/
    )
    expect(styles).toMatch(
      /\.v2-mobile-utility-header \{[\s\S]*?position: relative;[\s\S]*?width: 100%;[\s\S]*?padding: calc\(10px \+ env\(safe-area-inset-top\)\) 12px 10px;/
    )
    expect(styles).toMatch(
      /\.v2-mobile-utility-directory \{[\s\S]*?border-top: 0;[\s\S]*?padding: 8px 14px 20px;/
    )
    expect(styles).toMatch(
      /\.v2-mobile-sidebar-settings-entry \{[\s\S]*?width: calc\(100% - 24px\);[\s\S]*?margin: 0 12px calc\(14px \+ env\(safe-area-inset-bottom\)\);/
    )
    expect(revealStyles).toMatch(
      /\.v2-mobile-utility-header \{[\s\S]*?border-bottom: 0;[\s\S]*?\.v2-mobile-utility-header::after \{[\s\S]*?position: absolute;[\s\S]*?width: 100vw;[\s\S]*?border-bottom: 1px solid var\(--v2-line\);/
    )
  })

  it("gives chat contact details one bounded mobile scroll viewport", () => {
    expect(revealStyles).toMatch(
      /\.v2-mobile-utility-directory\.is-chats-directory \{[^}]*display: grid;[^}]*grid-template-rows: minmax\(0, 1fr\);[^}]*overflow: hidden;/
    )
    expect(revealStyles).toMatch(
      /\.v2-mobile-utility-directory\.is-chats-directory > \.v2-sidebar-context \{[^}]*height: auto;[^}]*grid-template-rows: minmax\(0, 1fr\);/
    )
  })

  it("extends the Settings drawer across the safe-area header band", () => {
    expect(revealStyles).toMatch(/\.v2-sidebar-overlay \{[^}]*inset: 0;/)
    expect(revealStyles).toMatch(
      /\.v2-mobile-sidebar \.v2-mobile-settings-directory \{[^}]*padding: 0;/
    )
    expect(revealStyles).toMatch(
      /\.v2-mobile-sidebar \.v2-mobile-settings-header \{[^}]*min-height: calc\(64px \+ env\(safe-area-inset-top\)\);/
    )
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

  it("keeps both header controls inside the revealed safe area", () => {
    expect(revealStyles).toMatch(
      /\.v2-mobile-sidebar \.v2-mobile-settings-header,\s*\.v2-mobile-utility-header \{[^}]*max-width: var\(--v2-mobile-sidebar-reveal-width\);[^}]*padding-right: calc\(12px \+ env\(safe-area-inset-right\)\);/
    )
    expect(revealStyles).not.toMatch(
      /\.v2-mobile-utility-header[^{}:]*\{[^}]*width: 100vw;/
    )
  })
})
