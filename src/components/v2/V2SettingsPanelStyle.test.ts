import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")
const primitives = readFileSync(
  resolve("src/components/v2/V2SettingsPrimitives.tsx"),
  "utf8"
)
const appShell = readFileSync(
  resolve("src/components/modals/Settings/SettingsAppShell.tsx"),
  "utf8"
)

const fullWidthPages = [
  "settings-apps-content",
  "v2-settings-groups-page",
  "v2-storage-settings-page",
  "v2-teleport-settings-page",
  "v2-settings-mcp-page",
]

describe("V2 shared settings panel styles", () => {
  it.each(fullWidthPages)(
    "does not apply bounded form row rules to the %s page",
    (pageClass) => {
      const studio = readFileSync(
        resolve("src/components/v2/V2StudioSettings.css"),
        "utf8"
      )
      const formRules = studio.slice(
        studio.indexOf("/* The same bounded form rhythm"),
        studio.indexOf(".v2-studio-shell .v2-instructions-page")
      )
      const root = document.createElement("div")
      root.className = "v2-studio-shell"
      root.innerHTML = `<div class="v2-studio-settings-content"><div class="v2-settings-page"><div class="v2-settings-group-heading"><h3>Heading</h3></div><div class="v2-settings-row-copy"></div><div class="v2-settings-row-title"></div><div class="v2-settings-row-description"></div><div class="v2-settings-row-action"><button role="switch"></button></div></div></div>`
      const page = root.querySelector(".v2-settings-page")!
      const selectors = [...formRules.matchAll(/([^{}]+)\{[^{}]*\}/g)]
        .map((match) => match[1].trim())
        .filter((selector) => !selector.includes(".v2-settings-page:not"))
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
        resolve("src/components/v2/V2StudioSettings.css"),
        "utf8"
      )
      const comment = studio.indexOf("/* AI and connection forms center")
      const wideRules = studio.slice(
        studio.indexOf("@media (min-width: 1024px)", comment),
        studio.indexOf(
          ".v2-instructions-editor .v2-instructions-save-bar",
          comment
        )
      )
      const root = document.createElement("div")
      root.className = "v2-studio-shell"
      root.innerHTML = `<div class="v2-studio-settings-layout" data-space="ai"><div class="v2-studio-settings-content"><div class="v2-studio-configuration-heading"></div><div class="v2-settings-route"><div class="v2-settings-page"></div></div></div></div>`
      const page = root.querySelector(".v2-settings-page")!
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
      resolve("src/components/v2/V2StudioSettings.css"),
      "utf8"
    )
    const rule = studio.match(
      /\.v2-settings-page:not\(([^}]+?)\)\s*\{\s*width:\s*100%;\s*max-width:\s*760px;/
    )
    expect(rule).not.toBeNull()
    for (const name of [
      "settings-apps-content",
      "v2-settings-groups-page",
      "v2-storage-settings-page",
      "v2-teleport-settings-page",
      "v2-settings-mcp-page",
    ]) {
      expect(rule![1]).toContain(`.${name}`)
    }
    expect(rule![1]).not.toContain("v2-settings-dev-page")
  })

  it("uses explicit V2 page, group, row, and empty-state primitives", () => {
    expect(primitives).toContain('cn("v2-settings-page"')
    expect(primitives).toContain('cn("v2-settings-group"')
    expect(primitives).toContain('cn("v2-settings-row"')
    expect(primitives).toContain('cn("v2-settings-empty"')
    expect(styles).toMatch(
      /\.v2-settings-page \{[\s\S]*?gap: 24px;[\s\S]*?padding: 28px var\(--v2-settings-panel-gutter\) 40px;/
    )
    expect(styles).toMatch(
      /\.v2-settings-group-body \{[\s\S]*?border-block: 1px solid var\(--v2-line\);[\s\S]*?border-radius: 0;[\s\S]*?background: transparent;[\s\S]*?box-shadow/s
    )
    expect(styles).toMatch(
      /\.v2-settings-row \{[\s\S]*?border-top: 1px solid var\(--v2-line\);/
    )
  })

  it("keeps the legacy card bridge scoped while surfaces migrate", () => {
    expect(styles).toMatch(
      /\.v2-settings-panel-system[\s\S]*?\.settings-surface-scroll:not\(\[data-settings-tab="models"\]\)[\s\S]*?\[data-slot="card"\][\s\S]*?border: 1px solid var\(--v2-line\) !important;[\s\S]*?border-radius: 14px !important;[\s\S]*?box-shadow: none !important;/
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
    expect(primitives).toContain("export const V2SettingsActionRow")
    expect(primitives).toContain("export const V2SettingsDisclosure")
    expect(primitives).toContain('class="v2-settings-row-open"')
    expect(primitives).toContain('data-tone={props.tone ?? "neutral"}')
    expect(appShell).toContain("<V2SettingsActionRow")
    expect(appShell).not.toContain("v2-app-row-open")
    expect(styles).toMatch(
      /\.v2-settings-action-row > \.v2-settings-row-meta \{[\s\S]*?pointer-events: none;/
    )
    expect(styles).toMatch(
      /\.v2-settings-row-open:focus-visible \{[\s\S]*?outline: 2px solid var\(--v2-ink\);/
    )
    expect(styles).toContain(
      ".v2-settings-disclosure + .v2-settings-disclosure"
    )
    expect(styles).toContain(":not(.v2-settings-row-open)")
    expect(styles).toContain(
      '.v2-settings-action-row[data-tone="positive"]:is(:hover, :focus-within)'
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
    expect(styles).toContain(".v2-personalization-preview")
    expect(styles).toContain(
      ".v2-personalization-settings .v2-interface-settings-row"
    )
    expect(styles).toContain(".v2-personalization-primary-themes")
    expect(styles).toMatch(
      /\.v2-personalization-settings \.v2-interface-settings-group-body \{[\s\S]*?border-block: 1px solid var\(--v2-line\);[\s\S]*?border-inline: 0;[\s\S]*?border-radius: 0;/
    )
  })

  it("uses one native Luma-style scroll owner for composed Usage settings", () => {
    expect(styles).toMatch(
      /\.v2-usage-page \{[\s\S]*?height: 100%;[\s\S]*?overflow-y: auto;[\s\S]*?scrollbar-width: thin;/
    )
    expect(styles).toMatch(
      /\.v2-usage-settings\s+:is\([\s\S]*?\.settings-surface-scroll[\s\S]*?\) \{[\s\S]*?height: auto !important;[\s\S]*?overflow: visible !important;/
    )
    expect(styles).toMatch(
      /\.v2-settings-panel-system \.settings-surface-scroll \{[\s\S]*?overscroll-behavior-y: contain;[\s\S]*?scrollbar-width: thin;/
    )
    expect(styles).toContain(".v2-usage-settings")
    expect(styles).not.toContain(".v2-usage-summary-row")
    expect(styles).not.toContain(".v2-usage-rail")
  })

  it("keeps mobile Settings controls and dock clearance reachable", () => {
    expect(styles).toMatch(
      /@media \(max-width: 1023px\) \{[\s\S]*?\.v2-settings-panel-system[\s\S]*?min-height: var\(--v2-target-min\) !important;/
    )
    expect(styles).toMatch(
      /\.v2-settings-surface \.settings-surface-scroll \{[\s\S]*?padding-bottom: calc\(96px \+ env\(safe-area-inset-bottom\)\) !important;/
    )
    expect(styles).toMatch(
      /\.v2-settings-panel-system \.settings-surface-scroll button \{[\s\S]*?min-width: var\(--v2-target-min\) !important;/
    )
  })
})
