import { describe, expect, it } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import {
  fallbackMainAgent,
  isMainAgentActiveThread,
  workingAgentIds,
} from "./agentPane"

const agent = (id: string, extra: Partial<ChatAgent> = {}): ChatAgent => ({
  id,
  kind: "chat",
  name: id,
  mainThreadId: `${id}-main`,
  kgId: "",
  status: "active",
  pinned: false,
  threadCount: 1,
  lastActivityAt: null,
  metadata: {},
  connections: [],
  ...extra,
})

const session = (id: string, agentId: string): Session =>
  ({ id, agentId, title: id, status: "active", type: "chat" }) as Session

describe("workingAgentIds", () => {
  const agents = [
    agent("main-uuid", { kind: "main", mainThreadId: "" }),
    agent("ops"),
    agent("research"),
    agent("idle"),
  ]

  it("marks every agent with a streaming thread", () => {
    const working = workingAgentIds(
      ["main", "ops-main", "side"],
      [session("side", "research")],
      agents
    )
    expect([...working].sort()).toEqual(["main-uuid", "ops", "research"])
  })

  it("is empty when nothing streams, and ignores unknown threads", () => {
    expect(workingAgentIds([], [], agents).size).toBe(0)
    expect(workingAgentIds(["stranger"], [], agents).size).toBe(0)
  })

  it("trusts the agent the server named for an unloaded thread", () => {
    const working = workingAgentIds(["unloaded"], [], agents, (id) =>
      id === "unloaded" ? "research" : undefined
    )
    expect([...working]).toEqual(["research"])
  })

  it("maps a main-agent thread recorded as agentId main", () => {
    const working = workingAgentIds(["t1"], [session("t1", "main")], agents)
    expect([...working]).toEqual(["main-uuid"])
  })

  it("maps a Space Main thread id main:<kgID> to a fallback Space Main", () => {
    const spaceMain = agent("main", {
      kind: "main",
      mainThreadId: "",
      kgId: "app_work_u1",
    })
    const working = workingAgentIds(["main:app_work_u1"], [], [spaceMain])
    expect([...working]).toEqual(["main"])
  })

  it("does not credit Personal Main streaming to a Space fallback Main", () => {
    const spaceMain = agent("main", {
      kind: "main",
      mainThreadId: "",
      kgId: "app_work_u1",
    })
    expect(workingAgentIds(["main"], [], [spaceMain]).size).toBe(0)
  })

  it("credits a persisted Space Main when its Space session owner is main", () => {
    const spaceMain = agent("main:app_work_u1", {
      kind: "main",
      mainThreadId: "main:app_work_u1",
      kgId: "app_work_u1",
    })
    const spaceSession = {
      ...session("space-child", "main"),
      kgID: "app_work_u1",
    }
    expect([
      ...workingAgentIds(["space-child"], [spaceSession], [spaceMain]),
    ]).toEqual(["main:app_work_u1"])
  })
  it("prefers mapped mainThreadId over a session's legacy main owner", () => {
    const working = workingAgentIds(
      ["ops-main"],
      [session("ops-main", "main")],
      agents
    )
    expect([...working]).toEqual(["ops"])
  })

  it("does not credit an unloaded bare-main thread to a legacy Space Main", () => {
    const legacySpaceMain = agent("main", {
      kind: "main",
      mainThreadId: "main",
      kgId: "app_work_u1",
    })
    expect(
      workingAgentIds(["personal-child"], [], [legacySpaceMain], (id) =>
        id === "personal-child" ? "main" : undefined
      ).size
    ).toBe(0)
  })
})

describe("isMainAgentActiveThread", () => {
  it("scopes bare main to Personal Main and main:<kgID> to Space Main", () => {
    const spaceMain = agent("main", {
      kind: "main",
      mainThreadId: "",
      kgId: "app_work_u1",
    })
    const personalMain = agent("main", {
      kind: "main",
      mainThreadId: "",
      kgId: "",
    })
    expect(isMainAgentActiveThread(spaceMain, "main")).toBe(false)
    expect(isMainAgentActiveThread(spaceMain, "main:app_work_u1")).toBe(true)
    expect(isMainAgentActiveThread(spaceMain, null)).toBe(true)
    expect(isMainAgentActiveThread(personalMain, "main")).toBe(true)
    expect(isMainAgentActiveThread(personalMain, "main:app_work_u1")).toBe(
      false
    )
  })
})

describe("fallbackMainAgent", () => {
  it("does not synthesize Main for a read-only company Space", () => {
    expect(
      fallbackMainAgent({
        alias: "acme/team",
        kgID: "app_team_owner1",
        status: "resolved",
        label: "Team",
        canWrite: false,
        owned: false,
        mode: "company",
        companyID: "comp-1",
        ready: true,
      })
    ).toBeUndefined()
  })

  it("does not synthesize Main for a writable shared Space even if companyID is set", () => {
    expect(
      fallbackMainAgent({
        alias: "shared-space",
        kgID: "app_shared_owner1",
        status: "resolved",
        label: "Shared",
        canWrite: true,
        owned: false,
        mode: "shared",
        companyID: "comp-1",
        ready: true,
      })
    ).toBeUndefined()
  })

  it("synthesizes a Space-scoped Main for a writable owned or company Space", () => {
    expect(
      fallbackMainAgent({
        alias: "work",
        kgID: "app_work_u1",
        status: "resolved",
        label: "work",
        canWrite: true,
        owned: true,
        mode: "personal",
        ready: true,
      })
    ).toMatchObject({ id: "main", kind: "main", kgId: "app_work_u1" })
  })
})
