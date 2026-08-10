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
    expect(tokens).toContain("--v2-mobile-dock-height: 58px")
  })
})
