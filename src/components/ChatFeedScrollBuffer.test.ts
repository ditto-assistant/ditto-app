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
    expect(reserveRule).toContain("28cqh")
    expect(reserveRule).toContain("220px")
    expect(reserveRule).toContain("--chat-feed-list-bottom-padding")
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
})
