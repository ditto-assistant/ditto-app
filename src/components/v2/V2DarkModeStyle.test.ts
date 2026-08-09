import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")
const tokens = readFileSync(resolve("src/components/v2/v2-tokens.css"), "utf8")

describe("V2 dark mode style contract", () => {
  it("uses theme-aware transcript and primary-action materials", () => {
    expect(tokens).toContain("--v2-message-received: oklch(")
    expect(tokens).toContain("--v2-message-received-ink: var(--v2-ink)")
    expect(styles).toContain("border: 1px solid var(--v2-message-line)")
    expect(styles).toContain("box-shadow: var(--v2-message-shadow)")
    expect(styles).toContain("--foreground: var(--v2-message-received-ink)")
    expect(styles).toMatch(
      /html\.dark[\s\S]*?\[data-testid="agent-memory-banner"\][\s\S]*?color: var\(--v2-muted\) !important;/
    )

    expect(styles).toMatch(
      /\.v2-mobile-command-region \.v2-composer-send-slot button \{[\s\S]*?background: var\(--v2-action\) !important;[\s\S]*?color: var\(--v2-action-ink\) !important;/
    )
    expect(styles).not.toContain("background: #101010")
  })

  it("uses translucent dark chrome with distinct panel hairlines", () => {
    expect(tokens).toContain("--v2-selected-shadow:")
    expect(tokens).toContain("--v2-panel-surface:")
    expect(tokens).toContain("--v2-panel-line: rgb(255 255 255 / 0.075)")
    expect(tokens).toContain("--v2-ambient-canvas:")
    expect(styles).toContain("box-shadow: var(--v2-selected-shadow)")
    expect(styles).toMatch(
      /html\.dark \.v2-product-shell \.v2-mobile-command-region \{[\s\S]*?background: color-mix\(in srgb, var\(--v2-surface\) 78%, transparent\);/
    )
    expect(styles).toMatch(
      /\.v2-desktop-sidebar,[\s\S]*?\.v2-shell-stage \{[\s\S]*?border-color: var\(--v2-panel-line\);[\s\S]*?background: var\(--v2-panel-surface\);/
    )
    expect(styles).toMatch(
      /html\.dark[\s\S]*?\.v2-storage-folder\.is-selected[\s\S]*?\.v2-storage-folder-portrait \{[\s\S]*?var\(--v2-ink\) 24%/
    )
  })

  it("keeps dark pills tonal instead of bright or glossy", () => {
    expect(tokens).toContain("--v2-action: oklch(76% 0.006 265)")
    expect(tokens).toContain("--v2-action-ink: oklch(18% 0.006 270)")
    expect(tokens).toContain("oklch(27% 0.009 270 / 64%)")
    expect(tokens).toContain("oklch(32% 0.009 270 / 64%)")
    expect(tokens).toContain("rgb(255 255 255 / 0.035), transparent 84%")
    expect(tokens).toContain("--v2-kitchen-line: rgb(255 255 255 / 0.09)")
    expect(tokens).not.toContain("oklch(38% 0.01 270 / 66%)")
    expect(styles).toMatch(
      /html\.dark[\s\S]*?\.v2-mobile-command-region[\s\S]*?\.v2-dock-cluster[\s\S]*?\.v2-tab-button\.is-selected \{[\s\S]*?background: transparent !important;[\s\S]*?box-shadow: none !important;/
    )
  })

  it("keeps the mobile command band compact without shrinking tap targets", () => {
    expect(tokens).toContain("--v2-mobile-dock-height: 48px")
    expect(styles).toMatch(
      /\.v2-mobile-command-region \{[\s\S]*?--v2-composer-control: 44px;[\s\S]*?row-gap: 6px;[\s\S]*?padding: 6px 12px calc\(6px \+ env\(safe-area-inset-bottom\)\);/
    )
  })

  it("keeps mobile menu selection flat and tonal", () => {
    expect(styles).toMatch(
      /\.v2-mobile-settings-directory[\s\S]*?\.v2-sidebar-settings-link\.is-active \{[\s\S]*?background: color-mix\(in srgb, var\(--v2-raised\) 72%, transparent\) !important;[\s\S]*?box-shadow: none !important;/
    )
  })
})
