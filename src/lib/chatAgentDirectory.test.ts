import { describe, expect, it } from "vitest"
import { ChatAgentSchema } from "@/api/chatAgents"
import { type ChatAgentSort, compareChatAgents } from "./chatAgentDirectory"

const agent = (id: string, extra: Record<string, unknown> = {}) =>
  ChatAgentSchema.parse({ id, name: id, ...extra })
const sorted = (agents: ReturnType<typeof agent>[], sort: ChatAgentSort) =>
  [...agents]
    .sort((a, b) => compareChatAgents(a, b, sort))
    .map((item) => item.id)

describe("agent directory order", () => {
  it("keeps Main Ditto and pinned agents ahead of the chosen order", () => {
    const agents = [
      agent("Alpha"),
      agent("Zebra", { pinned: true }),
      agent("Main", { kind: "main" }),
    ]
    for (const sort of ["name", "recent", "conversations"] as const) {
      expect(sorted(agents, sort)).toEqual(["Main", "Zebra", "Alpha"])
    }
    expect(agents.map((item) => item.id)).toEqual(["Alpha", "Zebra", "Main"])
  })
  it("uses natural alphabetical order with stable ids for duplicate names", () => {
    expect(
      sorted(
        [
          agent("z", { name: "agent 2" }),
          agent("10", { name: "Agent 10" }),
          agent("a", { name: "Agent 2" }),
        ],
        "name"
      )
    ).toEqual(["a", "z", "10"])
  })
  it("puts actual activity before unknown activity, without treating edits as activity", () => {
    expect(
      sorted(
        [
          agent("unknown", { updatedAt: "2026-09-20" }),
          agent("old", { lastActivityAt: "2026-09-01" }),
          agent("new", { lastActivityAt: "2026-09-19" }),
        ],
        "recent"
      )
    ).toEqual(["new", "old", "unknown"])
  })
  it("sorts conversation counts descending with alphabetical ties", () => {
    expect(
      sorted(
        [
          agent("C", { threadCount: 1 }),
          agent("B", { threadCount: 3 }),
          agent("A", { threadCount: 3 }),
        ],
        "conversations"
      )
    ).toEqual(["A", "B", "C"])
  })
  it("sorts dates restored from the persisted JSON cache", () => {
    const cached = JSON.parse(
      JSON.stringify([
        agent("old", { lastActivityAt: "2026-09-01" }),
        agent("new", { lastActivityAt: "2026-09-19" }),
        agent("unknown"),
      ])
    )
    expect(sorted(cached, "recent")).toEqual(["new", "old", "unknown"])
  })
})
