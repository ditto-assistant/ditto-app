import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles =
  readFileSync(resolve("src/components/v2/v2-semantic.css"), "utf8") +
  readFileSync(resolve("src/components/v2/v2.css"), "utf8")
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
      /\.v2-island-anchor\.is-resolving:not\(\.has-notification-control\),[\s\S]*?\.v2-island-anchor\.is-physical:not\(\.has-foreground-activity\):not\(\s*\.has-notification-control\s*\) \{[\s\S]*?pointer-events: none;/
    )
    expect(styles).toMatch(
      /\.v2-island-anchor:is\([\s\S]*?\.has-notification-control,[\s\S]*?\.has-foreground-activity[\s\S]*?\) \{[\s\S]*?pointer-events: auto;/
    )
    expect(activityIsland).toContain('"has-notification-control": visible()')
    expect(activityIsland).toMatch(
      /<Show when=\{visible\(\)\}>[\s\S]*?class="v2-card-indicator-toggle"/
    )
  })

  it("centers physical island surfaces on the viewport", () => {
    expect(styles).toMatch(
      /\.v2-island-task-activity \{[\s\S]*?position: fixed;[\s\S]*?top: env\(safe-area-inset-top, 0px\);[\s\S]*?left: 50vw;/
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

  it("expands physical activity above the clipped chat header", () => {
    expect(styles).toMatch(
      /\.v2-shell-header:has\(\.v2-island-anchor\.has-foreground-activity\) \{[\s\S]*?overflow: visible;/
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
      /\.v2-island-task-detail \{[\s\S]*?width: 100%;[\s\S]*?min-height: 126px;[\s\S]*?gap: 6px;[\s\S]*?border: 0;[\s\S]*?border-radius: 0;[\s\S]*?padding: 12px 14px 4px;[\s\S]*?background: transparent;[\s\S]*?box-shadow: none;[\s\S]*?animation: v2-island-task-expand/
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

  it("keeps retired liquid notifications and card receipts out of runtime styles", () => {
    expect(
      existsSync(resolve("src/components/v2/V2LiquidNotificationOverlay.tsx"))
    ).toBe(false)
    expect(activityIsland).not.toContain("hasLiquidNotification")
    expect(styles).not.toContain(".v2-island-notification")
    expect(styles).not.toContain(".v2-island-liquid-shoulder")
    expect(styles).not.toContain(".v2-island-physical-bridge")
    expect(styles).not.toContain(".has-liquid-notification")
    expect(styles).not.toContain(".v2-card-chat-receipt")
    expect(styles).not.toContain(".v2-card-receipt-list")
    expect(styles).toContain("@keyframes v2-island-task-compact-grow")
    expect(styles).toContain("@keyframes v2-island-task-expand")
  })
})
