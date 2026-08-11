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
    // The send pill used to be a hardcoded near-black chip that vanished
    // against the dark canvas.
    expect(styles).not.toContain("background: #101010")
  })

  // The chat-card family was declared once, in the dark base block, at
  // near-white. Light mode inherited it and looked right by accident; sepia
  // overrode it; dark kept the white, so every card in the transcript — the
  // agent activity disclosure most visibly — was a white slab on the dark
  // canvas. Read the resolved lightness per theme rather than matching a
  // literal, so the contract survives a palette tweak.
  const themeBlock = (selector: string): string => {
    const start = tokens.indexOf(selector)
    if (start === -1) throw new Error(`missing theme block: ${selector}`)
    const end = tokens.indexOf("\n}", start)
    if (end === -1) throw new Error(`unterminated theme block: ${selector}`)
    return tokens.slice(start, end)
  }

  const DARK = themeBlock(":where(.v2-product-shell, .v2-portal-scope) {")
  const LIGHT = themeBlock("html:not(.dark) :where(")
  const SEPIA = themeBlock('html[data-theme="sepia"] :where(')

  const declared = (block: string, name: string): string | undefined =>
    block.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1].trim()

  // Themes alias to the paper family, which only the dark block declares in
  // full — resolve one hop, then fall back the way the cascade does.
  const lightnessOf = (block: string, name: string): number => {
    const raw = declared(block, name) ?? declared(DARK, name)
    if (!raw) throw new Error(`no value for ${name}`)
    const alias = raw.match(/^var\((--[\w-]+)\)$/)?.[1]
    const value = alias
      ? (declared(block, alias) ?? declared(DARK, alias))
      : raw
    const lightness = value?.match(/oklch\(([\d.]+)%/)?.[1]
    if (!lightness) throw new Error(`${name} is not an oklch value: ${value}`)
    return Number(lightness)
  }

  it("gives transcript cards a material per theme, not one white card", () => {
    expect(lightnessOf(DARK, "--v2-chat-card-surface")).toBeLessThan(40)
    expect(lightnessOf(DARK, "--v2-chat-card-ink")).toBeGreaterThan(80)
    expect(lightnessOf(LIGHT, "--v2-chat-card-surface")).toBeGreaterThan(90)
    expect(lightnessOf(SEPIA, "--v2-chat-card-surface")).toBeGreaterThan(90)
  })

  it("leaves the onboarding deck on its paper material", () => {
    // The deck is its own surface, not an object in the transcript, so it
    // keeps the light card in dark mode. It must not ride the chat-card
    // alias, or theming the transcript silently repaints onboarding too.
    expect(styles).toContain("--v2-onboarding-surface: var(--v2-paper-surface)")
    expect(styles).not.toMatch(/--v2-onboarding-[\w-]+: var\(--v2-chat-card-/)
    expect(lightnessOf(DARK, "--v2-paper-surface")).toBeGreaterThan(90)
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
    expect(styles).toMatch(
      /html\.dark[\s\S]*?\.v2-mobile-command-region[\s\S]*?\.v2-dock-cluster[\s\S]*?\.v2-tab-button\.is-selected \{[\s\S]*?background: transparent !important;[\s\S]*?box-shadow: none !important;/
    )
  })

  it("never bevels selection with light ink in both themes", () => {
    // A hardcoded white inset highlight reads as a bevel in light and as a
    // glowing seam in dark; both themes go through the token instead.
    expect(styles).not.toContain("inset 0 1px 0 rgb(255 255 255 / 0.76)")
    expect(tokens).toContain("--v2-selected-lift-shadow:")
    expect(styles).toContain("box-shadow: var(--v2-selected-lift-shadow)")
  })

  it("leaves the mobile command drawer geometry alone", () => {
    // Dark-mode work is material only. The drawer's resting geometry is pinned
    // by the scroll harness (v2-composer-controls-share-centerline) and comes
    // from one token, so light and dark can never drift apart.
    expect(tokens).toContain("--v2-mobile-dock-height: 52px")
  })
})
