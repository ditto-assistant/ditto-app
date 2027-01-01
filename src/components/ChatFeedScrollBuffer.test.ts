import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const feedStyles = readFileSync(resolve("src/components/ChatFeed.css"), "utf8")
const studioChatStyles = readFileSync(
  resolve("src/components/shell/StudioChat.css"),
  "utf8"
)

describe("ChatFeed latest-turn scroll buffer", () => {
  it("caps the latest-turn buffer instead of reserving the full viewport", () => {
    const reserveRule = feedStyles.match(
      /\.messages-list\[data-reserve-latest="true"\]\s+\.message-pair\[data-latest-turn\]\s*\{([\s\S]*?)\}/
    )?.[1]

    expect(reserveRule).toBeDefined()
    expect(reserveRule).toContain("min(")
    expect(reserveRule).toContain("0.28 * var(--chat-viewport-height, 100dvh)")
    expect(reserveRule).toContain("220px")
    expect(reserveRule).toContain("--chat-feed-list-bottom-padding")
  })

  it("never makes the scroller a size container, which breaks Chromium's scroll anchoring (DITTO-5196)", () => {
    const scrollerRule = feedStyles.match(
      /\.chat-scroll-view,\s*\.messages-scroll-view \{([\s\S]*?)\n\}/
    )?.[1]

    expect(scrollerRule).toContain("overflow-anchor: auto;")
    expect(scrollerRule).not.toContain("container-type")
    expect(feedStyles).not.toMatch(/\dcqh\b/)
  })

  it("publishes studio-shell messages-list bottom padding so the buffer never overshoots", () => {
    const studioListRule = studioChatStyles.match(
      /html\s+\.product-shell\.studio-shell\s+\.messages-list\s*\{([\s\S]*?)\}/
    )?.[1]

    expect(studioListRule).toBeDefined()
    expect(studioListRule).toContain("--chat-feed-list-bottom-padding:")
    expect(studioListRule).toContain(
      "padding-bottom: var(--chat-feed-list-bottom-padding);"
    )
    expect(studioListRule).toContain("var(--chat-feed-bottom-reserve, 0px)")
  })

  it("shrinks the space below the last message when the window is very short (DITTO-3171)", () => {
    const shortRule = feedStyles.match(
      /@media \(max-height: 360px\) \{\s*\.product-shell\.studio-shell \.messages-container \.messages-list \{([\s\S]*?)\n {4}\}/
    )?.[1]

    // A growing draft still rises over the feed, so its height stays reserved.
    expect(shortRule).toContain("--chat-feed-list-bottom-padding: calc(")
    expect(shortRule).toContain("16px + var(--composer-growth, 0px)")
  })
})

describe("Usage panel in a short window", () => {
  it("scrolls inside the feed instead of being clipped by it (DITTO-3859)", () => {
    const panelRule = feedStyles.match(
      /> \.mobile-command-region:has\(\[data-testid="composer-usage-limit-card"\]\) \{([\s\S]*?)\}/
    )?.[1]

    expect(panelRule).toContain("max-height: 100%;")
    expect(panelRule).toContain("overflow-y: auto;")
  })
})
