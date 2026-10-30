import { describe, expect, it } from "vitest"
import { ChatAgentSchema } from "@/api/chatAgents"
import { botStarters } from "./v2BotStarters"

const t = (message: string, values: Record<string, string | number> = {}) =>
  message.replace(/\{\{(\w+)\}\}/g, (_, key: string) =>
    String(values[key] ?? "")
  )

const bot = (extra: Record<string, unknown> = {}) =>
  ChatAgentSchema.parse({ id: "research", name: "Research agent", ...extra })

describe("botStarters", () => {
  it("draws a first task from the bot's own description", () => {
    const starters = botStarters(
      bot({ metadata: { description: "Synthesize research with sources." } }),
      t
    )
    expect(starters.map((starter) => starter.label)).toEqual([
      "What can you do?",
      "Try a first task",
      "Set it up for me",
    ])
    expect(starters[1].prompt).toContain(
      "You're set up to: Synthesize research with sources."
    )
    expect(starters[1].prompt).not.toContain("sources..")
  })

  it("offers to pick up where you left off once the bot has chats", () => {
    const labels = botStarters(bot({ threadCount: 4 }), t).map(
      (starter) => starter.label
    )
    expect(labels).toEqual(["What can you do?", "Pick up where we left off"])
  })
})
