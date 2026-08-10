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

  it("keeps the dark kitchen controls tonal instead of gradient-lit", () => {
    const darkTokens = tokens.split("/* Light mode")[0]

    expect(darkTokens).not.toMatch(
      /--v2-kitchen-(?:surface|selected-surface|hover-surface|pressed-surface):[\s\S]*?linear-gradient/
    )
    expect(darkTokens).not.toMatch(
      /--v2-floating-menu-surface:[\s\S]*?linear-gradient/
    )
    expect(darkTokens).toContain("--v2-panel-surface: var(--v2-surface)")
    expect(darkTokens).toContain("--v2-ambient-canvas: var(--v2-canvas)")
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
    // The literal moved to a `color-mix` against `--v2-ink` since this was
    // written, so match the property's intent (a translucent hairline) rather
    // than a specific function, the same way `lightnessOf` above resolves
    // values instead of matching literals.
    expect(tokens).toMatch(/--v2-panel-line:.*10%, transparent/)
    expect(tokens).toContain("--v2-ambient-canvas:")
    expect(styles).toContain("box-shadow: var(--v2-selected-shadow)")
  })

  it("removes selected-control glow and decorative desktop washes", () => {
    expect(tokens).toContain("--v2-selected-shadow: none")
    expect(tokens).toContain("--v2-selected-lift-shadow: none")
    expect(styles).toMatch(
      /html\.dark\s+:is\(\.v2-product-shell, \.v2-portal-scope\)[\s\S]*?box-shadow: none !important;/
    )
    expect(styles).toMatch(
      /html\.dark \.v2-product-shell \{\s*background: var\(--v2-canvas\);/
    )
  })

  it("keeps the Usage overview inside a bounded scrollport", () => {
    expect(styles).toMatch(
      /\.v2-usage-page \{[\s\S]*?height: 100%;[\s\S]*?min-height: 0;[\s\S]*?overflow-y: auto;/
    )
  })

  it("leaves the mobile command drawer geometry alone", () => {
    // Dark-mode work is material only. The drawer's resting geometry is pinned
    // by the scroll harness (v2-composer-controls-share-centerline) and comes
    // from one token, so light and dark can never drift apart.
    expect(tokens).toContain("--v2-mobile-dock-height: 52px")
  })
})
