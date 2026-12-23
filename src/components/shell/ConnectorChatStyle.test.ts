import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(
  resolve("src/components/shell/ConnectorChat.css"),
  "utf8"
)

describe("connected channel message layout", () => {
  it("right-aligns self-authored messages and keeps the group bubble treatment", () => {
    expect(styles).toMatch(
      /\.connector-chat\[data-conversation-layout="channel"\]\s+\.connector-message\.is-own\s*\{[^}]*justify-content:\s*flex-end;/
    )
    expect(styles).toMatch(
      /\.connector-chat\[data-conversation-layout="channel"\]\s+\.connector-transcript\[data-platform\]\s+\.connector-message:not\(\.is-unattributed\)\s+\.connector-bubble\s*\{[^}]*padding:\s*8px 12px;[^}]*border-radius:\s*18px;/
    )
    expect(styles).not.toMatch(
      /\.product-shell\s+\.connector-chat\[data-conversation-layout="channel"\][^{}]*\.connector-message:not\(\.is-unattributed\)\s+\.connector-bubble\s*\{[^}]*background:\s*transparent;/
    )
  })
})

it("caps attributed channel continuation columns while leaving service rows bare", () => {
  expect(styles).not.toMatch(
    /\.connector-message:is\(\.is-continuation, \.is-unattributed\)\s+\.connector-bubble-column\s*\{[^}]*max-width:\s*100%/
  )
  expect(styles).toMatch(
    /\.connector-message\.is-unattributed\s+\.connector-bubble-column\s*\{[^}]*max-width:\s*100%/
  )
  const corners =
    styles.match(
      /[^{}]+\.connector-bubble\s*\{[^}]*border-start-(?:start|end)-radius:\s*6px;[^}]*\}/g
    ) ?? []
  expect(styles).toMatch(
    /\.connector-message\.is-unattributed\s+\.connector-bubble\s*\{[^}]*border:\s*0;[^}]*background:\s*transparent;/
  )
  expect(corners).toHaveLength(2)
  for (const rule of corners) expect(rule).toContain(":not(.is-unattributed)")
})

it("pads channel gutters with logical sides so right-to-left mirrors them", () => {
  const rows =
    styles.match(
      /\.connector-chat\[data-conversation-layout="channel"\]\s+\.connector-message[^{}]*\{[^}]*\}/g
    ) ?? []
  // Includes the comma-bearing :is(...) gutter rule.
  expect(rows.length).toBeGreaterThan(10)
  for (const rule of rows) expect(rule).not.toMatch(/padding-(?:left|right):/)
  expect(styles).toMatch(
    /\.connector-message\.is-own\s*\{[^}]*padding-inline:\s*0;/
  )
  expect(styles).toMatch(
    /\.connector-message\.is-own\.is-continuation\s*\{[^}]*padding-inline:\s*0 36px;/
  )
  expect(styles).toMatch(
    /\.connector-message:is\(\.is-continuation, \.is-unattributed\):not\(\.is-own\)\s*\{[^}]*padding-inline:\s*36px 0;/
  )
})

it("caps every connector bubble at its column so long code lines scroll instead of overflowing", () => {
  const transcript = readFileSync(
    resolve("src/components/chat-message/ConnectorTranscript.css"),
    "utf8"
  )
  // The base rule applies to the 1:1 ("bubble") layout too, where an own
  // bubble is right-aligned and would otherwise grow to its longest code line.
  expect(transcript).toMatch(
    /(?:^|\n)\.connector-bubble\s*\{[^}]*min-width:\s*0;[^}]*max-width:\s*100%;/
  )
})

it("keeps a touch hold on a message bubble from starting native selection or the iOS callout", () => {
  // The row times press-and-hold itself (DITTO-4060); WebKit on iPhone never
  // fires contextmenu for touch, and a native selection cancels the touch.
  const coarse = styles.match(
    /@media \(hover: none\) and \(pointer: coarse\) \{\s*\.connector-message \.connector-bubble \{[^}]*\}/
  )?.[0]
  expect(coarse).toBeDefined()
  expect(coarse).toContain("-webkit-touch-callout: none;")
  expect(coarse).toContain("user-select: none;")
})
