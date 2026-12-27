import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"

const shell = readFileSync(
  resolve("src/components/shell/StudioShell.css"),
  "utf8"
)
const feed = readFileSync(resolve("src/components/ChatFeed.css"), "utf8")

describe("clear desktop header over the main chat", () => {
  it("runs the chat behind a transparent bar, and only the chat", () => {
    expect(shell).toMatch(
      /\.shell-stage:not\(\[data-floating\]\):has\(\s*>[^{]*> \.chat-transcript-layer\.is-active\s*> \.messages-container:first-child\s*\)\s*\{[^}]*--app-header-idle-surface: transparent;/
    )
    expect(shell).toContain(
      "background: var(--app-header-idle-surface, var(--app-canvas));"
    )
  })

  it("keeps the oldest message, a sent prompt and the day control below it", () => {
    expect(feed).toContain(
      "scroll-padding-top: var(--chat-header-underlap, 0px);"
    )
    expect(feed).toContain(
      "padding-top: calc(48px + var(--chat-header-underlap, 0px));"
    )
    expect(feed).toContain("margin-top: var(--chat-header-underlap, 0px);")
    expect(feed).toMatch(
      /\[data-latest-turn\]\s*\{[^}]*var\(--chat-header-underlap, 0px\) -\s*12px/
    )
  })
})

describe("docked chat details on desktop", () => {
  it("fills the window's height, with the bar's actions in its title row", () => {
    const panel = shell.match(
      /\[data-presentation="side"\]\[data-docked="true"\]:not\(\s*\[data-fullscreen="true"\]\s*\)\s*\{([^}]*)\}/
    )?.[1]
    expect(panel).toContain("inset: 0 0 auto auto;")
    expect(panel).toContain("height: 100dvh;")
    expect(shell).toMatch(
      /\.shell-stage\[data-docked\][^{]*> \.header-actions\s*\{\s*margin-right: var\(--details-actions-offset\);/
    )
  })
})

describe("docked notifications on desktop", () => {
  it("shares one width rule with chat details and fills the same height", () => {
    expect(shell).toMatch(
      /\.shell-stage,\s*\.header-notifications-drawer\[data-docked="true"\]\s*\{\s*--inspector-width:/
    )
    expect(shell).toMatch(
      /\.shell-stage\[data-resized\],\s*\.header-notifications-drawer\[data-docked="true"\]\[data-resized\]\s*\{\s*--inspector-width:/
    )
    const panel = shell.match(
      /#v2-top-drawer-root \.header-notifications-drawer\[data-docked="true"\]\s*\{([^}]*)\}/
    )?.[1]
    expect(panel).toContain("top: 0 !important;")
    expect(panel).toContain("width: var(--inspector-width) !important;")
    expect(panel).toContain("height: 100dvh;")
  })
})

describe("desktop sidebar edge", () => {
  it("runs straight to the bottom, with no rounded corner", () => {
    expect(shell).not.toContain("--app-shell-corner-radius")
    expect(shell).toMatch(
      /\.studio-shell \.desktop-sidebar \{[^}]*border-radius: 0;/
    )
  })
})
