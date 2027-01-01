import { renderHook } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Memory } from "@/types/memory"

const state = vi.hoisted(() => ({
  kgID: "" as string | undefined,
  agents: [] as object[],
  sessions: [] as object[],
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => state.kgID,
}))
vi.mock("@/hooks/useChatAgents", () => ({
  useChatAgents: () => ({
    get data() {
      return { agents: state.agents }
    },
    isPending: false,
  }),
}))
vi.mock("@/lib/queryData", () => ({
  latestQueryData: (query: { data: unknown }) => query.data,
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ sessions: () => state.sessions }),
}))
import { useMemoryChat } from "./useMemoryChat"

const memory = (fields: Partial<Memory>): Memory => ({
  id: "pair",
  timestamp: new Date(),
  kgID: "",
  ...fields,
})
const chatOf = (fields: Partial<Memory>) =>
  renderHook(() => useMemoryChat(() => memory(fields))).result()

beforeEach(() => {
  state.kgID = ""
  state.agents = [
    {
      id: "main",
      kind: "main",
      name: "Main Ditto",
      mainThreadId: "main",
      metadata: { avatar: { color: "rose", shape: "ears" } },
    },
    {
      id: "trip",
      kind: "custom",
      name: "Trip Planner",
      mainThreadId: "t-1",
      metadata: { avatar: { color: "coral", shape: "robot" } },
    },
  ]
  state.sessions = [{ id: "t-2", agentId: "trip" }]
})

describe("the chat a memory is from", () => {
  it("names the agent, for its main chat and its other ones", () => {
    const from = { name: "Trip Planner", graphId: "" }
    expect(chatOf({ sessionID: "t-1" })).toMatchObject({
      ...from,
      sessionId: "t-1",
    })
    expect(chatOf({ sessionID: "t-2" })).toMatchObject({
      ...from,
      sessionId: "t-2",
    })
    expect(chatOf({ sessionID: "t-1", source: "realtime" })).toBeDefined()
  })

  it("calls the main agent by the name people see", () => {
    expect(chatOf({ sessionID: "main" })?.name).toBe("Ditto")
  })

  it("looks like the agent does in its chat", () => {
    const trip = { look: { color: "coral", shape: "robot" } }
    expect(chatOf({ sessionID: "t-1" })).toMatchObject(trip)
    expect(chatOf({ sessionID: "t-2" })).toMatchObject(trip)
    expect(chatOf({ sessionID: "main" })).toMatchObject({
      look: { color: "rose", shape: "ears" },
    })
  })

  it("finds a Space's main chat under either of its names", () => {
    state.kgID = "space"
    state.agents = [
      {
        id: "main:space",
        kind: "main",
        name: "Team Ditto",
        mainThreadId: "main:space",
        metadata: {},
      },
    ]
    const main = {
      name: "Team Ditto",
      graphId: "space",
      sessionId: "main:space",
    }
    expect(chatOf({ kgID: "space", sessionID: "main" })).toMatchObject(main)
    expect(chatOf({ kgID: "space", sessionID: "main:space" })).toMatchObject(
      main
    )
  })

  it("says nothing for what was saved elsewhere or can't be opened", () => {
    expect(chatOf({})).toBeUndefined()
    expect(chatOf({ sessionID: "gone" })).toBeUndefined()
    expect(chatOf({ sessionID: "main", source: "mcp:codex" })).toBeUndefined()
    expect(chatOf({ sessionID: "main", agentSaved: true })).toBeUndefined()
    expect(chatOf({ sessionID: "t-1", kgID: "other" })).toBeUndefined()
    state.kgID = undefined
    expect(chatOf({ sessionID: "t-1" })).toBeUndefined()
  })
})
