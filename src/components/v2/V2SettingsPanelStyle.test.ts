import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")

describe("V2 shared settings panel styles", () => {
  it("adapts legacy cards into flat divided sections", () => {
    expect(styles).toMatch(
      /\.v2-settings-panel-system[\s\S]*?\.settings-surface-scroll:not\(\[data-settings-tab="models"\]\)[\s\S]*?\[data-slot="card"\][\s\S]*?border-bottom: 1px solid var\(--v2-line\) !important;[\s\S]*?background: transparent !important;[\s\S]*?box-shadow: none !important;/
    )
    expect(styles).toMatch(
      /\[data-slot="card-header"\][\s\S]*?padding: 16px 0 8px !important;/
    )
    expect(styles).toMatch(
      /\[data-slot="card-content"\][\s\S]*?padding: 0 0 16px !important;/
    )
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

  it("gives Interface one preview frame and compact desktop control rows", () => {
    expect(styles).toMatch(
      /\.v2-interface-preview-shell \{[\s\S]*?border: 0 !important;[\s\S]*?background: transparent !important;/
    )
    expect(styles).toMatch(
      /\.v2-interface-settings-row \{[\s\S]*?grid-template-columns: 32px minmax\(150px, 0\.78fr\) minmax\(260px, 1\.22fr\);/
    )
    expect(styles).toMatch(
      /\.v2-interface-theme-grid \{[\s\S]*?grid-template-columns: repeat\(3, minmax\(0, 1fr\)\) !important;/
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
  })
})
