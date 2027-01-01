import { createRoot } from "solid-js"
import { describe, expect, it, vi } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"

const agent = (
  id: string,
  name: string,
  rest: Partial<ChatAgent> = {}
): ChatAgent => ({
  id,
  kind: "chat",
  name,
  mainThreadId: id,
  kgId: "",
  status: "active",
  pinned: false,
  threadCount: 1,
  lastActivityAt: null,
  metadata: {},
  connections: [],
  ...rest,
})

const agents = [
  agent("main", "Main Agent", { kind: "main" }),
  agent("agent-a1e6f2", "QA bot"),
  agent("agent-2b1ccc", "QA bot"),
  agent("agent-trip00", "Trip Planner"),
  agent("agent-old000", "Trip Planner", { status: "archived" }),
]
vi.mock("@/hooks/useChatAgents", () => ({ useChatAgents: () => ({}) }))
vi.mock("@/lib/queryData", () => ({ latestQueryData: () => ({ agents }) }))
vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  useT: () => (text: string) => text,
}))

import { useAgentMentionName } from "./useAgentMentionName"

describe("useAgentMentionName", () => {
  it.each([
    ["ditto--main", "Ditto"],
    ["qa-bot--agent-a1e6f2", "QA bot · a1e6f2"],
    ["qa-bot--agent-2b1ccc", "QA bot · 2b1ccc"],
    // An archived namesake is not in the menu, so it adds no code.
    ["trip-planner--agent-trip00", "Trip Planner"],
    ["trip-planner--agent-old000", "Trip Planner"],
    ["gone--agent-gone00", undefined],
  ])("names %s as %s", (id, name) => {
    createRoot((dispose) => {
      expect(useAgentMentionName(() => id)()).toBe(name)
      dispose()
    })
  })
})
