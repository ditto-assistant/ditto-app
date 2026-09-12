import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")

const ruleBody = (source: string, selector: string): string => {
  const start = source.indexOf(`${selector} {`)
  expect(start, `${selector} must exist`).toBeGreaterThanOrEqual(0)
  const end = source.indexOf("\n}", start)
  expect(end, `${selector} must have a closing brace`).toBeGreaterThan(start)
  return source.slice(start, end)
}

describe("V2 composer context style contract", () => {
  it("joins the desktop context surface to the composer pill", () => {
    const desktopStart = styles.indexOf(
      "@media (min-width: 1024px) {\n  /* Desktop reveals"
    )
    expect(desktopStart).toBeGreaterThanOrEqual(0)

    const baseDeck = ruleBody(
      styles.slice(0, desktopStart),
      ".v2-composer-context-deck"
    )
    const floatingDeck = ruleBody(
      styles.slice(0, desktopStart),
      '.v2-composer-context-deck[data-layout="scroll"]'
    )
    const desktopStyles = styles.slice(
      desktopStart,
      styles.indexOf("\n.v2-composer-context-menu,", desktopStart)
    )
    const deck = ruleBody(desktopStyles, ".v2-composer-context-deck")

    expect(baseDeck).toContain("right: 0")
    expect(baseDeck).toContain("bottom: calc(100% - 6px)")
    expect(baseDeck).toContain("left: 0")
    expect(baseDeck).toContain("width: auto")
    expect(baseDeck).toContain("max-width: none")
    expect(baseDeck).toContain("padding: 2px 5px 7px")
    expect(deck).toContain("bottom: calc(100% - 6px)")
    expect(deck).toContain("right: -1px")
    expect(deck).toContain("left: -1px")
    expect(deck).toContain("border-bottom: 0")
    expect(deck).toContain("border-radius: 28px 28px 0 0")
    expect(deck).toContain("padding: 5px 7px 11px")
    expect(deck).toContain("background: var(--v2-surface)")
    expect(floatingDeck).toContain("right: auto")
    expect(floatingDeck).toContain("bottom: calc(100% + 8px)")
    expect(floatingDeck).toContain("width: max-content")
    expect(floatingDeck).toContain("border: 0")
    expect(floatingDeck).toContain("background: transparent")
    expect(floatingDeck).toContain("translate3d(-50%, 0, 0)")
    expect(desktopStyles).not.toContain("width: fit-content")
    expect(desktopStyles).not.toContain(".v2-composer-model-chip")
    expect(desktopStyles).toMatch(
      /\.composer-form-body:is\([\s\S]*?data-v2-composer-layout="context"[\s\S]*?data-v2-composer-layout="model"[\s\S]*?border-top-color: transparent;[\s\S]*?border-radius: 0 0 28px 28px;/
    )
    expect(desktopStyles).toMatch(
      /\.composer-form-body\[data-v2-composer-layout="scroll"\][\s\S]*?> \.v2-composer-context-deck\[data-layout="scroll"\] \{[\s\S]*?bottom: calc\(100% \+ 8px\);[\s\S]*?height: 44px;/
    )
    expect(desktopStyles).toMatch(
      /\.v2-composer-context-deck\[data-layout="model"\] \{[\s\S]*?height: min\(236px, 52vh\);[\s\S]*?grid-template-rows: minmax\(0, 1fr\) var\(--v2-target-min\);/
    )
    expect(desktopStyles).toMatch(
      /\.v2-composer-context-deck\[data-layout="model"\][\s\S]*?\.v2-composer-model-drawer-panel \{[\s\S]*?grid-area: 1 \/ 1;[\s\S]*?grid-template-columns: minmax\(0, 0\.9fr\) minmax\(0, 1\.4fr\);/
    )
    expect(desktopStyles).toMatch(
      /\.v2-composer-context-deck\[data-layout="model"\][\s\S]*?\.v2-composer-context-panel \{[\s\S]*?grid-area: 2 \/ 1;/
    )
  })

  it("keeps context inline but floats the mobile jump control", () => {
    const mobile = ruleBody(
      styles,
      ".v2-product-shell .v2-mobile-command-region .v2-composer-context-deck"
    )

    expect(mobile).toContain("position: static")
    expect(mobile).toContain("border: 0")
    expect(mobile).toContain("border-radius: 0")
    expect(mobile).toContain("background: transparent")
    expect(styles).toMatch(
      /\.composer-form-body\[data-v2-composer-layout="scroll"\] \{[\s\S]*?min-height: 48px !important;[\s\S]*?grid-template-rows: 0 auto;/
    )
    expect(styles).toMatch(
      /\.v2-composer-context-deck\[data-layout="scroll"\] \{[\s\S]*?position: absolute;[\s\S]*?bottom: calc\(100% \+ 8px\);[\s\S]*?width: max-content;/
    )
  })

  it("keeps the floating history pill compact and touch accessible", () => {
    const historyPill = ruleBody(styles, ".v2-product-shell .chat-history-pill")
    const scrollChip = ruleBody(
      styles,
      ".v2-product-shell .v2-composer-scroll-chip"
    )

    expect(historyPill).toContain("min-height: var(--v2-target-min)")
    expect(historyPill).toContain("border-radius: var(--v2-radius-pill)")
    expect(historyPill).toContain(
      "background: color-mix(in srgb, var(--v2-raised) 50%, transparent)"
    )
    expect(historyPill).toContain("color: var(--v2-muted)")
    expect(historyPill).toContain("font-size: var(--v2-font-control)")
    expect(historyPill).toContain("font-weight: 500")
    expect(scrollChip).toContain("width: auto")
    expect(scrollChip).toContain("max-width: none")
    expect(scrollChip).toContain("gap: 6px")
    expect(scrollChip).toContain("padding-inline: 8px")
    expect(styles).toMatch(
      // Idle joins the list: with no control on offer the scroll panel used to
      // stay in flow as a dimmed, unclickable pill.
      /\.v2-composer-context-deck\[data-layout="scroll"\][\s\S]*?\.v2-composer-context-panel,[\s\S]*?\.v2-composer-context-deck\[data-layout="context"\] \.v2-composer-scroll-panel,[\s\S]*?\.v2-composer-context-deck\[data-layout="model"\] \.v2-composer-scroll-panel,[\s\S]*?\.v2-composer-context-deck\[data-layout="idle"\] \.v2-composer-scroll-panel \{[\s\S]*?display: none;/
    )
    expect(styles).toMatch(
      /\.v2-composer-context-deck:is\([\s\S]*?\[data-layout="context"\],[\s\S]*?\[data-layout="scroll"\][\s\S]*?\) \{[\s\S]*?visibility: visible;/
    )
  })
})
