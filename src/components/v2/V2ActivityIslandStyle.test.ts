import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles =
  readFileSync(resolve("src/components/v2/v2-semantic.css"), "utf8") +
  readFileSync(resolve("src/components/v2/v2.css"), "utf8")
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

  it("keeps empty anchors inert without disabling the notification bell", () => {
    expect(styles).toMatch(
      /\.v2-island-anchor\.is-resolving:not\(\.has-notification-control\),[\s\S]*?\.v2-island-anchor\.is-physical:not\(\.has-foreground-activity\):not\(\s*\.has-liquid-notification\s*\):not\(\.has-notification-control\) \{[\s\S]*?pointer-events: none;/
    )
    expect(styles).toMatch(
      /\.v2-island-anchor:is\([\s\S]*?\.has-notification-control,[\s\S]*?\.has-foreground-activity,[\s\S]*?\.has-liquid-notification[\s\S]*?\) \{[\s\S]*?pointer-events: auto;/
    )
    expect(activityIsland).toContain('"has-notification-control": visible()')
    expect(activityIsland).toMatch(
      /<Show when=\{visible\(\)\}>[\s\S]*?class="v2-card-indicator-toggle"/
    )
  })

  it("detaches the software alert from the bell and aligns it inward", () => {
    expect(styles).not.toContain(
      ".v2-island-anchor.has-liquid-notification.is-software"
    )
    expect(styles).toMatch(
      /\.v2-island-notification\[data-island-presentation="software"\] \{[^}]*top: calc\(100% \+ 8px\);[^}]*right: 0;[^}]*left: auto;[^}]*transform: none;/
    )
    expect(styles).toMatch(
      /\.v2-island-notification\[data-island-phase="growing"\][\s\S]*?\.v2-island-notification-preview \{[\s\S]*?animation: v2-island-ink-grow/
    )
    expect(styles).toMatch(
      /\.v2-island-notification \{[\s\S]*?--v2-island-notification-compact-width: 176px;[\s\S]*?--v2-island-compact-shoulder-inset: 0px;/
    )
    expect(styles).not.toContain("v2-island-ripple")
    expect(overlay).not.toContain("v2-island-ripple")
  })

  it("hides only software banners while the notification drawer owns the header", () => {
    expect(styles).toMatch(
      /\.v2-island-anchor\.has-notification-drawer\s+\.v2-island-notification\[data-island-presentation="software"\] \{\s*display: none;/
    )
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
    expect(overlay).toMatch(
      /const LIQUID_SHOULDER_BODY_PATH =\s*"M50 24C77\.6 24 100 13\.3 100 0V28H50Z"/
    )
    expect(overlay).toContain(
      'const LIQUID_SHOULDER_OUTLINE_PATH = "M50 24C77.6 24 100 13.3 100 0"'
    )
    expect(overlay.match(/d=\{LIQUID_SHOULDER_BODY_PATH\}/g)).toHaveLength(2)
    expect(overlay.match(/d=\{LIQUID_SHOULDER_OUTLINE_PATH\}/g)).toHaveLength(2)
    expect(overlay).toContain('transform="translate(100 0) scale(-1 1)"')
    expect(styles).toMatch(
      /\.v2-island-notification\[data-island-phase="expanded"\][\s\S]*?\.v2-island-liquid-shoulders \{[\s\S]*?clip-path: inset\(0\);/
    )
  })

  it("fills only the physical-island neck beneath the native capsule", () => {
    expect(styles).toMatch(
      /\.v2-product-shell,[\s\S]*?--v2-island-capsule-width: 126px;/
    )
    expect(styles).toMatch(
      /\.v2-island-physical-bridge \{[\s\S]*?width: 100%;[\s\S]*?grid-column: 2;[\s\S]*?background: var\(--v2-island\);/
    )
    expect(overlay).toContain(
      '<Show when={props.presentationMode === "physical"}>'
    )
    expect(styles).toMatch(
      /\.v2-island-task-activity \{[\s\S]*?pointer-events: auto;/
    )
    expect(activityIsland).not.toContain("<V2IslandLiquidShoulders")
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
    expect(styles).not.toMatch(
      /\.v2-island-task-activity:not\(\.is-expanded\) \{[\s\S]*?--v2-island-neck-width:/
    )
    expect(styles).toMatch(
      /\.v2-island-task-activity \{[^}]*--v2-island-compact-shoulder-inset: 0px;/
    )
    expect(styles).toMatch(
      /\.v2-island-task-compact-ink \{[\s\S]*?top: -24px;[\s\S]*?width: min\(var\(--v2-island-task-compact-width\), 100%\);[\s\S]*?height: 37px;[\s\S]*?fill: var\(--v2-island\);/
    )
    expect(activityIsland).toMatch(
      /const COMPACT_TASK_INK_PATH =\s*"M19 0C19 8 0 10 0 22C0 30\.3 6\.7 37 15 37H145C153\.3 37 160 30\.3 160 22C160 10 141 8 141 0Z"/
    )
    expect(activityIsland).toMatch(
      /<svg\s+class="v2-island-task-compact-ink"[\s\S]*?viewBox="0 0 160 37"/
    )
    expect(styles).toMatch(
      /\.v2-island-task-activity:not\(\.is-expanded\) \.v2-island-task-expanded-ink \{[\s\S]*?display: none;/
    )
    expect(styles).toMatch(
      /\.v2-island-task-activity:not\(\.is-expanded\) \.v2-island-task-preview \{[\s\S]*?min-height: 46px;[\s\S]*?gap: 9px;[\s\S]*?margin-top: -34px;[\s\S]*?padding: 23px 16px 1px;[\s\S]*?background: transparent;/
    )
    expect(styles).not.toMatch(
      /\.v2-island-task-activity:not\(\.is-expanded\) \.v2-island-task-preview::before/
    )
    expect(styles).toMatch(
      /\.v2-island-task-activity:not\(\.is-expanded\) \.v2-island-live-dot \{[\s\S]*?position: static;[\s\S]*?flex: 0 0 auto;/
    )
    expect(styles).toMatch(
      /\.v2-island-task-preview \{[\s\S]*?width: min\(var\(--v2-island-task-compact-width\), 100%\);[\s\S]*?min-height: 44px;/
    )
  })

  it("widens and deepens the Working silhouette for compact notifications", () => {
    expect(styles).toMatch(
      /\.v2-island-notification-compact-ink \{[\s\S]*?top: -24px;[\s\S]*?width: min\(var\(--v2-island-notification-compact-width\), 100%\);[\s\S]*?height: 43px;[\s\S]*?fill: var\(--v2-island\);/
    )
    expect(styles).toMatch(
      /\.v2-island-notification\[data-island-presentation="physical"\][\s\S]*?\.v2-island-notification-preview \{[\s\S]*?margin-top: -34px;[\s\S]*?padding: 25px 14px 3px;[\s\S]*?background: transparent;/
    )
    expect(overlay).toMatch(
      /const COMPACT_NOTIFICATION_INK_PATH =\s*"M27 0C27 9 0 12 0 26C0 35\.4 7\.6 43 17 43H159C168\.4 43 176 35\.4 176 26C176 12 149 9 149 0Z"/
    )
    expect(overlay).toMatch(
      /<svg\s+class="v2-island-notification-compact-ink"[\s\S]*?viewBox="0 0 176 43"/
    )
    expect(overlay).toContain("activityIslandNotificationPreviewLabel")
    expect(overlay).not.toContain("v2-island-notification-preview-copy")
  })

  it("expands physical activity above the clipped chat header", () => {
    expect(styles).toMatch(
      /\.v2-shell-header:has\([\s\S]*?\.v2-island-anchor:is\([\s\S]*?\.has-foreground-activity,[\s\S]*?\.has-liquid-notification[\s\S]*?\)[\s\S]*?\) \{[\s\S]*?overflow: visible;/
    )
    expect(styles).toMatch(
      /\.v2-island-task-expanded-ink \{[\s\S]*?top: -24px;[\s\S]*?width: 100%;[\s\S]*?height: 150px;[\s\S]*?fill: var\(--v2-island\);[\s\S]*?animation: v2-island-task-ink-expand/
    )
    expect(styles).toMatch(
      /@keyframes v2-island-task-ink-expand \{[\s\S]*?transform: translate3d\(-50%, -8px, 0\) scale\(0\.82, 0\.46\);[\s\S]*?transform: translate3d\(-50%, 0, 0\) scale\(1\);/
    )
    expect(activityIsland).toMatch(
      /const EXPANDED_TASK_INK_PATH =\s*"M85 0C85 15 73 22 56 26C43 28 29 28 20 28C9 28 0 37 0 48V126C0 139\.3 10\.7 150 24 150H268C281\.3 150 292 139\.3 292 126V48C292 37 283 28 272 28C263 28 249 28 236 26C219 22 207 15 207 0Z"/
    )
    expect(activityIsland).toMatch(
      /<svg\s+class="v2-island-task-expanded-ink"[\s\S]*?viewBox="0 0 292 150"/
    )
    expect(styles).toMatch(
      /\.v2-island-task-detail \{[\s\S]*?width: 100%;[\s\S]*?min-height: 126px;[\s\S]*?gap: 6px;[\s\S]*?border: 0;[\s\S]*?border-radius: 0;[\s\S]*?padding: 12px 14px 4px;[\s\S]*?background: transparent;[\s\S]*?box-shadow: none;[\s\S]*?animation: v2-island-notification-expand/
    )
    expect(styles).toMatch(
      /\.v2-island-task-title \{[\s\S]*?font-size: 14px;[\s\S]*?text-align: center;/
    )
    expect(styles).toMatch(
      /\.v2-island-action \{[\s\S]*?min-height: 44px;[\s\S]*?justify-content: center;[\s\S]*?gap: 8px;[\s\S]*?border: 0;[\s\S]*?background: transparent;/
    )
    expect(activityIsland).not.toContain("Background work")
    expect(activityIsland).not.toContain("Collapse task activity")
  })

  it("keeps long expanded notification copy scrollable", () => {
    expect(styles).toMatch(
      /\.v2-island-notification-detail > p \{[\s\S]*?max-height: min\(38vh, 12rem\);[\s\S]*?overflow-y: auto;/
    )
  })
})
