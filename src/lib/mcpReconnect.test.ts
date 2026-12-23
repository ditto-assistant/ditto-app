/// <reference lib="dom" />
import { describe, expect, it } from "vitest"
import { mcpReconnectServerId } from "./mcpReconnect"

describe("mcpReconnectServerId", () => {
  // The backend writes /connections/mcp; MCP is a Settings page now
  // (DITTO-2472), so its own URL and the /customize alias count too.
  it.each(["/connections/mcp", "/settings/mcp", "/customize/mcp"])(
    "reads the server a reconnect notice links to at %s",
    (path) => {
      expect(mcpReconnectServerId(`${path}?reconnect=srv-1`)).toBe("srv-1")
      expect(mcpReconnectServerId(`${path}?reconnect=%20srv-2%20`)).toBe(
        "srv-2"
      )
    }
  )

  it("is not fooled by other links", () => {
    expect(mcpReconnectServerId("/settings/mcp")).toBeUndefined()
    expect(mcpReconnectServerId("/settings/mcp?reconnect=")).toBeUndefined()
    expect(
      mcpReconnectServerId("/settings/apps?reconnect=srv-1")
    ).toBeUndefined()
    expect(
      mcpReconnectServerId("https://elsewhere.example/settings/mcp?reconnect=x")
    ).toBeUndefined()
  })
})
