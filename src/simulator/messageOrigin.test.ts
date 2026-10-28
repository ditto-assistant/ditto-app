import { describe, expect, it } from "vitest"
import { listSimulatorConversations } from "./mockChatState"
import { MemorySchema } from "@/api/memories"

describe("agent message QA fixture", () => {
  it("contains two MCP turns and two unclassified human turns, including forged metadata", () => {
    const rows = listSimulatorConversations(
      "sim-agent-message-origin",
      new URLSearchParams({ limit: "20" })
    ).items.map((row) => MemorySchema.parse(row))
    expect(rows).toHaveLength(4)
    expect(rows.filter((row) => row.messageOrigin === "mcp")).toHaveLength(2)
    const forged = rows.find((row) => row.id === "origin-human-before")!
    expect(forged.metadata?.messageOrigin).toBe("mcp")
    expect(forged.messageOrigin).toBeUndefined()
  })
})
