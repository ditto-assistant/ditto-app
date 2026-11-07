import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(
  resolve("src/components/modals/Settings/SettingsMobileCraft.css"),
  "utf8"
)
const settings = readFileSync(
  resolve("src/components/modals/Settings/Settings.tsx"),
  "utf8"
)

describe("Craft-inspired mobile Settings styles", () => {
  it("keeps the section selector touch-sized and uses the shell desktop breakpoint", () => {
    expect(styles).toMatch(
      /\.settings-section-trigger \{[^}]*min-height: 44px;/
    )
    expect(settings).toContain("useMediaQuery(DESKTOP_MEDIA_QUERY)")
    expect(settings).toMatch(
      /!hasSectionOwner\s*&&\s*props\.showDesktopSidebar === false\s*&&\s*!isDesktop\(\)/
    )
  })
  it("bounds the themed picker to narrow viewports with scrollable touch-sized choices", () => {
    expect(styles).toMatch(/\.settings-section-menu \{[^}]*min-width: 0;/)
    expect(styles).toContain("max-width: calc(100vw - 24px)")
    expect(styles).toContain(
      "max-height: min(60dvh, var(--kb-popper-content-available-height, 60dvh))"
    )
    expect(styles).toContain("overscroll-behavior: contain")
    expect(styles).toMatch(/\.settings-section-option \{[^}]*min-height: 44px;/)
    expect(styles).toContain('.settings-section-option[aria-checked="true"]')
    expect(styles).toContain(".settings-section-option:focus-visible")
    expect(styles).toContain("background: var(--app-surface)")
    expect(styles).toContain("color: var(--app-ink)")
  })
  it("loads one shared, mobile-only Settings layer", () => {
    expect(settings).toContain('import "./SettingsMobileCraft.css"')
    expect(styles).toMatch(/@media \(max-width: 559px\)/)
    expect(styles).toContain("--app-settings-panel-gutter: 16px")
    expect(styles).toContain("calc(112px + env(safe-area-inset-bottom))")
  })

  it("uses calm grouped surfaces and aligned trailing rows", () => {
    expect(styles).toMatch(
      /\.settings-group-body,[\s\S]*?border: 1px solid var\(--app-line\);[\s\S]*?border-radius: 16px;[\s\S]*?var\(--app-surface\)/
    )
    expect(styles).toMatch(
      /\.settings-row \{[\s\S]*?min-height: 72px;[\s\S]*?align-items: center;[\s\S]*?flex-wrap: nowrap;/
    )
    expect(styles).toMatch(
      /\.settings-row-icon \{[\s\S]*?width: 28px;[\s\S]*?border: 0;/
    )
    expect(styles).toContain("font-size: 0.9375rem")
    expect(styles).toContain("font-size: 0.8125rem")
    expect(styles).toMatch(
      /\.settings-action-row \{[\s\S]*?grid-template-columns: minmax\(0, 1fr\) auto;/
    )
  })

  it("normalizes fields, buttons, and both switch implementations", () => {
    expect(styles).toContain('data-slot="select-trigger"')
    expect(styles).toContain("min-height: 48px !important")
    expect(styles).toContain("border-radius: 12px !important")
    expect(styles).toMatch(
      /\.ditto-switch-track \{[\s\S]*?width: 46px;[\s\S]*?height: 28px;/
    )
    expect(styles).toMatch(
      /\.ditto-switch-thumb \{[\s\S]*?width: 24px;[\s\S]*?height: 24px;/
    )
    expect(styles).toContain('input[role="switch"]')
    expect(styles).toContain("transform: translateX(18px) !important")
  })

  it("keeps Personalization visual and progressively disclosed controls legible", () => {
    expect(styles).toMatch(
      /\.personalization-theme-card \{[\s\S]*?min-height: 124px;[\s\S]*?border-radius: 14px;/
    )
    expect(styles).toMatch(
      /\.interface-segment \{[\s\S]*?min-height: 46px;[\s\S]*?font-size: 0.875rem;/
    )
    expect(styles).toContain(".personalization-advanced-theme")
    expect(styles).toContain(".personalization-jump-action")
    expect(styles).toMatch(
      /\.interface-settings-group-body:has\([\s\S]*?\.personalization-primary-themes[\s\S]*?\) \{[\s\S]*?border: 0;[\s\S]*?background: transparent;/
    )
  })

  it("provides a narrow-screen fallback without changing compact switches", () => {
    expect(styles).toMatch(/@media \(max-width: 359px\)/)
    expect(styles).toContain(".settings-row-compact-action")
    expect(styles).toContain(":has(> .settings-row-action)")
    expect(styles).toContain("scroll-snap-type: x proximity")
  })

  it("applies the roomy control vocabulary to both Settings directories", () => {
    expect(styles).toContain(
      ":is(.mobile-utility-directory, .mobile-settings-directory)"
    )
    expect(styles).toContain("min-height: 52px")
    expect(styles).toContain("font-size: 0.9375rem")
  })
})
