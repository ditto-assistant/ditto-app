import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/v2/v2.css"), "utf8")
const tokens = readFileSync(resolve("src/components/v2/v2-tokens.css"), "utf8")

const wideTokenBlock = (): string => {
  const start = tokens.indexOf("@media (min-width: 1024px)")
  expect(start).toBeGreaterThan(-1)
  return tokens.slice(start, tokens.indexOf("\n}\n", start))
}

describe("V2 wide-window reading rails", () => {
  it("keeps the phone/laptop caps as the floor so narrow layouts are unchanged", () => {
    expect(tokens).toContain("--v2-content-rail-max: 820px;")
    expect(tokens).toContain("--v2-message-rail-max: 780px;")
    expect(tokens).toContain("--v2-command-rail-max: 720px;")
    expect(tokens).toContain("--v2-surface-rail-max: 1080px;")
  })

  it("grows the content rail with the window past the laptop cap", () => {
    expect(wideTokenBlock()).toContain(
      "--v2-content-rail-max: clamp(820px, calc(100vw - 420px), 1280px);"
    )
  })

  it("derives the other rails so the pill silhouettes stay a matched set", () => {
    const wide = wideTokenBlock()
    expect(wide).toMatch(
      /--v2-message-rail-max: calc\(\s*var\(--v2-content-rail-max\) - 2 \* var\(--v2-message-inset\)\s*\);/
    )
    expect(wide).toContain(
      "--v2-command-rail-max: calc(var(--v2-content-rail-max) - 100px);"
    )
    expect(wide).toContain(
      "--v2-surface-rail-max: max(1080px, var(--v2-content-rail-max));"
    )
  })

  it("sizes the transcript and its rows from the rail tokens", () => {
    expect(styles).toMatch(
      /\.v2-product-shell \.messages-list \{[\s\S]*?width: min\(100%, var\(--v2-content-rail-max\)\);/
    )
    expect(styles).toMatch(
      /\.v2-product-shell \.chat-message-row \{[\s\S]*?width: min\(100%, var\(--v2-message-rail-max\)\);/
    )
  })

  it("sizes the header and composer pills from the command rail", () => {
    const commandRailWidths = [
      ...styles.matchAll(
        /width: min\(calc\(100% - 24px\), var\(--v2-command-rail-max\)\)/g
      ),
    ]
    // The header shelf and the desktop composer card — the chat's top and
    // bottom controls must stay the same width as each other.
    expect(commandRailWidths).toHaveLength(2)
    expect(styles).not.toMatch(/width: min\(calc\(100% - 24px\), 720px\)/)
  })

  it("sizes the full-width surfaces from the surface rail", () => {
    expect(styles).not.toContain("width: min(100%, 1080px)")
    // Four primary surfaces plus the focused file-organization review share
    // the same readable maximum width.
    expect([
      ...styles.matchAll(/width: min\(100%, var\(--v2-surface-rail-max\)\)/g),
    ]).toHaveLength(5)
  })

  // An assistant turn fills the message rail. The rail is the reading measure;
  // a second shrink-wrap inside it leaves the width we just bought unused. This
  // regressed twice from later blocks quietly restoring `width: auto` on top of
  // the base rule, so assert on every rule that sizes the assistant bubble
  // rather than on the base rule alone.
  const assistantBubbleRules = [
    ...styles.matchAll(
      /\.chat-message-row\.is-assistant\s*\n?\s*\.chat-message-bubble \{([^}]*)\}/g
    ),
  ].map((match) => match[1])

  it("has every assistant bubble rule fill the rail", () => {
    expect(assistantBubbleRules.length).toBeGreaterThanOrEqual(3)
    for (const body of assistantBubbleRules) {
      expect(body).toContain("width: 100%")
      expect(body).not.toContain("width: auto")
    }
  })

  it("never caps the assistant bubble below the rail", () => {
    for (const body of assistantBubbleRules) {
      expect(body).toMatch(/max-width: 100% !important/)
    }
  })
})
