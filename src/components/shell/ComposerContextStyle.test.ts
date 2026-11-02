import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/shell/app.css"), "utf8")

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
      ".composer-context-deck"
    )
    const desktopStyles = styles.slice(
      desktopStart,
      styles.indexOf("\n.composer-context-menu,", desktopStart)
    )
    const deck = ruleBody(desktopStyles, ".composer-context-deck")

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
    expect(deck).toContain("background: var(--app-surface)")
    const scrollDeck = ruleBody(
      desktopStyles,
      '.product-shell .composer-context-deck[data-layout="scroll"]'
    )
    expect(scrollDeck).toContain("bottom: calc(100% - 1px)")
    expect(scrollDeck).toContain("height: 45px")
    expect(scrollDeck).toContain("min-height: 45px")
    expect(scrollDeck).toContain("padding: 0 7px")
    expect(desktopStyles).not.toContain("width: fit-content")
    expect(desktopStyles).not.toContain(".composer-model-chip")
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
      /\.composer-context-deck\[data-layout="model"\] \{[\s\S]*?height: min\(calc\(104px \+ var\(--app-model-drawer-rows, 2\) \* 48px\), 52vh\);[\s\S]*?grid-template-rows: minmax\(0, 1fr\) var\(--app-target-min\);/
    )
    expect(desktopStyles).toMatch(
      /\.composer-context-deck\[data-layout="model"\][\s\S]*?\.composer-model-drawer-panel \{[\s\S]*?grid-area: 1 \/ 1;[\s\S]*?grid-template-columns: minmax\(0, 1\.25fr\) minmax\(0, 1fr\);/
    )
    expect(desktopStyles).toMatch(
      /\.composer-context-deck\[data-layout="model"\][\s\S]*?\.composer-context-panel \{[\s\S]*?grid-area: 2 \/ 1;/
    )
  })

  it("keeps Jump to latest compact within the inline mobile drawer", () => {
    const mobile = ruleBody(
      styles,
      ".product-shell .mobile-command-region .composer-context-deck"
    )

    expect(mobile).toContain("position: static")
    expect(mobile).toContain("border: 0")
    expect(mobile).toContain("border-radius: 0")
    expect(mobile).toContain("background: transparent")
    expect(mobile).toContain("grid-column: 1 / -1")
    expect(mobile).toContain("grid-row: 1")
    expect(styles).toMatch(
      // The in-flow context row belongs to the flow (a code task's workspace
      // chip), not to the focus-driven layout (DITTO-2108).
      /\.composer-form-body:is\([^)]*data-v2-composer-flow="context"[^)]*data-v2-composer-layout="scroll"[^)]*\)\s*\{\s*min-height: 108px !important;\s*grid-template-rows: 52px auto;/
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
    const contextChip = ruleBody(styles, ".composer-context-chip")
    const scrollChip = ruleBody(styles, ".product-shell .composer-scroll-chip")

    expect(contextChip).toContain("min-height: var(--app-target-min)")
    expect(contextChip).toContain("background: transparent")
    expect(scrollChip).toContain("width: 100%")
    expect(scrollChip).toContain("max-width: none")
    expect(scrollChip).toContain("gap: 6px")
    expect(scrollChip).toContain("padding-inline: 8px")
    expect(styles).toMatch(
      // Idle joins the list: with no control on offer the scroll panel used to
      // stay in flow as a dimmed, unclickable pill.
      /\.composer-context-deck\[data-layout="scroll"\][\s\S]*?\.composer-context-panel,[\s\S]*?\.composer-context-deck\[data-layout="context"\] \.composer-scroll-panel,[\s\S]*?\.composer-context-deck\[data-layout="model"\] \.composer-scroll-panel,[\s\S]*?\.composer-context-deck\[data-layout="idle"\] \.composer-scroll-panel \{[\s\S]*?display: none;/
    )
    expect(styles).toMatch(
      /\.composer-context-deck:is\([\s\S]*?\[data-layout="context"\],[\s\S]*?\[data-layout="scroll"\][\s\S]*?\) \{[\s\S]*?visibility: visible;/
    )
  })
})
