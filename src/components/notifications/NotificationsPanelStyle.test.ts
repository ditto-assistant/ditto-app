import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/shell/app.css"), "utf8")

const ruleBody = (selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  return styles.match(new RegExp(`${escaped} \\{([\\s\\S]*?)\\}`))?.[1] ?? ""
}

describe("V2 notification dismiss layout", () => {
  it("reserves title space for dismissal without narrowing the whole row", () => {
    expect(ruleBody(".notification-item.is-dismissible")).toContain(
      "grid-template-columns: minmax(0, 1fr)"
    )
    expect(ruleBody(".notification-item")).toContain("position: relative")
    expect(
      ruleBody(".notification-item.is-dismissible .notification-copy strong")
    ).toContain("padding-inline-end: 44px")
    expect(ruleBody(".top-drawer-history .notification-copy strong")).toContain(
      "padding-inline-end: var(--app-feedback-text-inset)"
    )
  })

  it("keeps the visible dismiss action at the mobile touch minimum", () => {
    const dismissRule = ruleBody(".notification-dismiss")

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
      '#v2-top-drawer-root .top-drawer-dialog button[data-slot="button"]'
    )
    expect(buttons).toContain("min-width: 44px")
    expect(buttons).toContain("min-height: 44px")
    expect(buttons).toContain("background: var(--app-control-rest)")
    expect(buttons).toContain("color: var(--app-ink)")
    const actionRules = styles.slice(
      styles.indexOf("/* Action controls stay neutral")
    )
    expect(actionRules).toMatch(
      /button\[data-slot="button"\]:is\([\s\S]*?\[data-variant="default"\],[\s\S]*?\[data-variant="destructive"\],[\s\S]*?\.is-primary[\s\S]*?\.message-dialog-primary \{[^}]*background: var\(--app-ink\);[^}]*color: var\(--app-surface\);/
    )
  })

  it("gives nested error and waiting states a neutral surface", () => {
    const callout = ruleBody(
      "#v2-top-drawer-root .top-drawer-dialog .feedback-callout"
    )
    expect(callout).toContain("border: 1px solid var(--app-line)")
    expect(callout).toContain("background: var(--app-control-rest)")
    expect(callout).toContain("color: var(--app-ink)")
    const affected = [
      ["agent-tasks/NewAgentModal.tsx", 4],
      ["agents/TransferAgentDialog.tsx", 1],
      ["apps/GoogleWorkspaceBundle.tsx", 1],
      ["AIDataConsentDetails.tsx", 1],
    ] as const
    for (const [path, count] of affected) {
      const source = componentSource(path)
      expect(source.match(/class="feedback-callout[^"]*"/g), path).toHaveLength(
        count
      )
      expect(source, path).not.toMatch(
        /class="[^"]*feedback-callout[^"]*bg-(?:red|blue|amber|destructive)/
      )
    }
    expect(componentSource("agent-tasks/NewAgentModal.tsx")).toContain(
      'role="alert" class="feedback-callout"'
    )
    expect(componentSource("AIDataConsentDetails.tsx")).toMatch(
      /role="alert"\s+class="feedback-callout/
    )
  })

  it("routes custom action rows through the centered footer contract", () => {
    expect(
      ruleBody(
        '#v2-top-drawer-root .top-drawer-dialog [data-slot="dialog-footer"]'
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
      'class="notification-action is-primary disabled:opacity-50"'
    )
  })

  it("keeps feedback choices neutral and programmatically selected", () => {
    const report = componentSource("chat-message/FeedbackFlagDialog.tsx")
    expect(report).not.toContain("bg-amber-")
    expect(report).toMatch(
      /aria-pressed=\{\s*selectedReason\(\) === option\.value \? "true" : "false"\s*\}/
    )
  })

  it("does not reintroduce light-only modal paint or a second close control", () => {
    expect(ruleBody("html:not(.dark) .portal-scope .message-dialog")).toBe("")
    expect(
      ruleBody(
        "html:not(.dark) .portal-scope .message-dialog .message-dialog-primary"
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
      /:is\(\.top-drawer-peek, \.top-drawer-history, \.top-drawer-dialog\) \{[^}]*max-height: min\(76dvh, var\(--drawer-available-height\)\) !important;[^}]*min-height: 0;/
    )
  })

  it("lets a page-blocking form cover the composer in a short window", () => {
    expect(styles).toMatch(
      /#v2-top-drawer-root\[data-short="true"\]\s+\.top-drawer-dialog\[data-modal-root\]\[aria-modal="true"\] \{\s*max-height: var\(--drawer-form-height\) !important;/
    )
  })

  it("uses the shared neutral action for model details without recoloring provider badges", () => {
    const model = componentSource("model-preferences/ModelDetailSheet.tsx")
    expect(model).toContain("notification-action p-3 rounded-lg")
    expect(model).not.toContain("bg-primary/10 hover:bg-primary/20")
    expect(model).toContain('"border-color": vendorColor()')
  })
})
