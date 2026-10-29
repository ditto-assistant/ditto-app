import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")
const studioStyles = readFileSync(
  resolve("src/components/v2/V2StudioShell.css"),
  "utf8"
)
const brandThemes = readFileSync(
  resolve("src/styles/brand-kit-themes.css"),
  "utf8"
)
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
  it("paints Vermilion dark header text on its contrasting action surface", () => {
    const vermilionDark = brandThemes.slice(
      brandThemes.indexOf(
        'html[data-ditto-theme="vermilion"][data-ditto-mode="dark"]'
      )
    )
    expect(vermilionDark).toMatch(
      /--v2-header-surface:\s*var\(--ditto-action\);/
    )
    // Studio resolves this alias on the shell; rebind it for expanded
    // header controls so they retain contrast on the coral surface.
    expect(vermilionDark).toMatch(
      /--v2-header-surface:\s*var\(--ditto-action\);[^}]*--v2-studio-accent:\s*var\(--ditto-action-ink\);/
    )
    expect(vermilionDark).toMatch(
      /--v2-header-surface:\s*var\(--ditto-surface\);[^}]*--v2-studio-accent:\s*var\(--ditto-action\);/
    )
    expect(vermilionDark).toMatch(
      /--v2-header-surface:\s*var\(--ditto-surface\);[^}]*--v2-studio-accent-soft:\s*color-mix\(\s*in oklch,\s*var\(--ditto-action\) 16%,\s*var\(--ditto-surface\)\s*\);/
    )
    // Every attached drawer restores dark roles instead of inheriting
    // the coral chrome palette.
    expect(vermilionDark).toMatch(
      /\.v2-shell-header\s*:is\(\s*\.v2-header-memory-drawer,\s*\.v2-header-notifications-drawer,\s*\.v2-header-context-drawer\s*\)\s*\{[^}]*--v2-header-surface:\s*var\(--ditto-surface\);/
    )
  })
  it("reserves active backdrop blur for the paired mobile edge cards", () => {
    expect(activeBlurRules).toHaveLength(3)
    expect(
      activeBlurRules.filter(([selector]) =>
        selector.includes(".v2-mobile-command-region")
      )
    ).toHaveLength(2)
    expect(
      activeBlurRules.filter(([selector]) =>
        selector.includes(".v2-shell-header")
      )
    ).toHaveLength(1)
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

  it("keeps loading effects separate from chrome material", () => {
    // The overflow fade this used to also assert belonged to the horizontal
    // connected-sources rail, which is now a plain vertical list of rows.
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
      /\.v2-shell-header \{[\s\S]*?grid-template-columns: 68px minmax\(0, 1fr\) 68px;/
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
    expect(styles).toMatch(
      /@media \(max-width: 359px\) \{[\s\S]*?\.v2-shell-header \.v2-workspace-trigger \{[\s\S]*?gap: 3px;[\s\S]*?padding-inline: 0;[\s\S]*?\.v2-shell-header \.v2-workspace-trigger-icon \{[\s\S]*?width: 24px;/
    )
  })

  it("anchors desktop header controls to the pill edges", () => {
    expect(styles).toMatch(
      /@media \(min-width: 1024px\) \{[\s\S]*?\.v2-shell-header \{[\s\S]*?grid-template-columns: minmax\(0, 1fr\) auto minmax\(0, 1fr\);[\s\S]*?padding: 5px 12px;/
    )
    expect(styles).toMatch(
      /\.v2-shell-header \.v2-header-title\.is-desktop \{[\s\S]*?justify-self: start;[\s\S]*?padding-inline: 8px;/
    )
    expect(styles).toMatch(
      /\.v2-shell-header > \.v2-card-indicator-anchor \{[\s\S]*?grid-column: 3;[\s\S]*?justify-self: end;/
    )
  })

  it("grows Load older messages from the matching header shelf", () => {
    expect(styles).toMatch(
      /\.v2-shell-header \{[\s\S]*?grid-template-rows: minmax\(var\(--v2-target-min\), 1fr\) 0px;[\s\S]*?row-gap: 0;/
    )
    expect(styles).toMatch(
      /\.v2-shell-header\[data-history-layout="history"\] \{[\s\S]*?grid-template-rows: minmax\(var\(--v2-target-min\), 1fr\) 60px;/
    )
    expect(styles).toMatch(
      /\.v2-header-history-deck \{[\s\S]*?grid-column: 1 \/ -1;[\s\S]*?grid-row: 2;/
    )
    expect(styles).toMatch(
      /\.v2-shell-header\[data-history-layout="history"\] \.v2-header-history-deck \{[\s\S]*?height: 60px;/
    )
    expect(styles).toMatch(/\.v2-header-history-panel \{[\s\S]*?padding: 8px;/)
    expect(styles).toMatch(
      /\.v2-header-history-panel\[data-active="true"\] \{[\s\S]*?visibility: visible;[\s\S]*?transform: translate3d\(0, 0, 0\) scale\(1\);/
    )
    expect(styles).toMatch(
      /@media \(min-width: 1024px\) \{[\s\S]*?\.v2-shell-header \{[\s\S]*?grid-template-rows: 52px 0;[\s\S]*?\.v2-shell-header\[data-history-layout="history"\] \{[\s\S]*?grid-template-rows: 52px 60px;/
    )
  })

  it("attaches memory options to the full header card on mobile and desktop", () => {
    expect(styles).toMatch(
      /\.v2-shell-header:is\(\s*\[data-header-drawer-layout="memory"\],\s*\[data-header-drawer-layout="notifications"\]\s*\) \{[\s\S]*?overflow: visible;[\s\S]*?border-radius: 0;[\s\S]*?background: var\(--v2-surface\);/
    )
    expect(styles).toMatch(
      /:is\(\.v2-header-memory-drawer, \.v2-header-notifications-drawer\) \{[\s\S]*?top: calc\(100% - 10px\);[\s\S]*?right: 0;[\s\S]*?left: 0;[\s\S]*?border-top: 0;[\s\S]*?border-radius: 0 0 20px 20px;/
    )
    expect(styles).toMatch(
      /:is\(\s*\.v2-header-memory-drawer,\s*\.v2-header-notifications-drawer\s*\)\[data-active="true"\] \{[\s\S]*?visibility: visible;[\s\S]*?pointer-events: auto;[\s\S]*?transform: translate3d\(0, 0, 0\) scale\(1\);/
    )
    expect(styles).toMatch(
      /@media \(min-width: 1024px\) \{[\s\S]*?\.v2-shell-header:is\(\s*\[data-header-drawer-layout="memory"\],\s*\[data-header-drawer-layout="notifications"\]\s*\) \{[\s\S]*?border-radius: 28px 28px 0 0;[\s\S]*?:is\(\.v2-header-memory-drawer, \.v2-header-notifications-drawer\) \{[\s\S]*?right: -1px;[\s\S]*?left: -1px;[\s\S]*?border-radius: 0 0 28px 28px;/
    )
  })

  it("keeps desktop header search controls inside the compact header", () => {
    expect(styles).toMatch(
      /@media \(min-width: 1024px\) \{[\s\S]*?\.v2-shell-header\[data-device="desktop"\][\s\S]*?\.v2-quick-search\.is-header[\s\S]*?\.v2-quick-search-header \{[\s\S]*?height: 100%;[\s\S]*?padding-block: 1px;/
    )
  })

  it("gives Studio's attached drawers the same painted surface as the header", () => {
    expect(studioStyles).toMatch(
      /\.v2-studio-shell\s*\.v2-shell-header\s*:is\(\s*\.v2-header-memory-drawer,\s*\.v2-header-notifications-drawer,\s*\.v2-header-context-drawer\s*\)\s*\{\s*position: absolute;\s*inset: calc\(100% - 1px\) -1px auto;\s*top: calc\(100% - 5px\);/
    )
    expect(studioStyles).toMatch(
      /\.v2-studio-shell\s*\.v2-shell-header\s*:is\(\s*\.v2-header-memory-drawer,\s*\.v2-header-notifications-drawer,\s*\.v2-header-context-drawer\s*\)\[data-header-motion-panel\]\s*\{\s*background: var\(--v2-header-surface\) !important;/
    )
  })

  it("makes the header Space drawer subtree immediately focusable only in reduced motion", () => {
    const reducedMotionOverride = styles.match(
      /@media \(prefers-reduced-motion: reduce\) \{\s*\.v2-header-memory-drawer,\s*\.v2-header-memory-drawer \* \{\s*transition: none !important;\s*\}\s*\}/
    )
    // Resetting only the drawer leaves inherited visibility transitioning on
    // its body/groups; resetting duration to 1ms still loses synchronous focus.
    expect(reducedMotionOverride).not.toBeNull()
    expect(reducedMotionOverride!.index).toBeGreaterThan(
      styles.indexOf("transition-duration: 1ms !important")
    )
    // Normal-motion opening/closing keeps its existing animated transition.
    expect(styles).toMatch(
      /:is\(\.v2-header-memory-drawer, \.v2-header-notifications-drawer\) \{[^}]*transition:\s*opacity var\(--v2-motion-state\) var\(--v2-ease-out-quart\),\s*transform var\(--v2-motion-surface\) var\(--v2-ease-out-expo\),\s*visibility 0s linear var\(--v2-motion-state\);/
    )
  })

  it("aligns the desktop composer to the chat rail and seats Temporary beside Send", () => {
    const start = styles.indexOf("/* Desktop composer card")
    const end = styles.indexOf("/* End desktop composer card. */", start)
    const desktopComposer = styles.slice(start, end)

    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    expect(desktopComposer).toContain("@media (min-width: 1024px)")
    expect(desktopComposer).toMatch(
      /\.composer-form-body,[\s\S]*?width: min\(calc\(100% - 24px\), var\(--v2-chat-rail\)\) !important;[\s\S]*?border-radius: 28px;[\s\S]*?background: var\(--v2-surface\) !important;/
    )
    // Add | field | Live + Send: the send slot carries the live button, and
    // Temporary chat moved to the header.
    expect(desktopComposer).toMatch(
      /grid-template-columns: var\(--v2-composer-control\) minmax\(0, 1fr\) auto;/
    )
    expect(desktopComposer).not.toContain("v2-composer-temporary-slot")
    expect(desktopComposer).toMatch(
      /\.v2-composer-send-slot \{\s*grid-column: 3;/
    )
    expect(desktopComposer).toMatch(
      /\.composer-form-body:is\([\s\S]*?data-v2-composer-layout="model"[\s\S]*?\) \{[\s\S]*?border-top-color: transparent;[\s\S]*?border-radius: 0 0 28px 28px;/
    )
    expect(desktopComposer).toMatch(
      /\.composer-form-body,[\s\S]*?box-shadow: none !important;/
    )
    expect(desktopComposer).toMatch(
      /\.composer-form-body:focus-within[\s\S]*?\.composer-form-body:focus-within[\s\S]*?\.v2-composer-context-deck \{[\s\S]*?border-color: color-mix\(in srgb, var\(--v2-ink\) 42%, var\(--v2-line\)\);/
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
      /\.v2-mobile-command-region[\s\S]*?\.v2-tab-button\.is-detached-temporary \{[\s\S]*?background: var\(--v2-raised\) !important;/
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
    expect(styles).toContain("--v2-composer-control: 48px;")
    expect(exception).toMatch(
      /\.v2-composer-plus-slot button,[\s\S]*?\.v2-composer-send-slot:not\(\[data-composer-mode="stop"\]\)\s+button:not\(\.v2-composer-stop-button\)[\s\S]*?background: var\(--v2-raised\) !important;/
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
