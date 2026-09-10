import { describe, expect, it } from "vitest"
import { AgentToolSchema } from "./agentTools"

describe("AgentToolSchema", () => {
  it("accepts provider groups added by the backend", () => {
    expect(
      AgentToolSchema.parse({
        name: "notion__search_pages",
        label: "Search pages",
        group: "composio",
        connectionId: "notion",
        connectionName: "Notion",
        access: "destructive",
        available: true,
      })
    ).toMatchObject({
      group: "composio",
      connectionName: "Notion",
      access: "destructive",
      available: true,
    })
  })
})
