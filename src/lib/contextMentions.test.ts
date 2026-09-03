import { describe, expect, it } from "vitest"
import type { PromptContextMention } from "@/api/LLM"
import {
  activeContextMentions,
  appMentionToken,
  mcpServerMentionToken,
} from "@/lib/contextMentions"

describe("context mentions", () => {
  it("creates stable readable app and MCP tokens", () => {
    expect(appMentionToken("Google Drive")).toBe("@app:google-drive")
    expect(mcpServerMentionToken("Linear Tools", "srv_a1-b2-c3-d4")).toBe(
      "@mcp:linear-tools-srva1b2c"
    )
  })

  it("keeps only visible unique mention identities", () => {
    const mentions: PromptContextMention[] = [
      { type: "app", id: "notion", token: "@app:notion" },
      { type: "app", id: "notion", token: "@app:notion" },
      {
        type: "mcp_server",
        id: "linear",
        token: "@mcp:linear-a1b2c3d4",
      },
    ]

    expect(activeContextMentions("Use @app:notion", mentions)).toEqual([
      mentions[0],
    ])
  })
})
