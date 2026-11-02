import { describe, expect, it } from "vitest"
import { getMCPURLForAPIBaseURL } from "./mcpUrls"

describe("mcpUrls", () => {
  it("builds MCP URLs from the selected API backend", () => {
    expect(getMCPURLForAPIBaseURL("https://api.heyditto.ai")).toBe(
      "https://api.heyditto.ai/mcp"
    )
    expect(getMCPURLForAPIBaseURL("https://staging-api-4.heyditto.ai")).toBe(
      "https://staging-api-4.heyditto.ai/mcp"
    )
    expect(getMCPURLForAPIBaseURL("http://localhost:3400/")).toBe(
      "http://localhost:3400/mcp"
    )
  })
})
