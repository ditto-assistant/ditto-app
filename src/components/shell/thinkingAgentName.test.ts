import { describe, expect, it } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import { thinkingAgentName, thinkingNameForAgent } from "./thinkingAgentName"

const agent = (fields: Partial<ChatAgent>): ChatAgent =>
  ({ kind: "chat", ...fields }) as ChatAgent
const session = (fields: Partial<Session>): Session =>
  ({ type: "chat", status: "active", ...fields }) as Session

describe("thinkingAgentName", () => {
  it("names the chat's bot", () => {
    const agents = [
      agent({ id: "bot", name: " Research Bot ", mainThreadId: "bot-main" }),
    ]
    expect(thinkingAgentName("bot-main", [], agents, undefined)).toBe(
      "Research Bot"
    )
    expect(
      thinkingAgentName(
        "side",
        [session({ id: "side", agentId: "bot" })],
        agents,
        undefined
      )
    ).toBe("Research Bot")
  })

  it("reads stock Main Ditto as Ditto and keeps a name the user gave Main", () => {
    expect(thinkingAgentName(null, [], [], undefined)).toBe("Ditto")
    expect(thinkingAgentName("main", [], [], undefined)).toBe("Ditto")
    expect(
      thinkingAgentName(
        "main",
        [],
        [agent({ id: "main", kind: "main", name: "Jarvis" })],
        undefined
      )
    ).toBe("Jarvis")
  })

  it("lets Ditto think in a connector chat, not the bridge bot", () => {
    const agents = [
      agent({
        id: "tg",
        kind: "connector",
        name: "Telegram",
        mainThreadId: "tg",
      }),
    ]
    expect(
      thinkingAgentName(
        "tg-mom",
        [session({ id: "tg-mom", type: "external", agentId: "tg" })],
        agents,
        undefined
      )
    ).toBe("Ditto")
  })

  it("names an agent row the same way (Ditto Review, PR 3719)", () => {
    expect(thinkingNameForAgent({ kind: "main", name: "Main Ditto" })).toBe(
      "Ditto"
    )
    expect(thinkingNameForAgent({ kind: "main", name: "Jarvis" })).toBe(
      "Jarvis"
    )
    expect(thinkingNameForAgent({ kind: "connector", name: "Telegram" })).toBe(
      "Ditto"
    )
    expect(thinkingNameForAgent({ kind: "chat", name: " Research Bot " })).toBe(
      "Research Bot"
    )
  })
})
