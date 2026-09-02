import { describe, expect, it } from "vitest"
import { isBrowserToolName, parseBrowserToolResult } from "./BrowserSessionCard"

describe("parseBrowserToolResult", () => {
  it("parses browser metadata carried by an image tool result", () => {
    expect(
      parseBrowserToolResult(
        JSON.stringify({
          id: "session-1",
          viewUrl: "/api/v5/browser/sessions/session-1/view/",
          page: { title: "Ditto", url: "https://app.heyditto.ai" },
        })
      )
    ).toEqual({
      id: "session-1",
      viewUrl: "/api/v5/browser/sessions/session-1/view/",
      page: { title: "Ditto", url: "https://app.heyditto.ai" },
    })
  })
})

describe("isBrowserToolName", () => {
  it.each([
    "browser_navigate",
    "browser_observe",
    "browser_snapshot",
    "browser_scroll",
    "browser_interact",
    "browser_wait",
    "browser_tabs",
    "browser_debug",
    "browser_self_test",
  ])("recognizes %s", (name) => {
    expect(isBrowserToolName(name)).toBe(true)
  })

  it("does not claim non-browser image tools", () => {
    expect(isBrowserToolName("create_image")).toBe(false)
    expect(isBrowserToolName(undefined)).toBe(false)
  })
})
