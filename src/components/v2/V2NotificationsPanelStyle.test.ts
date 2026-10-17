import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")

const ruleBody = (selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  return styles.match(new RegExp(`${escaped} \\{([\\s\\S]*?)\\}`))?.[1] ?? ""
}

describe("V2 notification dismiss layout", () => {
  it("reserves title space for dismissal without narrowing the whole row", () => {
    expect(ruleBody(".v2-notification-item.is-dismissible")).toContain(
      "grid-template-columns: minmax(0, 1fr)"
    )
    expect(ruleBody(".v2-notification-item")).toContain("position: relative")
    expect(
      ruleBody(
        ".v2-notification-item.is-dismissible .v2-notification-copy strong"
      )
    ).toContain("padding-inline-end: 44px")
    expect(
      ruleBody(".v2-top-drawer-history .v2-notification-copy strong")
    ).toContain("padding-inline-end: var(--v2-feedback-text-inset)")
  })

  it("keeps the visible dismiss action at the mobile touch minimum", () => {
    const dismissRule = ruleBody(".v2-notification-dismiss")

    expect(dismissRule).toContain("width: 44px")
    expect(dismissRule).toContain("height: 44px")
    expect(dismissRule).not.toContain("opacity: 0")
    expect(dismissRule).toContain("position: absolute")
    expect(dismissRule).toContain("inset-block-start: 10px")
    expect(dismissRule).toContain("inset-inline-end: 0")
  })
})

const componentSource = (path: string): string =>
  readFileSync(resolve(`src/components/${path}`), "utf8")

describe("neutral popup content in the shared drawer", () => {
  it("styles action controls in headers and custom rows as well as footers", () => {
    const buttons = ruleBody(
      '#v2-top-drawer-root .v2-top-drawer-dialog button[data-slot="button"]'
    )
    expect(buttons).toContain("min-width: 44px")
    expect(buttons).toContain("min-height: 44px")
    expect(buttons).toContain("background: var(--v2-control-rest)")
    expect(buttons).toContain("color: var(--v2-ink)")
    const actionRules = styles.slice(
      styles.indexOf("/* Action controls stay neutral")
    )
    expect(actionRules).toMatch(
      /button\[data-slot="button"\]:is\([\s\S]*?\[data-variant="default"\],[\s\S]*?\[data-variant="destructive"\],[\s\S]*?\.is-primary[\s\S]*?\.v2-message-dialog-primary \{[^}]*background: var\(--v2-ink\);[^}]*color: var\(--v2-surface\);/
    )
  })

  it("gives nested error and waiting states a neutral surface", () => {
    const callout = ruleBody(
      "#v2-top-drawer-root .v2-top-drawer-dialog .v2-feedback-callout"
    )
    expect(callout).toContain("border: 1px solid var(--v2-line)")
    expect(callout).toContain("background: var(--v2-control-rest)")
    expect(callout).toContain("color: var(--v2-ink)")
    const affected = [
      ["agent-tasks/NewAgentModal.tsx", 4],
      ["agents/TransferAgentDialog.tsx", 1],
      ["apps/GoogleWorkspaceBundle.tsx", 1],
      ["modals/Settings/CompaniesTabContent.tsx", 1],
      ["AIDataConsentDialog.tsx", 1],
    ] as const
    for (const [path, count] of affected) {
      const source = componentSource(path)
      expect(
        source.match(/class="v2-feedback-callout[^"]*"/g),
        path
      ).toHaveLength(count)
      expect(source, path).not.toMatch(
        /class="[^"]*v2-feedback-callout[^"]*bg-(?:red|blue|amber|destructive)/
      )
    }
    expect(componentSource("agent-tasks/NewAgentModal.tsx")).toContain(
      'role="alert" class="v2-feedback-callout"'
    )
    expect(componentSource("AIDataConsentDialog.tsx")).toMatch(
      /role="alert"\s+class="v2-feedback-callout/
    )
  })

  it("routes custom action rows through the centered footer contract", () => {
    expect(
      ruleBody(
        '#v2-top-drawer-root .v2-top-drawer-dialog [data-slot="dialog-footer"]'
      )
    ).toContain("justify-content: center")
    expect(
      componentSource("agent-tasks/NewAgentModal.tsx").match(
        /data-slot="dialog-footer"/g
      )
    ).toHaveLength(3)
    expect(componentSource("threads/NewThreadModal.tsx")).toContain(
      'data-slot="dialog-footer"'
    )
    expect(componentSource("GraphSwitcher.tsx")).toContain(
      'data-slot="dialog-footer"'
    )
    expect(componentSource("GraphSwitcher.tsx")).toContain(
      'class="v2-notification-action is-primary disabled:opacity-50"'
    )
  })

  it("keeps feedback choices neutral and programmatically selected", () => {
    const report = componentSource("chat-message/FeedbackFlagDialog.tsx")
    expect(report).not.toContain("bg-amber-")
    expect(report).toContain("aria-pressed={selectedReason() === option.value}")
  })

  it("does not reintroduce light-only modal paint or a second close control", () => {
    expect(
      ruleBody("html:not(.dark) .v2-portal-scope .v2-message-dialog")
    ).toBe("")
    expect(
      ruleBody(
        "html:not(.dark) .v2-portal-scope .v2-message-dialog .v2-message-dialog-primary"
      )
    ).toBe("")
    const personality = componentSource("PersonalityInfoDialog.tsx")
    expect(personality).toContain("<DialogContent")
    expect(personality).not.toContain("hideCloseButton")
    expect(personality).not.toContain("LucideX")
    expect(personality).not.toContain('msg("Close dialog")')
  })

  it("allows short viewports to shrink below a legacy popup minimum", () => {
    expect(styles).toMatch(
      /:is\(\.v2-top-drawer-peek, \.v2-top-drawer-history, \.v2-top-drawer-dialog\) \{[^}]*max-height: min\(76dvh, var\(--drawer-available-height\)\) !important;[^}]*min-height: 0;/
    )
  })

  it("uses the shared neutral action for model details without recoloring provider badges", () => {
    const model = componentSource("model-preferences/ModelDetailSheet.tsx")
    expect(model).toContain("v2-notification-action p-3 rounded-lg")
    expect(model).not.toContain("bg-primary/10 hover:bg-primary/20")
    expect(model).toContain('"border-color": vendorColor()')
  })
})
