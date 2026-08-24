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
  it("rounds the desktop context surface without changing its full-width geometry", () => {
    const desktopStart = styles.indexOf(
      "@media (min-width: 1024px) {\n  /* Desktop context"
    )
    expect(desktopStart).toBeGreaterThanOrEqual(0)

    const baseDeck = ruleBody(
      styles.slice(0, desktopStart),
      ".v2-composer-context-deck"
    )
    const desktopStyles = styles.slice(
      desktopStart,
      styles.indexOf(".v2-composer-context-menu", desktopStart)
    )
    const deck = ruleBody(desktopStyles, ".v2-composer-context-deck")

    expect(baseDeck).toContain("right: 0")
    expect(baseDeck).toContain("bottom: calc(100% - 6px)")
    expect(baseDeck).toContain("left: 0")
    expect(baseDeck).toContain("width: auto")
    expect(baseDeck).toContain("max-width: none")
    expect(baseDeck).toContain("padding: 2px 5px 7px")
    expect(deck).toContain("border-bottom: 1px solid var(--v2-line)")
    expect(deck).toContain("border-radius: var(--v2-radius-pill)")
    expect(desktopStyles).not.toContain("right: auto")
    expect(desktopStyles).not.toContain("bottom: calc(100% + 8px)")
    expect(desktopStyles).not.toContain("width: fit-content")
    expect(desktopStyles).not.toContain(".v2-composer-deck-panel")
    expect(desktopStyles).not.toContain(".v2-composer-model-chip")
  })

  it("preserves the inline mobile command-region treatment", () => {
    const mobile = ruleBody(
      styles,
      ".v2-product-shell .v2-mobile-command-region .v2-composer-context-deck"
    )

    expect(mobile).toContain("position: static")
    expect(mobile).toContain("border: 0")
    expect(mobile).toContain("border-radius: 0")
    expect(mobile).toContain("background: transparent")
  })
})
