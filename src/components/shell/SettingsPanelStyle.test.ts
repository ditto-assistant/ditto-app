import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/shell/app.css"), "utf8")
const primitives = readFileSync(
  resolve("src/components/shell/SettingsPrimitives.tsx"),
  "utf8"
)
const appShell = readFileSync(
  resolve("src/components/modals/Settings/SettingsAppShell.tsx"),
  "utf8"
)

const fullWidthPages = [
  "settings-apps-content",
  "settings-groups-page",
  "storage-settings-page",
  "teleport-settings-page",
  "settings-mcp-page",
]

describe("V2 shared settings panel styles", () => {
  // A hidden box still scrolls for scrollIntoView(), which pushed the workflow
  // form under the top bar with no way to scroll it back (DITTO-4898).
  it("clips the page wrapper so nothing inside can scroll it", () => {
    const studio = readFileSync(
      resolve("src/components/shell/StudioSettings.css"),
      "utf8"
    )
    const wrapper = studio.match(
      /\n\.studio-shell \.studio-settings-content \{([^}]*)\}/
    )?.[1]
    const overflows = [...(wrapper ?? "").matchAll(/^\s*overflow: (\w+);/gm)]
    expect(overflows.map((match) => match[1])).toEqual(["hidden", "clip"])
  })

  it.each(fullWidthPages)(
    "does not apply bounded form row rules to the %s page",
    (pageClass) => {
      const studio = readFileSync(
        resolve("src/components/shell/StudioSettings.css"),
        "utf8"
      )
      const formRules = studio.slice(
        studio.indexOf("/* The same bounded form rhythm"),
        studio.indexOf(".studio-shell .instructions-page")
      )
      const root = document.createElement("div")
      root.className = "studio-shell"
      root.innerHTML = `<div class="studio-settings-content"><div class="settings-page"><div class="settings-group-heading"><h3 class="settings-group-title">Heading</h3></div><div class="settings-row-copy"></div><div class="settings-row-title"></div><div class="settings-row-description"></div><div class="settings-row-action"><button role="switch"></button></div></div></div>`
      const page = root.querySelector(".settings-page")!
      const selectors = [...formRules.matchAll(/([^{}]+)\{[^{}]*\}/g)]
        .map((match) => match[1].trim())
        .filter((selector) => !selector.includes(".settings-page:not"))
      expect(selectors).toHaveLength(6)
      document.body.append(root)
      try {
        for (const selector of selectors) {
          expect(document.querySelector(selector), selector).not.toBeNull()
        }
        page.classList.add(pageClass)
        for (const selector of selectors) {
          expect(document.querySelector(selector), selector).toBeNull()
        }
      } finally {
        root.remove()
      }
    }
  )

  it.each(fullWidthPages)(
    "keeps the wide heading and gutter rules off the %s page",
    (pageClass) => {
      const studio = readFileSync(
        resolve("src/components/shell/StudioSettings.css"),
        "utf8"
      )
      const comment = studio.indexOf("/* AI and connection forms use")
      const wideRules = studio.slice(
        studio.indexOf("@media (min-width: 1024px)", comment),
        studio.indexOf(".instructions-editor .instructions-save-bar", comment)
      )
      const root = document.createElement("div")
      root.className = "studio-shell"
      root.innerHTML = `<div class="studio-settings-layout" data-space="ai"><div class="studio-settings-content"><div class="studio-configuration-heading"></div><div class="settings-route"><div class="settings-page"></div></div></div></div>`
      const page = root.querySelector(".settings-page")!
      const selectors = [...wideRules.matchAll(/([^{}]+)\{[^{}]*\}/g)].map(
        (match) => match[1].trim()
      )
      expect(selectors).toHaveLength(2)
      document.body.append(root)
      try {
        for (const selector of selectors) {
          expect(document.querySelector(selector), selector).not.toBeNull()
        }
        page.classList.add(pageClass)
        for (const selector of selectors) {
          expect(document.querySelector(selector), selector).toBeNull()
        }
      } finally {
        root.remove()
      }
    }
  )

  it("keeps full-width AI and Connections compositions outside the new form cap", () => {
    const studio = readFileSync(
      resolve("src/components/shell/StudioSettings.css"),
      "utf8"
    )
    const rule = studio.match(
      /\.settings-page:not\(([^}]+?)\)\s*\{\s*width:\s*100%;\s*max-width:\s*760px;/
    )
    expect(rule).not.toBeNull()
    for (const name of [
      "settings-apps-content",
      "settings-groups-page",
      "storage-settings-page",
      "teleport-settings-page",
      "settings-mcp-page",
    ]) {
      expect(rule![1]).toContain(`.${name}`)
    }
    expect(rule![1]).not.toContain("settings-dev-page")
  })

  it("keeps the search pill as the only focus indicator inside the drawer (DITTO-1917)", () => {
    expect(styles).toMatch(
      /:is\(\.product-shell, \.portal-scope\) \.search-field\.search-field:focus-within \{\s*box-shadow: var\(--app-focus-ring\);/
    )
    expect(styles).toMatch(
      /#v2-top-drawer-root\s+(?:\.search-field){3}\s+input:focus-visible,\s*html \.product-shell\.studio-shell \.search-field input:focus-visible \{\s*outline: 0;/
    )
  })

  it("uses explicit V2 page, group, row, and empty-state primitives", () => {
    expect(primitives).toContain('cn("settings-page"')
    expect(primitives).toContain('cn("settings-group"')
    expect(primitives).toContain('cn("settings-row"')
    expect(primitives).toContain('cn("settings-empty"')
    expect(styles).toMatch(
      /\.settings-page \{[\s\S]*?gap: 24px;[\s\S]*?padding: 28px var\(--app-settings-panel-gutter, 20px\) 40px;/
    )
    expect(styles).toMatch(
      /\.settings-group-body \{[\s\S]*?border-block: 1px solid var\(--app-line\);[\s\S]*?border-radius: 0;[\s\S]*?background: transparent;[\s\S]*?box-shadow/s
    )
    expect(styles).toMatch(
      /\.settings-row \{[\s\S]*?border-top: 1px solid var\(--app-line\);/
    )
  })

  it("keeps the legacy card bridge scoped while surfaces migrate", () => {
    expect(styles).toMatch(
      /\.settings-panel-system[\s\S]*?\.settings-surface-scroll:not\(\[data-settings-tab="models"\]\)[\s\S]*?\[data-slot="card"\][\s\S]*?border: 1px solid var\(--app-line\) !important;[\s\S]*?border-radius: 14px !important;[\s\S]*?box-shadow: none !important;/
    )
    expect(styles).toMatch(
      /\[data-slot="card-header"\][\s\S]*?padding: 15px 16px 11px !important;/
    )
    expect(styles).toMatch(
      /\[data-slot="card-content"\][\s\S]*?padding: 16px !important;/
    )
    expect(styles).toMatch(
      /\[data-slot="card"\][\s\S]*?\[data-slot="card"\] \{[\s\S]*?border-radius: 0 !important;[\s\S]*?background: transparent !important;/
    )
  })

  it("shares semantic action and disclosure rows with the Apps shell", () => {
    expect(primitives).toContain("export const SettingsActionRow")
    expect(primitives).toContain("export const SettingsDisclosure")
    expect(primitives).toContain('class="settings-row-open"')
    expect(primitives).toContain('data-tone={props.tone ?? "neutral"}')
    expect(appShell).toContain("<SettingsActionRow")
    expect(appShell).not.toContain("v2-app-row-open")
    expect(styles).toMatch(
      /\.settings-action-row > \.settings-row-meta \{[\s\S]*?pointer-events: none;/
    )
    expect(styles).toMatch(
      /\.settings-row-open:focus-visible \{[\s\S]*?outline: 2px solid var\(--app-ink\);/
    )
    expect(styles).toContain(".settings-disclosure + .settings-disclosure")
    expect(styles).toContain(":not(.settings-row-open)")
    expect(styles).toContain(
      '.settings-action-row[data-tone="positive"]:is(:hover, :focus-within)'
    )
    expect(styles).not.toContain(".v2-app-row-open")
  })

  it("keeps old controls flat while preserving the native V2 Models catalog", () => {
    expect(styles).toContain(
      '.settings-surface-scroll:not([data-settings-tab="models"])'
    )
    expect(styles).toMatch(
      /:where\(\s*button,\s*\[data-slot="button"\],\s*\[data-slot="input"\],\s*\[data-slot="textarea"\]\s*\) \{[\s\S]*?background-image: none !important;/
    )
    expect(styles).toMatch(
      /:where\([\s\S]*?\[data-slot="input"\][\s\S]*?\) \{\s*box-shadow: none !important;/
    )
  })

  it("keeps Personalization preview, setting rows, and theme choices explicit", () => {
    expect(styles).toContain(".personalization-preview")
    expect(styles).toContain(
      ".personalization-settings .interface-settings-row"
    )
    expect(styles).toContain(".personalization-primary-themes")
    expect(styles).toMatch(
      /\.personalization-settings \.interface-settings-group-body \{[\s\S]*?border-block: 1px solid var\(--app-line\);[\s\S]*?border-inline: 0;[\s\S]*?border-radius: 0;/
    )
  })

  // DITTO-3562: the rule below won, and its ring is clipped by the row's card.
  it("keeps the row's own focus outline where Settings resets buttons", () => {
    const reset = styles.indexOf(
      ":where(button, input:not(.directory-search-input), textarea):focus-visible {"
    )
    expect(styles.slice(reset, reset + 200)).toContain("outline: 0 !important;")
    expect(styles).toMatch(
      /\.settings-surface-scroll\s+\.settings-row-open\.settings-row-open:focus-visible \{\s*outline: 2px solid var\(--app-ink\) !important;\s*outline-offset: -3px !important;/
    )
  })

  it("uses one native Luma-style scroll owner for composed Usage settings", () => {
    expect(styles).toMatch(
      /\.usage-page \{[\s\S]*?height: 100%;[\s\S]*?overflow-y: auto;[\s\S]*?scrollbar-width: thin;/
    )
    expect(styles).toMatch(
      /\.usage-settings\s+:is\([\s\S]*?\.settings-surface-scroll[\s\S]*?\) \{[\s\S]*?height: auto !important;[\s\S]*?overflow: visible !important;/
    )
    expect(styles).toMatch(
      /\.settings-panel-system \.settings-surface-scroll \{[\s\S]*?overscroll-behavior-y: contain;[\s\S]*?scrollbar-width: thin;/
    )
    expect(styles).toContain(".usage-settings")
    expect(styles).not.toContain(".v2-usage-summary-row")
    expect(styles).not.toContain(".v2-usage-rail")
  })

  it("keeps mobile Settings controls and dock clearance reachable", () => {
    expect(styles).toMatch(
      /@media \(max-width: 1023px\) \{[\s\S]*?\.settings-panel-system[\s\S]*?min-height: var\(--app-target-min\) !important;/
    )
    expect(styles).toMatch(
      /\.settings-surface \.settings-surface-scroll \{\s*--settings-scroll-end-space: calc\(96px \+ env\(safe-area-inset-bottom\)\);\s*padding-bottom: var\(--settings-scroll-end-space\) !important;/
    )
    expect(styles).toMatch(
      /\.settings-panel-system \.settings-surface-scroll button \{[\s\S]*?min-width: var\(--app-target-min\) !important;/
    )
  })

  it("rests the Instructions save bar on the screen edge, not over a field", () => {
    const studio = readFileSync(
      resolve("src/components/shell/StudioSettings.css"),
      "utf8"
    )
    // The offset must cancel the scroll area's own end padding, or the bar
    // sticks that far up the page and splits the field behind it.
    expect(studio).toMatch(
      /\n\.instructions-save-bar \{[^}]*position: sticky;[^}]*bottom: calc\(-1 \* var\(--settings-scroll-end-space, 0px\)\);/
    )
  })
})
