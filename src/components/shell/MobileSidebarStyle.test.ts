import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/shell/app.css"), "utf8")
const revealStyles = styles.slice(
  styles.indexOf("/* Mobile sidebar reveal"),
  styles.indexOf("/* End mobile sidebar reveal. */")
)

describe("V2 mobile sidebar reveal style contract", () => {
  it("visually masks only a duplicate directory while keeping page context mounted", () => {
    expect(styles).toMatch(
      /\.mobile-chat-directory:has\(\.chat-contacts__directory\) \{[^}]*visibility: hidden;/
    )
    expect(revealStyles).not.toMatch(
      /\.shell-stage\s*\{[^}]*(?:visibility: hidden|display: none)/
    )
  })

  it("keeps app-menu actions in one header row with 44px controls and a bounded body", () => {
    expect(styles).toMatch(
      /\.mobile-app-menu__header \{[^}]*grid-template-columns: minmax\(0, 1fr\) 44px 44px;/
    )
    expect(styles).toMatch(
      /\.mobile-app-menu__icon \{[^}]*width: 44px;[^}]*height: 44px;/
    )
    expect(styles).toMatch(
      /\.mobile-app-menu__body \{[^}]*min-height: 0;[^}]*overflow: hidden;/
    )
    expect(styles).toMatch(
      /\.mobile-app-menu__chats \{[^}]*min-height: 0;[^}]*flex: 1;[^}]*overflow: hidden;/
    )
    expect(styles).toMatch(/\.mobile-app-menu__row \{[^}]*min-height: 48px;/)
  })

  it("scales and slides the mounted shell stage over a stationary sidebar", () => {
    expect(revealStyles).toContain(
      "--app-mobile-sidebar-reveal-width: min(100vw, max(84vw, 320px), 720px)"
    )
    expect(revealStyles).toContain(
      "--app-mobile-sidebar-visible-edge: calc(\n      100vw - var(--app-mobile-sidebar-reveal-width)\n    )"
    )
    expect(revealStyles).toContain("--app-mobile-sidebar-stage-scale: 0.72")
    expect(revealStyles).toContain("box-shadow: -8px 0 20px rgb(0 0 0 / 0.08)")
    expect(revealStyles).toContain("var(--app-mobile-sidebar-drag-offset, 0px)")
    expect(revealStyles).toContain("border-radius: 24px")
    expect(revealStyles).toContain("transform-origin: left center")
    expect(revealStyles).toContain(
      "scale(var(--app-mobile-sidebar-stage-scale))"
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
      /\.product-shell \{[\s\S]*?touch-action: pan-y;/
    )
  })

  it("keeps installed PWAs from handing the drawer swipe to browser history", () => {
    expect(revealStyles).toMatch(
      /body\.platform-pwa \.product-shell \{[\s\S]*?overscroll-behavior-x: none;/
    )
  })

  it("fills the stationary viewport while keeping content on the reveal rail", () => {
    expect(revealStyles).toMatch(
      /\.sidebar-overlay \{[\s\S]*?width: 100%;[\s\S]*?background: var\(--app-canvas\);/
    )
    expect(revealStyles).toMatch(
      /\.mobile-sidebar,[\s\S]*?\.mobile-sidebar\.is-utility-sidebar:has\([\s\S]*?\) \{[\s\S]*?width: var\(--app-mobile-sidebar-reveal-width\);[\s\S]*?overflow: visible;[\s\S]*?box-shadow: none;/
    )
  })

  it("lets the drawer chrome span the full reveal width", () => {
    expect(styles).toMatch(
      /\.mobile-utility-sidebar \{[\s\S]*?gap: 0;[\s\S]*?padding: 0;/
    )
    expect(styles).toMatch(
      /\.mobile-utility-header \{[\s\S]*?position: relative;[\s\S]*?width: 100%;[\s\S]*?padding: calc\(10px \+ env\(safe-area-inset-top\)\) 12px 10px;/
    )
    expect(styles).toMatch(
      /\.mobile-utility-directory \{[\s\S]*?border-top: 0;[\s\S]*?padding: 8px 14px 20px;/
    )
    expect(styles).toMatch(
      /\.mobile-sidebar-settings-entry \{[\s\S]*?width: calc\(100% - 24px\);[\s\S]*?margin: 0 12px calc\(14px \+ env\(safe-area-inset-bottom\)\);/
    )
    expect(revealStyles).toMatch(
      /\.mobile-utility-header \{[\s\S]*?border-bottom: 0;[\s\S]*?\.mobile-utility-header::after \{[\s\S]*?position: absolute;[\s\S]*?width: 100vw;[\s\S]*?border-bottom: 1px solid var\(--app-line\);/
    )
  })

  it("gives chat contact details one bounded mobile scroll viewport", () => {
    expect(revealStyles).toMatch(
      /\.mobile-utility-directory\.is-chats-directory \{[^}]*display: grid;[^}]*grid-template-rows: minmax\(0, 1fr\);[^}]*overflow: hidden;/
    )
    expect(revealStyles).toMatch(
      /\.mobile-utility-directory\.is-chats-directory > \.sidebar-context \{[^}]*height: auto;[^}]*grid-template-rows: minmax\(0, 1fr\);/
    )
  })

  it("extends the Settings drawer across the safe-area header band", () => {
    expect(revealStyles).toMatch(/\.sidebar-overlay \{[^}]*inset: 0;/)
    expect(revealStyles).toMatch(
      /\.mobile-sidebar \.mobile-settings-directory \{[^}]*padding: 0;/
    )
    expect(revealStyles).toMatch(
      /\.mobile-sidebar \.mobile-settings-header \{[^}]*min-height: calc\(64px \+ env\(safe-area-inset-top\)\);/
    )
  })

  it("keeps the sidebar at least 320px wide without overflowing the viewport", () => {
    expect(revealStyles).toContain("max(84vw, 320px)")
    expect(revealStyles).toContain("100vw")
  })

  it("uses the full viewport when the Settings navigation drawer opens", () => {
    expect(revealStyles).toMatch(
      /\.sidebar-overlay \{[\s\S]*?position: absolute;[\s\S]*?inset: 0;/
    )
  })

  it("keeps the Settings directory header below the device safe area", () => {
    expect(styles).toMatch(
      /\.mobile-settings-directory \{[\s\S]*?padding: calc\(10px \+ env\(safe-area-inset-top\)\) 12px 14px;/
    )
  })

  it("keeps both header controls inside the revealed safe area", () => {
    expect(revealStyles).toMatch(
      /\.mobile-sidebar \.mobile-settings-header,\s*\.mobile-utility-header \{[^}]*max-width: var\(--app-mobile-sidebar-reveal-width\);[^}]*padding-right: calc\(12px \+ env\(safe-area-inset-right\)\);/
    )
    expect(revealStyles).not.toMatch(
      /\.mobile-utility-header[^{}:]*\{[^}]*width: 100vw;/
    )
  })
})
