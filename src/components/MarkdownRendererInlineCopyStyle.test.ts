import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(
  resolve("src/components/MarkdownRenderer.css"),
  "utf8"
).replace(/\/\*[\s\S]*?\*\//g, "")

const GATE = "@media (hover: hover) and (pointer: fine) {"

// Returns [blocks inside the gate, stylesheet with those blocks removed].
const splitGate = (css: string): [string[], string] => {
  const blocks: string[] = []
  let rest = css
  let start: number
  while ((start = rest.indexOf(GATE)) !== -1) {
    let cursor = start + GATE.length
    let depth = 1
    while (depth && cursor < rest.length) {
      if (rest[cursor] === "{") depth++
      if (rest[cursor] === "}") depth--
      cursor++
    }
    expect(depth).toBe(0)
    blocks.push(rest.slice(start, cursor))
    rest = rest.slice(0, start) + rest.slice(cursor)
  }
  return [blocks, rest]
}

describe("inline code copy button", () => {
  const [gated, ungated] = splitGate(styles)
  const gate = gated.find((block) => block.includes(".inline-copy-button"))

  it("hides only on hover-capable fine pointers, so touch keeps it visible", () => {
    expect(gate, "inline copy hover gate missing").toBeDefined()
    expect(gate).toMatch(
      /\.inline-code-container > \.inline-copy-button \{[^}]*opacity: 0;/
    )
    // Outside the gate nothing may hide the button.
    const ungatedRules = ungated.match(
      /[^{}]*\.inline-copy-button[^{}]*\{[^}]*\}/g
    )
    expect(ungatedRules?.length).toBeGreaterThan(0)
    for (const rule of ungatedRules ?? []) {
      expect(rule).not.toMatch(/opacity: 0;|visibility: hidden|display: none/)
    }
  })

  it("reveals on span hover and keyboard focus without reflow", () => {
    for (const selector of [
      ".inline-code-container:hover > .inline-copy-button",
      ".inline-code-container:focus-within > .inline-copy-button",
    ]) {
      expect(gate).toContain(selector)
    }
    // display/visibility would either reflow the line or drop the button
    // from the tab order, which would stop :focus-within ever revealing it.
    expect(gate).not.toMatch(/display:|visibility:/)
  })
})
