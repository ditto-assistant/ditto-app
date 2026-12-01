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
  it("joins desktop context to the same composer card", () => {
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
    // Jump to latest is an overlay on the feed now (DITTO-2108): the deck
    // has no "scroll" layout left to style.
    expect(styles).not.toContain('data-layout="scroll"')
    expect(styles).not.toContain('data-v2-composer-layout="scroll"')
    expect(styles).not.toContain("composer-scroll-")
    expect(desktopStyles).not.toContain("width: fit-content")
    expect(desktopStyles).not.toContain(".composer-model-chip")
    expect(desktopStyles).toMatch(
      /\.composer-form-body\[data-v2-composer-layout="context"\]\s*\{[\s\S]*?border-top-color: transparent;[\s\S]*?border-radius: 0 0 28px 28px;/
    )
    const finalDesktop = styles.slice(
      styles.indexOf(
        "/* The context shelf and message row are one physical card."
      )
    )
    expect(finalDesktop).toMatch(
      /\.composer-form-body:focus-within\[data-v2-composer-layout="context"\]\s*\{\s*border-top-color: transparent;/
    )
    expect(desktopStyles).not.toContain('data-layout="model"')
    expect(styles).toContain(".composer-desktop-model-group")
    expect(styles).toContain(".composer-options-chip")
    expect(styles).toContain(".composer-mobile-controls-trigger")
  })

  it("keeps the context chips in the phone composer's action line", () => {
    const mobile = ruleBody(
      styles,
      ".product-shell .mobile-command-region .composer-context-deck"
    )

    // DITTO-2180: the deck is the action line's middle, between Add and Send,
    // and stays static so its overlays anchor to the card, not to the chips.
    expect(mobile).toContain("position: static")
    expect(mobile).toContain("order: 2")
    expect(mobile).toContain("border: 0")
    expect(mobile).toContain("background: transparent")
    expect(mobile).toContain("visibility: visible")
    expect(styles).not.toMatch(
      /data-v2-composer-flow="context"[^)]*\)\s*\{\s*min-height: 108px/
    )
  })

  it("uses a full-width touch target and keeps inactive drawer contents hidden", () => {
    const contextChip = ruleBody(styles, ".composer-context-chip")

    expect(contextChip).toContain("min-height: var(--app-target-min)")
    expect(contextChip).toContain("background: transparent")
    expect(ruleBody(styles, ".composer-deck-panel")).toContain(
      "visibility: hidden"
    )
  })
})
