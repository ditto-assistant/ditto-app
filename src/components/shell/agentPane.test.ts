import { createMemo, createRoot, createSignal, flush } from "solid-js"
import { describe, expect, it } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"
import {
  appProviderOfThread,
  createAgentMembership,
  fallbackMainAgent,
  isCodingClient,
  isFirstPartySidebarApp,
  isMainAgentActiveThread,
  isMCPContainer,
  isPaneAgent,
  sidebarAppDisplayName,
  sidebarAppMeta,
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

it("skips directory work on reorder but updates on agent swaps and stream completion", () => {
  let runs = 0
  const { dispose, showOps, setIds, members } = createRoot((dispose) => {
    const [ids, setIds] = createSignal(["ops", "research"])
    const members = createAgentMembership(() => new Set(ids()))
    const showOps = createMemo(() => {
      runs++
      return members().has("ops")
    })
    return { dispose, showOps, setIds, members }
  })
  try {
    expect(showOps()).toBe(true)
    setIds(["research", "ops"])
    flush()
    expect(showOps()).toBe(true)
    expect(runs).toBe(1)
    setIds(["research", "planning"])
    flush()
    expect(showOps()).toBe(false)
    setIds([])
    flush()
    expect(members().size).toBe(0)
    expect(showOps()).toBe(false)
    expect(runs).toBe(3)
  } finally {
    dispose()
  }
})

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

describe("isMCPContainer and isCodingClient", () => {
  it("keeps legacy kind=mcp rows out of Your agents even without mcpHarness", () => {
    const legacy = agent("external:codex-handoff-110bba9a", { kind: "mcp" })
    expect(isMCPContainer(legacy)).toBe(true)
    expect(isCodingClient(legacy)).toBe(false)
  })

  it("lists harness-stamped kind=mcp rows and named mcpConnection containers under coding clients", () => {
    const harnessMcp = agent("external:claude-code-8ebfa112", {
      kind: "mcp",
      metadata: { mcpHarness: { id: "claude-code", evidence: "initialize" } },
    })
    expect(isMCPContainer(harnessMcp)).toBe(true)
    expect(isCodingClient(harnessMcp)).toBe(true)

    const namedConn = agent("d6d56e3c-1ddd-45be-b8b5-b624bf0304b5", {
      kind: "chat",
      metadata: { mcpAutoCreated: true, mcpConnection: true },
    })
    expect(isMCPContainer(namedConn)).toBe(true)
    expect(isCodingClient(namedConn)).toBe(true)
  })

  it("keeps person-made chat agents in Your agents even if stamped by the old adoption bug", () => {
    const adopted = agent("user-agent-1", {
      kind: "chat",
      metadata: { mcpHarness: { id: "claude", evidence: "connection" } },
    })
    expect(isMCPContainer(adopted)).toBe(false)
    expect(isCodingClient(adopted)).toBe(false)
    expect(isFirstPartySidebarApp(adopted)).toBe(false)
  })

  it("reads backend-driven sidebarApp metadata for first-party AI apps and excludes mcpInbox", () => {
    const claude = agent("ai-claude", {
      kind: "mcp",
      name: "claude-code",
      metadata: {
        mcpAutoCreated: true,
        logoKey: "claude",
        sidebarApp: {
          placement: "apps",
          category: "ai",
          slug: "claude",
          displayName: "Claude",
          logoKey: "claude",
        },
      },
    })
    expect(isFirstPartySidebarApp(claude)).toBe(true)
    expect(sidebarAppMeta(claude)).toEqual({
      placement: "apps",
      category: "ai",
      slug: "claude",
      displayName: "Claude",
      logoKey: "claude",
    })
    expect(sidebarAppDisplayName(claude)).toBe("Claude")

    const inbox = agent("ai-inbox", {
      kind: "chat",
      name: "Other apps",
      metadata: {
        mcpAutoCreated: true,
        mcpInbox: true,
        sidebarApp: {
          placement: "apps",
          category: "ai",
          slug: "other",
          inbox: true,
        },
      },
    })
    expect(isFirstPartySidebarApp(inbox)).toBe(false)
    expect(sidebarAppMeta(inbox)).toBeUndefined()
  })
})

describe("isPaneAgent", () => {
  it("never lists the legacy Instruction keeper, even when active", () => {
    expect(isPaneAgent(agent("ditto-instruction-sync"))).toBe(false)
    expect(isPaneAgent(agent("helper"))).toBe(true)
    expect(isPaneAgent(agent("main", { kind: "main" }))).toBe(true)
    expect(isPaneAgent(agent("old", { status: "archived" }))).toBe(false)
    expect(isPaneAgent(agent("slack", { kind: "connector" }))).toBe(false)
  })
})

describe("appProviderOfThread", () => {
  const chat = (id: string, provider?: string) =>
    ({ id, metadata: provider ? { provider } : {} }) as unknown as Session
  const sessions = [
    chat("tg", "Telegram"),
    chat("gm", "google_messages"),
    chat("mail", "gmail"),
    chat("plain"),
  ]

  it("names the messaging app by the pane's normalized provider", () => {
    expect(appProviderOfThread(sessions, "tg")).toBe("telegram")
    expect(appProviderOfThread(sessions, "gm")).toBe("googlemessages")
  })

  it("is empty for non-app, unknown or missing threads", () => {
    expect(appProviderOfThread(sessions, "mail")).toBe("")
    expect(appProviderOfThread(sessions, "plain")).toBe("")
    expect(appProviderOfThread(sessions, "nope")).toBe("")
    expect(appProviderOfThread(sessions, null)).toBe("")
  })
})
