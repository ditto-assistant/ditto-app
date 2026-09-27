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
  it("joins desktop context and Jump to latest to the same composer card", () => {
    const desktopStart = styles.indexOf(
      "@media (min-width: 1024px) {\n  /* Desktop reveals"
    )
    expect(desktopStart).toBeGreaterThanOrEqual(0)

    const baseDeck = ruleBody(
      styles.slice(0, desktopStart),
      ".v2-composer-context-deck"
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
    const scrollDeck = ruleBody(
      desktopStyles,
      '.v2-product-shell .v2-composer-context-deck[data-layout="scroll"]'
    )
    expect(scrollDeck).toContain("bottom: calc(100% - 1px)")
    expect(scrollDeck).toContain("height: 45px")
    expect(scrollDeck).toContain("min-height: 45px")
    expect(scrollDeck).toContain("padding: 0 7px")
    expect(desktopStyles).not.toContain("width: fit-content")
    expect(desktopStyles).not.toContain(".v2-composer-model-chip")
    expect(desktopStyles).toMatch(
      /\.composer-form-body:is\([\s\S]*?data-v2-composer-layout="context"[\s\S]*?data-v2-composer-layout="model"[\s\S]*?data-v2-composer-layout="scroll"[\s\S]*?border-top-color: transparent;[\s\S]*?border-radius: 0 0 28px 28px;/
    )
    const finalDesktop = styles.slice(
      styles.indexOf(
        "/* The context shelf and message row are one physical card."
      )
    )
    expect(finalDesktop).toMatch(
      /\.composer-form-body:focus-within:is\([^)]*data-v2-composer-layout="scroll"[^)]*\)\s*\{\s*border-top-color: transparent;/
    )
    expect(desktopStyles).toMatch(
      /\.v2-composer-context-deck\[data-layout="model"\] \{[\s\S]*?height: min\(calc\(104px \+ var\(--v2-model-drawer-rows, 2\) \* 48px\), 52vh\);[\s\S]*?grid-template-rows: minmax\(0, 1fr\) var\(--v2-target-min\);/
    )
    expect(desktopStyles).toMatch(
      /\.v2-composer-context-deck\[data-layout="model"\][\s\S]*?\.v2-composer-model-drawer-panel \{[\s\S]*?grid-area: 1 \/ 1;[\s\S]*?grid-template-columns: minmax\(0, 1\.25fr\) minmax\(0, 1fr\);/
    )
    expect(desktopStyles).toMatch(
      /\.v2-composer-context-deck\[data-layout="model"\][\s\S]*?\.v2-composer-context-panel \{[\s\S]*?grid-area: 2 \/ 1;/
    )
  })

  it("keeps Jump to latest compact within the inline mobile drawer", () => {
    const mobile = ruleBody(
      styles,
      ".v2-product-shell .v2-mobile-command-region .v2-composer-context-deck"
    )

    expect(mobile).toContain("position: static")
    expect(mobile).toContain("border: 0")
    expect(mobile).toContain("border-radius: 0")
    expect(mobile).toContain("background: transparent")
    expect(mobile).toContain("grid-column: 1 / -1")
    expect(mobile).toContain("grid-row: 1")
    expect(styles).toMatch(
      /\.composer-form-body:is\([^)]*data-v2-composer-layout="context"[^)]*data-v2-composer-layout="scroll"[^)]*\)\s*\{\s*min-height: 108px !important;\s*grid-template-rows: 52px auto;/
    )
    const scrollForm = ruleBody(
      styles,
      '.composer-form-body[data-v2-composer-layout="scroll"]'
    )
    expect(scrollForm).toContain("min-height: 92px !important")
    expect(scrollForm).toContain("grid-template-rows: 44px auto")
    expect(scrollForm).toContain("row-gap: 0")
  })

  it("uses a full-width touch target and keeps inactive drawer contents hidden", () => {
    const contextChip = ruleBody(styles, ".v2-composer-context-chip")
    const scrollChip = ruleBody(
      styles,
      ".v2-product-shell .v2-composer-scroll-chip"
    )

    expect(contextChip).toContain("min-height: var(--v2-target-min)")
    expect(contextChip).toContain("background: transparent")
    expect(scrollChip).toContain("width: 100%")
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
