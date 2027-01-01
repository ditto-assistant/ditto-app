import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/shell/app.css"), "utf8")
const studioStyles = readFileSync(
  resolve("src/components/shell/StudioShell.css"),
  "utf8"
)
const brandThemes = readFileSync(
  resolve("src/styles/brand-kit-themes.css"),
  "utf8"
)
const tokens = readFileSync(resolve("src/components/shell/tokens.css"), "utf8")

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
      /--app-header-surface:\s*var\(--ditto-action\);/
    )
    // Studio resolves this alias on the shell; rebind it for expanded
    // header controls so they retain contrast on the coral surface.
    expect(vermilionDark).toMatch(
      /--app-header-surface:\s*var\(--ditto-action\);[^}]*--app-studio-accent:\s*var\(--ditto-action-ink\);/
    )
    expect(vermilionDark).toMatch(
      /--app-header-surface:\s*var\(--ditto-surface\);[^}]*--app-studio-accent:\s*var\(--ditto-action\);/
    )
    expect(vermilionDark).toMatch(
      /--app-header-surface:\s*var\(--ditto-surface\);[^}]*--app-studio-accent-soft:\s*color-mix\(\s*in oklch,\s*var\(--ditto-action\) 16%,\s*var\(--ditto-surface\)\s*\);/
    )
    // Every attached drawer restores dark roles instead of inheriting
    // the coral chrome palette.
    expect(vermilionDark).toMatch(
      /\.shell-header\s*:is\(\s*\.header-memory-drawer,\s*\.header-notifications-drawer,\s*\.header-context-drawer\s*\)\s*\{[^}]*--app-header-surface:\s*var\(--ditto-surface\);/
    )
  })
  it("reserves active backdrop blur for the mobile header card", () => {
    expect(activeBlurRules).toHaveLength(1)
    // The composer pill floats on the transcript: its region paints no
    // drawer, glass or blur behind it.
    expect(
      activeBlurRules.filter(([selector]) =>
        selector.includes(".mobile-command-region")
      )
    ).toHaveLength(0)
    expect(
      activeBlurRules.filter(([selector]) => selector.includes(".shell-header"))
    ).toHaveLength(1)
  })

  it("uses flat theme tokens for ordinary chrome", () => {
    const ordinaryMaterialTokens = [
      "--app-control-rest",
      "--app-control-selected",
      "--app-control-hover",
      "--app-control-border",
      "--app-glass-surface",
      "--app-panel-surface",
      "--app-ambient-canvas",
      "--app-floating-menu-surface",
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
      /\.memory-file-skeleton[^{]*\{[^}]*linear-gradient\(/s
    )
  })

  it("replaces the black activity capsule with the checked-card indicator", () => {
    expect(styles).toMatch(
      /\.card-indicator-toggle \{[\s\S]*?width: var\(--app-target-min\);[\s\S]*?background: transparent;/
    )
    expect(styles).toMatch(
      /\.card-indicator-toggle\.has-count \{[\s\S]*?width: auto;[\s\S]*?background: var\(--app-raised\);/
    )
    expect(styles).not.toContain(".v2-island-toggle")
    expect(styles).not.toContain(".v2-live-header-action")
    expect(styles).not.toContain(".v2-persistent-island")
  })

  it("centers the memory dropdown between the mobile header controls", () => {
    expect(styles).toMatch(
      /\.shell-header \{[\s\S]*?grid-template-columns: 68px minmax\(0, 1fr\) 68px;/
    )
    expect(styles).toMatch(
      /\.shell-header > \.workspace-context \{[\s\S]*?grid-column: 2;[\s\S]*?width: 100%;/
    )
    expect(styles).toMatch(
      /\.shell-header \.workspace-trigger \{[\s\S]*?justify-content: center;[\s\S]*?background: transparent;/
    )
    expect(styles).toMatch(
      /\.shell-header > \.card-indicator-anchor \{[\s\S]*?grid-column: 3;/
    )
    expect(styles).toMatch(
      /@media \(max-width: 359px\) \{[\s\S]*?\.shell-header \.workspace-trigger \{[\s\S]*?gap: 3px;[\s\S]*?padding-inline: 0;[\s\S]*?\.shell-header \.workspace-trigger-icon \{[\s\S]*?width: 24px;/
    )
  })

  it("anchors desktop header controls to the pill edges", () => {
    expect(styles).toMatch(
      /@media \(min-width: 1024px\) \{[\s\S]*?\.shell-header \{[\s\S]*?grid-template-columns: minmax\(0, 1fr\) auto minmax\(0, 1fr\);[\s\S]*?padding: 5px 12px;/
    )
    expect(styles).toMatch(
      /\.shell-header \.header-title\.is-desktop \{[\s\S]*?justify-self: start;[\s\S]*?padding-inline: 8px;/
    )
    expect(styles).toMatch(
      /\.shell-header > \.card-indicator-anchor \{[\s\S]*?grid-column: 3;[\s\S]*?justify-self: end;/
    )
  })

  it("attaches memory options to the full header card on mobile and desktop", () => {
    expect(styles).toMatch(
      /\.shell-header:is\(\s*\[data-header-drawer-layout="memory"\],\s*\[data-header-drawer-layout="notifications"\]\s*\) \{[\s\S]*?overflow: visible;[\s\S]*?border-radius: 0;[\s\S]*?background: var\(--app-surface\);/
    )
    expect(styles).toMatch(
      /:is\(\.header-memory-drawer, \.header-notifications-drawer\) \{[\s\S]*?top: calc\(100% - 10px\);[\s\S]*?right: 0;[\s\S]*?left: 0;[\s\S]*?border-top: 0;[\s\S]*?border-radius: 0 0 20px 20px;/
    )
    expect(styles).toMatch(
      /:is\(\s*\.header-memory-drawer,\s*\.header-notifications-drawer\s*\)\[data-active="true"\] \{[\s\S]*?visibility: visible;[\s\S]*?pointer-events: auto;[\s\S]*?transform: translate3d\(0, 0, 0\) scale\(1\);/
    )
    expect(styles).toMatch(
      /@media \(min-width: 1024px\) \{[\s\S]*?\.shell-header:is\(\s*\[data-header-drawer-layout="memory"\],\s*\[data-header-drawer-layout="notifications"\]\s*\) \{[\s\S]*?border-radius: 28px 28px 0 0;[\s\S]*?:is\(\.header-memory-drawer, \.header-notifications-drawer\) \{[\s\S]*?right: -1px;[\s\S]*?left: -1px;[\s\S]*?border-radius: 0 0 28px 28px;/
    )
  })

  it("keeps desktop header search controls inside the compact header", () => {
    expect(styles).toMatch(
      /@media \(min-width: 1024px\) \{[\s\S]*?\.shell-header\[data-device="desktop"\][\s\S]*?\.quick-search\.is-header[\s\S]*?\.quick-search-header \{[\s\S]*?height: 100%;[\s\S]*?padding-block: 1px;/
    )
  })

  it("gives Studio's attached drawers the same painted surface as the header", () => {
    expect(studioStyles).toMatch(
      /\.studio-shell\s*\.shell-header\s*:is\(\s*\.header-memory-drawer,\s*\.header-notifications-drawer,\s*\.header-context-drawer\s*\)\s*\{\s*position: absolute;\s*inset: calc\(100% - 1px\) -1px auto;\s*top: calc\(100% - 5px\);/
    )
    expect(studioStyles).toMatch(
      /\.studio-shell\s*\.shell-header\s*:is\(\s*\.header-memory-drawer,\s*\.header-notifications-drawer,\s*\.header-context-drawer\s*\)\[data-header-motion-panel\]\s*\{\s*background: var\(--app-header-surface\) !important;/
    )
  })

  it("makes the header Space drawer subtree immediately focusable only in reduced motion", () => {
    const reducedMotionOverride = styles.match(
      /@media \(prefers-reduced-motion: reduce\) \{\s*\.header-memory-drawer,\s*\.header-memory-drawer \* \{\s*transition: none !important;\s*\}\s*\}/
    )
    // Resetting only the drawer leaves inherited visibility transitioning on
    // its body/groups; resetting duration to 1ms still loses synchronous focus.
    expect(reducedMotionOverride).not.toBeNull()
    expect(reducedMotionOverride!.index).toBeGreaterThan(
      styles.indexOf("transition-duration: 1ms !important")
    )
    // Normal-motion opening/closing keeps its existing animated transition.
    expect(styles).toMatch(
      /:is\(\.header-memory-drawer, \.header-notifications-drawer\) \{[^}]*transition:\s*opacity var\(--app-motion-state\) var\(--app-ease-out-quart\),\s*transform var\(--app-motion-surface\) var\(--app-ease-out-expo\),\s*visibility 0s linear var\(--app-motion-state\);/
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
      /\.composer-form-body,[\s\S]*?width: min\(calc\(100% - 24px\), var\(--app-chat-rail\)\) !important;[\s\S]*?border-radius: 28px;[\s\S]*?background: var\(--app-surface\) !important;/
    )
    // Add | field | Live + Send: the send slot carries the live button, and
    // Temporary chat moved to the header.
    expect(desktopComposer).toMatch(
      /grid-template-columns: var\(--app-composer-control\) minmax\(0, 1fr\) auto;/
    )
    expect(desktopComposer).not.toContain("v2-composer-temporary-slot")
    expect(desktopComposer).toMatch(/\.composer-send-slot \{\s*grid-column: 3;/)
    expect(desktopComposer).toMatch(
      /\.composer-form-body:is\([\s\S]*?data-v2-composer-layout="model"[\s\S]*?\) \{[\s\S]*?border-top-color: transparent;[\s\S]*?border-radius: 0 0 28px 28px;/
    )
    expect(desktopComposer).toMatch(
      /\.composer-form-body,[\s\S]*?box-shadow: none !important;/
    )
    expect(desktopComposer).toMatch(
      /\.composer-form-body:focus-within[\s\S]*?\.composer-form-body:focus-within[\s\S]*?\.composer-context-deck \{[\s\S]*?border-color: color-mix\(in srgb, var\(--app-ink\) 42%, var\(--app-line\)\);/
    )
  })

  it("renders icon controls without grey padding across V2 surfaces", () => {
    expect(styles).toContain("--app-icon-control-size: 24px")
    expect(styles).toContain("--app-icon-control-emphasis-size: 28px")
    expect(styles).toMatch(
      /\.product-shell \.composer-plus-slot button,[\s\S]*?\.product-shell \.composer-send-slot button \{[\s\S]*?padding: 0 !important;[\s\S]*?background: transparent !important;/
    )
    expect(styles).toMatch(
      /:is\(\.product-shell, \.portal-scope\) \.dock-cluster \{[\s\S]*?padding: 0 !important;[\s\S]*?background: transparent !important;/
    )
    expect(styles).toMatch(
      /\.workspace-trigger:is\(:hover, :focus-visible\) \{\s*background: transparent !important;/
    )
    expect(styles).toMatch(
      /\.file-kind:not\(\.has-preview\) \{[\s\S]*?padding: 0 !important;[\s\S]*?background: transparent !important;/
    )
    expect(styles).toMatch(
      /\[data-button-size="icon"\],[\s\S]{0,120}\[data-icon-only="true"\][\s\S]{0,40}\) \{[\s\S]*?min-width: var\(--app-target-min\);[\s\S]*?background: transparent !important;/
    )
    expect(styles).not.toContain(
      "button:has(> :is(.brand-icon, svg):only-child)"
    )
    expect(styles).toMatch(
      /\.sidebar-settings-link[\s\S]*?> span:first-child \{[\s\S]*?background: transparent !important;/
    )
  })

  it("keeps the fill of primary and destructive icon buttons", () => {
    // Their icon color is meant for the fill: without it, it can't be seen.
    const flattened = [
      ...styles.matchAll(
        /button:is\(\s*\.icon-action,\s*\[data-button-size="icon"\],\s*\[data-icon-only="true"\]\s*\)([^{}]*)\{([^}]*)\}/g
      ),
    ].filter(([, , body]) => body.includes("background: transparent"))

    expect(flattened).toHaveLength(1)
    expect(flattened[0][1].trim()).toBe(
      ':not(:where([data-variant="default"], [data-variant="destructive"]))'
    )
  })

  it("keeps touch targets and focus feedback after flattening icon chrome", () => {
    expect(styles).toMatch(
      /\.product-shell \.composer-plus-slot button,[\s\S]*?width: var\(--app-composer-control\) !important;[\s\S]*?min-height: var\(--app-composer-control\) !important;/
    )
    expect(styles).toMatch(
      /\.product-shell \.composer-plus-slot button:focus-visible,[\s\S]*?box-shadow: var\(--app-focus-ring\) !important;/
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
      /\.mobile-command-region[\s\S]*?\.dock-cluster \{[\s\S]*?padding: 2px 4px !important;[\s\S]*?background: var\(--app-raised\) !important;/
    )
    expect(exception).toMatch(
      /\.mobile-command-region[\s\S]*?\.tab-button\.is-detached-temporary \{[\s\S]*?background: var\(--app-raised\) !important;/
    )
    expect(exception).not.toContain(".sidebar-navigation")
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
    expect(styles).toContain("--app-composer-control: 48px;")
    // The light theme's `html:not(.dark) .product-shell .composer-form-body`
    // reset sets padding: 0 !important; the mobile card's inset must outweigh
    // it or Add and Send sit on the card's border.
    expect(exception).toMatch(
      /html:is\(\.dark, :not\(\.dark\)\)\s+\.product-shell\.product-shell\s+\.mobile-command-region\s+\.composer-form-body \{[^}]*?border-radius: calc\(var\(--app-composer-control\) \/ 2 \+ 6px\);[^}]*?padding: 4px 6px 6px !important;/
    )
    expect(exception).toMatch(
      /\.composer-plus-slot button,[\s\S]*?\.composer-send-slot:not\(\[data-composer-mode="stop"\]\)\s+button:not\(\.composer-stop-button\)[\s\S]*?background: var\(--app-raised\) !important;/
    )
    expect(exception).toMatch(
      /:is\(\.composer-plus-slot, \.composer-send-slot\)[\s\S]*?> svg \{[\s\S]*?width: 28px !important;[\s\S]*?height: 28px !important;/
    )
    expect(styles).toMatch(
      /button\[data-expanded\][\s\S]*?> \.brand-icon[\s\S]*?\.chat-plus-mark \{\s*transform: rotate\(45deg\);/
    )
    expect(styles).not.toMatch(
      /button\[data-expanded\][^{]*> \.brand-icon \{\s*transform: rotate\(45deg\);/
    )
  })
})
