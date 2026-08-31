import { describe, expect, it } from "vitest"
import { parseBrowserToolResult } from "./BrowserSessionCard"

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
