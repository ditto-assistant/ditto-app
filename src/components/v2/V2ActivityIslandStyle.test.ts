import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")
const overlay = readFileSync(
  resolve("src/components/v2/V2LiquidNotificationOverlay.tsx"),
  "utf8"
)
const activityIsland = readFileSync(
  resolve("src/components/v2/V2ActivityIsland.tsx"),
  "utf8"
)

describe("V2 activity island styles", () => {
  it("keeps the software island control in the checked-card header slot", () => {
    expect(styles).toMatch(
      /\.v2-shell-header \{[\s\S]*?padding: env\(safe-area-inset-top\) 16px 0;/
    )
    expect(styles).toMatch(
      /\.v2-card-indicator-anchor \{[\s\S]*?min-width: var\(--v2-target-min\);[\s\S]*?height: var\(--v2-target-min\);/
    )
    expect(styles).toMatch(
      /\.v2-shell-header > \.v2-card-indicator-anchor \{[\s\S]*?grid-column: 3;[\s\S]*?justify-self: end;/
    )
    expect(styles).not.toContain(".v2-persistent-island")
    expect(styles).not.toContain("is-notch-attached")
    expect(styles).not.toContain("is-notch")
  })

  it("keeps unresolved and idle physical island anchors non-interactive", () => {
    expect(styles).toMatch(
      /\.v2-island-anchor\.is-resolving,[\s\S]*?\.v2-island-anchor\.is-physical:not\(\.has-foreground-activity\):not\(\s*\.has-liquid-notification\s*\) \{[\s\S]*?pointer-events: none;/
    )
    expect(styles).toMatch(
      /\.v2-island-anchor\.has-foreground-activity \{[\s\S]*?pointer-events: auto;/
    )
  })

  it("grows a compact rippling preview from the software island", () => {
    expect(styles).toMatch(
      /\.v2-island-anchor\.has-liquid-notification\.is-software[\s\S]*?\.v2-card-indicator-toggle \{[\s\S]*?border-color: transparent;[\s\S]*?border-radius: 22px 22px 12px 12px;/
    )
    expect(styles).toMatch(
      /\.v2-island-notification\[data-island-presentation="software"\] \{[\s\S]*?top: 36px;/
    )
    expect(styles).toMatch(
      /\.v2-island-notification\[data-island-phase="growing"\][\s\S]*?\.v2-island-notification-preview \{[\s\S]*?animation: v2-island-ink-grow/
    )
    expect(styles).toMatch(
      /\.v2-island-notification\[data-island-phase="growing"\][\s\S]*?\.v2-island-ripple-edge \{[\s\S]*?animation: v2-island-ripple-grow/
    )
    expect(styles).toMatch(/--v2-island-ripple-duration: 2s;/)
  })

  it("joins every phase with smoothly outlined, underlapping liquid shoulders", () => {
    expect(styles).toMatch(
      /\.v2-island-liquid-shoulders \{[\s\S]*?z-index: 2;[\s\S]*?grid-template-columns:[\s\S]*?var\(--v2-island-neck-width\)[\s\S]*?clip-path: inset/
    )
    expect(styles).toMatch(
      /\.v2-island-liquid-shoulder-body \{[\s\S]*?fill: var\(--v2-island\);/
    )
    expect(styles).toMatch(
      /\.v2-island-liquid-shoulder-outline \{[\s\S]*?fill: none;[\s\S]*?stroke: rgb\(255 255 255 \/ 0\.08\);[\s\S]*?stroke-linecap: round;/
    )
    expect(styles).toMatch(
      /\.v2-island-liquid-shoulder \{[\s\S]*?width: 100%;[\s\S]*?height: 28px;/
    )
    expect(styles).not.toContain(".v2-island-liquid-spine")
    expect(styles).not.toMatch(
      /\.v2-island-liquid-shoulder\.is-right\s*\{[^}]*transform:/
    )
    expect(styles).toMatch(
      /\.v2-island-liquid-shoulder\.is-left \{[\s\S]*?grid-column: 1;/
    )
    expect(styles).toMatch(
      /\.v2-island-liquid-shoulder\.is-right \{[\s\S]*?grid-column: 3;/
    )
    expect(overlay).toContain("M46 24C78 24 100 20 100 0V28H46Z")
    expect(overlay).toContain("M46 24C78 24 100 20 100 0")
    expect(overlay).toContain("M0 0C0 20 22 24 54 24V28H0Z")
    expect(overlay).toContain("M0 0C0 20 22 24 54 24")
    expect(styles).toMatch(
      /\.v2-island-notification\[data-island-phase="expanded"\][\s\S]*?\.v2-island-liquid-shoulders \{[\s\S]*?clip-path: inset\(0\);/
    )
  })

  it("fills only the physical-island neck beneath the native capsule", () => {
    expect(styles).toMatch(
      /\.v2-product-shell,[\s\S]*?--v2-island-capsule-width: 126px;/
    )
    expect(styles).toMatch(
      /\.v2-island-physical-bridge \{[\s\S]*?width: var\(--v2-island-capsule-width\);[\s\S]*?grid-column: 2;[\s\S]*?background: var\(--v2-island\);/
    )
    expect(overlay).toContain(
      '<Show when={props.presentationMode === "physical"}>'
    )
    expect(styles).toMatch(
      /\.v2-island-task-activity \{[\s\S]*?pointer-events: auto;/
    )
    expect(activityIsland).toContain("<V2IslandLiquidShoulders")
  })

  it("centers physical island surfaces on the viewport", () => {
    expect(styles).toMatch(
      /\.v2-island-task-activity \{[\s\S]*?position: fixed;[\s\S]*?top: env\(safe-area-inset-top, 0px\);[\s\S]*?left: 50vw;/
    )
    expect(styles).toMatch(
      /\.v2-island-notification\[data-island-presentation="physical"\] \{[\s\S]*?position: fixed;[\s\S]*?top: env\(safe-area-inset-top, 0px\);[\s\S]*?left: 50vw;/
    )
  })

  it("matches the system pill and molds compact task shoulders behind it", () => {
    expect(styles).toMatch(
      /\.v2-island-anchor\.is-physical \{[\s\S]*?--v2-island: #000;/
    )
    expect(styles).toMatch(
      /\.v2-island-task-activity:not\(\.is-expanded\) \{[\s\S]*?--v2-island-neck-width: var\(--v2-island-capsule-width\);/
    )
    expect(styles).toMatch(
      /\.v2-island-task-activity \{[\s\S]*?--v2-island-compact-shoulder-inset: max\(0px, calc\(\(100% - 160px\) \/ 2\)\);/
    )
    expect(styles).toMatch(
      /\.v2-island-task-activity:not\(\.is-expanded\) \.v2-island-liquid-shoulders \{[\s\S]*?z-index: 0;/
    )
    expect(styles).toMatch(
      /\.v2-island-task-activity:not\(\.is-expanded\)\s+\.v2-island-liquid-shoulder-outline \{[\s\S]*?display: none;/
    )
    expect(styles).toMatch(
      /\.v2-island-task-activity:not\(\.is-expanded\) \.v2-island-task-preview \{[\s\S]*?margin-top: -10px;[\s\S]*?border-color: transparent;/
    )
    expect(styles).toMatch(
      /\.v2-island-task-preview \{[\s\S]*?width: min\(178px, 100%\);[\s\S]*?min-height: 44px;/
    )
  })

  it("expands physical task activity without changing its approved geometry", () => {
    expect(styles).toMatch(
      /\.v2-island-task-detail \{[\s\S]*?width: 100%;[\s\S]*?animation: v2-island-notification-expand/
    )
  })

  it("keeps long expanded notification copy scrollable", () => {
    expect(styles).toMatch(
      /\.v2-island-notification-detail > p \{[\s\S]*?max-height: min\(38vh, 12rem\);[\s\S]*?overflow-y: auto;/
    )
  })
})
