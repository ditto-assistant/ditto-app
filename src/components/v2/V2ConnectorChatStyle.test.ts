import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const styles = readFileSync(
  resolve("src/components/v2/V2ConnectorChat.css"),
  "utf8"
)

describe("connected channel message layout", () => {
  it("right-aligns self-authored messages and keeps the group bubble treatment", () => {
    expect(styles).toMatch(
      /\.v2-connector-chat\[data-conversation-layout="channel"\]\s+\.connector-message\.is-own\s*\{[^}]*justify-content:\s*flex-end;/
    )
    expect(styles).toMatch(
      /\.v2-connector-chat\[data-conversation-layout="channel"\]\s+\.connector-transcript\[data-platform\]\s+\.connector-message:not\(\.is-unattributed\)\s+\.connector-bubble\s*\{[^}]*padding:\s*8px 12px;[^}]*border-radius:\s*18px;/
    )
    expect(styles).not.toMatch(
      /\.v2-product-shell\s+\.v2-connector-chat\[data-conversation-layout="channel"\][^{}]*\.connector-message:not\(\.is-unattributed\)\s+\.connector-bubble\s*\{[^}]*background:\s*transparent;/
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
      /\.v2-connector-chat\[data-conversation-layout="channel"\]\s+\.connector-message[^{}]*\{[^}]*\}/g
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
