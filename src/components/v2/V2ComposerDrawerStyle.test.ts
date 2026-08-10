import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")

describe("V2 mobile composer drawer styles", () => {
  it("reserves a complete controls shelf before the composer row", () => {
    expect(styles).toMatch(
      /\.v2-mobile-command-region \.composer-form-body \{[\s\S]*?grid-template-rows: 0 auto;/
    )
    expect(styles).toMatch(
      /\.composer-form-body\[data-v2-composer-layout="context"\] \{[\s\S]*?min-height: 108px !important;[\s\S]*?grid-template-rows: 52px auto;/
    )
  })
})

describe("V2 composer auto-grow", () => {
  // useAutoResizeTextarea grows the composer by writing an inline `height`.
  // Any `height: … !important` on the textarea outranks that inline style and
  // freezes the field at a single line — the V2 regression this guards.
  const textareaRules = [
    ...styles.matchAll(
      /\.composer-message-box-row(?:\s|\n)+textarea\s*\{([\s\S]*?)\}/g
    ),
  ].map((match) => match[1])

  it("matches every composer textarea rule in the sheet", () => {
    expect(textareaRules.length).toBeGreaterThanOrEqual(3)
  })

  it("never pins the textarea height", () => {
    for (const rule of textareaRules) {
      expect(rule).not.toMatch(/(^|[;{]\s*)height:/)
    }
  })

  it("never keeps the composer text on a single line", () => {
    for (const rule of textareaRules) {
      expect(rule).not.toMatch(/white-space:\s*nowrap/)
    }
  })

  it("caps growth at main's 200px ceiling", () => {
    expect(styles).toMatch(
      /\.v2-product-shell \.composer-message-box-row textarea \{[\s\S]*?max-height: 200px !important;/
    )
  })

  it("lets the mobile composer row grow with the textarea", () => {
    expect(styles).toMatch(
      /\.v2-mobile-command-region \.composer-message-box-row \{[\s\S]*?min-height: 48px;/
    )
    expect(styles).not.toMatch(
      /\.v2-mobile-command-region \.composer-message-box-row \{[\s\S]*?[;{]\s*height: 48px;/
    )
  })
})
