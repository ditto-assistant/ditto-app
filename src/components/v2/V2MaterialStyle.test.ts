import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")
const tokens = readFileSync(resolve("src/components/v2/v2-tokens.css"), "utf8")

const activeBlurRules = [
  ...styles.matchAll(
    /([^{}]+)\{([^{}]*?(?<!-webkit-)backdrop-filter:\s*blur\([^{}]*)\}/g
  ),
]

const declarations = (name: string): string[] =>
  [...tokens.matchAll(new RegExp(`${name}:\\s*([^;]+);`, "g"))].map((match) =>
    match[1].trim()
  )

describe("V2 material style contract", () => {
  it("reserves active backdrop blur for the mobile command surface", () => {
    expect(activeBlurRules).toHaveLength(2)

    for (const [selector] of activeBlurRules) {
      expect(selector).toContain(".v2-mobile-command-region")
    }
  })

  it("uses flat theme tokens for ordinary chrome", () => {
    const ordinaryMaterialTokens = [
      "--v2-control-rest",
      "--v2-control-selected",
      "--v2-control-hover",
      "--v2-control-border",
      "--v2-glass-surface",
      "--v2-panel-surface",
      "--v2-ambient-canvas",
      "--v2-floating-menu-surface",
    ]

    for (const name of ordinaryMaterialTokens) {
      const values = declarations(name)
      expect(values.length, `${name} must be declared`).toBeGreaterThan(0)
      expect(values, `${name} must not use decorative gradients`).not.toEqual(
        expect.arrayContaining([expect.stringMatching(/gradient\(/)])
      )
    }
  })

  it("keeps loading and overflow effects separate from chrome material", () => {
    expect(styles).toContain("mask-image: linear-gradient(")
    expect(styles).toMatch(
      /\.v2-memory-file-skeleton[^{]*\{[^}]*linear-gradient\(/s
    )
  })

  it("replaces the black activity capsule with the checked-card indicator", () => {
    expect(styles).toMatch(
      /\.v2-card-indicator-toggle \{[\s\S]*?width: var\(--v2-target-min\);[\s\S]*?background: transparent;/
    )
    expect(styles).toMatch(
      /\.v2-card-indicator-toggle\.has-count \{[\s\S]*?width: auto;[\s\S]*?background: var\(--v2-raised\);/
    )
    expect(styles).not.toContain(".v2-island-toggle")
    expect(styles).not.toContain(".v2-live-header-action")
    expect(styles).not.toContain(".v2-persistent-island")
  })

  it("centers the memory dropdown between the mobile header controls", () => {
    expect(styles).toMatch(
      /\.v2-shell-header \{[\s\S]*?grid-template-columns: 44px minmax\(0, 1fr\) auto;/
    )
    expect(styles).toMatch(
      /\.v2-shell-header > \.v2-workspace-context \{[\s\S]*?grid-column: 2;[\s\S]*?width: 100%;/
    )
    expect(styles).toMatch(
      /\.v2-shell-header \.v2-workspace-trigger \{[\s\S]*?justify-content: center;[\s\S]*?background: transparent;/
    )
    expect(styles).toMatch(
      /\.v2-shell-header > \.v2-card-indicator-anchor \{[\s\S]*?grid-column: 3;/
    )
  })

  it("renders icon controls without grey padding across V2 surfaces", () => {
    expect(styles).toContain("--v2-icon-control-size: 24px")
    expect(styles).toContain("--v2-icon-control-emphasis-size: 28px")
    expect(styles).toMatch(
      /\.v2-product-shell \.v2-composer-plus-slot button,[\s\S]*?\.v2-product-shell \.v2-composer-send-slot button \{[\s\S]*?padding: 0 !important;[\s\S]*?background: transparent !important;/
    )
    expect(styles).toMatch(
      /:is\(\.v2-product-shell, \.v2-portal-scope\) \.v2-dock-cluster \{[\s\S]*?padding: 0 !important;[\s\S]*?background: transparent !important;/
    )
    expect(styles).toMatch(
      /\.v2-workspace-trigger:is\(:hover, :focus-visible\) \{\s*background: transparent !important;/
    )
    expect(styles).toMatch(
      /\.v2-file-kind:not\(\.has-preview\) \{[\s\S]*?padding: 0 !important;[\s\S]*?background: transparent !important;/
    )
    expect(styles).toMatch(
      /\[data-button-size="icon"\],[\s\S]{0,120}\[data-icon-only="true"\][\s\S]{0,40}\) \{[\s\S]*?min-width: var\(--v2-target-min\);[\s\S]*?background: transparent !important;/
    )
    expect(styles).not.toContain("button:has(> :is(.v2-icon, svg):only-child)")
    expect(styles).toMatch(
      /\.v2-sidebar-settings-link[\s\S]*?> span:first-child \{[\s\S]*?background: transparent !important;/
    )
  })

  it("keeps touch targets and focus feedback after flattening icon chrome", () => {
    expect(styles).toMatch(
      /\.v2-product-shell \.v2-composer-plus-slot button,[\s\S]*?width: var\(--v2-composer-control\) !important;[\s\S]*?min-height: var\(--v2-composer-control\) !important;/
    )
    expect(styles).toMatch(
      /\.v2-product-shell \.v2-composer-plus-slot button:focus-visible,[\s\S]*?box-shadow: var\(--v2-focus-ring\) !important;/
    )
  })

  it("keeps only mobile primary navigation as the tonal exception", () => {
    const exceptionStart = styles.indexOf(
      "/* Mobile navigation material exception. */"
    )
    const exceptionEnd = styles.indexOf(
      "/* End mobile navigation material exception. */",
      exceptionStart
    )
    const exception = styles.slice(exceptionStart, exceptionEnd)

    expect(exceptionStart).toBeGreaterThan(-1)
    expect(exceptionEnd).toBeGreaterThan(exceptionStart)
    expect(exception).toContain("@media (max-width: 1023px)")
    expect(exception).toMatch(
      /\.v2-mobile-command-region[\s\S]*?\.v2-dock-cluster \{[\s\S]*?padding: 2px 4px !important;[\s\S]*?background: var\(--v2-raised\) !important;/
    )
    expect(exception).toMatch(
      /\.v2-mobile-command-region[\s\S]*?\.v2-tab-button\.is-detached-search \{[\s\S]*?background: var\(--v2-raised\) !important;/
    )
    expect(exception).not.toContain(".v2-sidebar-navigation")
  })

  it("restores matched mobile composer controls without rotating the bubble", () => {
    const exceptionStart = styles.indexOf(
      "/* Mobile composer material exception. */"
    )
    const exceptionEnd = styles.indexOf(
      "/* End mobile composer material exception. */",
      exceptionStart
    )
    const exception = styles.slice(exceptionStart, exceptionEnd)

    expect(exceptionStart).toBeGreaterThan(-1)
    expect(exceptionEnd).toBeGreaterThan(exceptionStart)
    expect(exception).toContain("@media (max-width: 1023px)")
    expect(exception).toMatch(
      /\.v2-composer-plus-slot button,[\s\S]*?\.v2-composer-send-slot:not\(\[data-composer-mode="stop"\]\) button[\s\S]*?background: var\(--v2-raised\) !important;/
    )
    expect(exception).toMatch(
      /:is\(\.v2-composer-plus-slot, \.v2-composer-send-slot\)[\s\S]*?> svg \{[\s\S]*?width: 28px !important;[\s\S]*?height: 28px !important;/
    )
    expect(styles).toMatch(
      /button\[data-expanded\][\s\S]*?> \.v2-icon[\s\S]*?\.v2-chat-plus-mark \{\s*transform: rotate\(45deg\);/
    )
    expect(styles).not.toMatch(
      /button\[data-expanded\][^{]*> \.v2-icon \{\s*transform: rotate\(45deg\);/
    )
  })
})
