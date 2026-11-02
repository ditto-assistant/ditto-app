import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(resolve("src/components/shell/app.css"), "utf8")
const tokens = readFileSync(resolve("src/components/shell/tokens.css"), "utf8")

const wideTokenBlock = (): string => {
  const start = tokens.indexOf("@media (min-width: 1024px)")
  expect(start).toBeGreaterThan(-1)
  return tokens.slice(start, tokens.indexOf("\n}\n", start))
}

describe("V2 wide-window reading rails", () => {
  it("keeps the phone/laptop caps as the floor so narrow layouts are unchanged", () => {
    expect(tokens).toContain("--app-content-rail-max: 820px;")
    expect(tokens).toContain("--app-message-rail-max: 780px;")
    expect(tokens).toContain("--app-command-rail-max: 720px;")
    expect(tokens).toContain("--app-surface-rail-max: 1080px;")
  })

  it("grows the content rail with the window past the laptop cap", () => {
    expect(wideTokenBlock()).toContain(
      "--app-content-rail-max: clamp(820px, calc(100vw - 420px), 1280px);"
    )
  })

  it("derives the other rails so the pill silhouettes stay a matched set", () => {
    const wide = wideTokenBlock()
    expect(wide).toMatch(
      /--app-message-rail-max: calc\(\s*var\(--app-content-rail-max\) - 2 \* var\(--app-message-inset\)\s*\);/
    )
    expect(wide).toContain(
      "--app-command-rail-max: calc(var(--app-content-rail-max) - 100px);"
    )
    expect(wide).toContain(
      "--app-surface-rail-max: max(1080px, var(--app-content-rail-max));"
    )
  })

  it("keeps conversation reading width bounded while rows fill the available rail", () => {
    expect(styles).toMatch(
      /\.product-shell \.messages-list \{[\s\S]*?width: min\(100%, var\(--app-chat-rail\)\);/
    )
    expect(styles).toMatch(
      /\.product-shell \.chat-message-row \{[\s\S]*?width: min\(100%, var\(--app-message-rail-max\)\);/
    )
  })

  it("keeps the header on its command rail and composer aligned to the readable chat rail", () => {
    const commandRailWidths = [
      ...styles.matchAll(
        /width: min\(calc\(100% - 24px\), var\(--app-command-rail-max\)\)/g
      ),
    ]
    // Header navigation and message composition have different jobs. The
    // input tracks the transcript measure instead of expanding past its text.
    expect(commandRailWidths).toHaveLength(1)
    expect(styles).toContain("--app-chat-rail: 800px;")
    expect(styles).toMatch(
      /\.composer-form-body,[\s\S]*?width: min\(calc\(100% - 24px\), var\(--app-chat-rail\)\) !important;/
    )
    expect(styles).not.toMatch(/width: min\(calc\(100% - 24px\), 720px\)/)
  })

  it("sizes the full-width surfaces from the surface rail", () => {
    expect(styles).not.toContain("width: min(100%, 1080px)")
    // Four primary surfaces plus the focused file-organization review share
    // the same readable maximum width.
    expect([
      ...styles.matchAll(/width: min\(100%, var\(--app-surface-rail-max\)\)/g),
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
