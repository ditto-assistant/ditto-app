import { QueryClient } from "@tanstack/solid-query"
import { beforeEach, describe, expect, it } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import type { ChatSidebarList } from "@/api/chatSidebar"
import type { Session } from "@/api/sessions"
import {
  clearAllLocalDrafts,
  readLocalDraft,
  saveDraft,
} from "@/lib/composerDrafts"
import {
  awaitOptimisticAgentCreation,
  buildOptimisticChatAgent,
  buildOptimisticSession,
  chatAgentFromCreatedSession,
  clearOptimisticAgentCreation,
  createOptimisticAgentId,
  discardOptimisticComposerDraft,
  insertOptimisticAgentInCache,
  isOptimisticAgentCreationPending,
  isOptimisticAgentId,
  keepComposerDraftOfFailedCreation,
  migrateOptimisticComposerDraft,
  registerOptimisticAgentCreation,
  removeOptimisticAgentFromCache,
  replaceOptimisticAgentInCache,
} from "./optimisticAgentCreation"
import { dedupeAgents } from "@/api/chatSidebar"
import { createdSessionIdFor, creationRequestId } from "@/lib/optimisticAgentId"

function makeAgent(overrides: Partial<ChatAgent> = {}): ChatAgent {
  return {
    id: "agent-1",
    kind: "chat",
    name: "Existing Agent",
    mainThreadId: "agent-1-main",
    kgId: "",
    status: "active",
    pinned: false,
    threadCount: 1,
    lastActivityAt: new Date("2026-12-01T00:00:00Z"),
    createdAt: new Date("2026-12-01T00:00:00Z"),
    updatedAt: new Date("2026-12-01T00:00:00Z"),
    metadata: {},
    connections: [],
    ...overrides,
  }
}

function makeDirectoryPage(agents: ChatAgent[]): ChatSidebarList {
  return {
    items: [],
    nextCursor: "",
    pinned: {
      items: [],
      nextCursor: "",
      total: 0,
      returned: 0,
      hasMore: false,
    },
    agents,
    agentsTotal: agents.length,
    agentNextCursor: "",
    warnings: [],
  }
}

function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    id: "thread-real-1",
    type: "chat",
    title: "Real Agent",
    status: "active",
    pinned: false,
    metadata: null,
    createdAt: "2026-12-11T12:00:00Z",
    updatedAt: "2026-12-11T12:00:00Z",
    agentId: "thread-real-1",
    threadKind: "main",
    ...overrides,
  }
}

describe("optimisticAgentCreation", () => {
  let queryClient: QueryClient

  beforeEach(() => {
    queryClient = new QueryClient()
    clearAllLocalDrafts()
  })

  it("identifies optimistic agent ids distinctly from server ids", () => {
    const id = createOptimisticAgentId()
    expect(isOptimisticAgentId(id)).toBe(true)
    expect(isOptimisticAgentId("main")).toBe(false)
    expect(isOptimisticAgentId("sim-thread-123")).toBe(false)
    expect(isOptimisticAgentId(null)).toBe(false)
    expect(isOptimisticAgentId(undefined)).toBe(false)
  })

  it("tracks in-flight creations and resolves or rejects awaiters cleanly", async () => {
    const id = createOptimisticAgentId()
    let resolveCreate!: (session: Session) => void
    const promise = new Promise<Session>((resolve) => {
      resolveCreate = resolve
    })
    registerOptimisticAgentCreation(id, promise)
    expect(isOptimisticAgentCreationPending(id)).toBe(true)

    const waiter = awaitOptimisticAgentCreation(id)
    const created = makeSession({ id: "real-42", title: "Alpha" })
    resolveCreate(created)

    await expect(waiter).resolves.toEqual(created)
    expect(isOptimisticAgentCreationPending(id)).toBe(false)
    // Subsequent awaiters still observe the resolved session.
    await expect(awaitOptimisticAgentCreation(id)).resolves.toEqual(created)
    clearOptimisticAgentCreation(id)
  })

  it("propagates creation rejection and clears pending state", async () => {
    const id = createOptimisticAgentId()
    let rejectCreate!: (err: Error) => void
    const promise = new Promise<Session>((_, reject) => {
      rejectCreate = reject
    })
    registerOptimisticAgentCreation(id, promise)
    const waiter = awaitOptimisticAgentCreation(id)
    rejectCreate(new Error("server 500"))

    await expect(waiter).rejects.toThrow("server 500")
    expect(isOptimisticAgentCreationPending(id)).toBe(false)
    await expect(awaitOptimisticAgentCreation(id)).resolves.toBeNull()
  })

  it("inserts below main and pinned rows, reconciles in place, and rolls back without phantoms", () => {
    const dirKey = ["sessions", "", "user-1", "agent-directory", ""] as const
    const chatAgentsKey = ["chatAgents", ""] as const
    const main = makeAgent({ id: "main", kind: "main", name: "Ditto" })
    const pinned = makeAgent({ id: "pinned-1", name: "Pinned", pinned: true })
    const regular = makeAgent({ id: "regular-1", name: "Regular" })
    queryClient.setQueryData(dirKey, {
      pages: [makeDirectoryPage([main, pinned, regular])],
      pageParams: [""],
    })
    queryClient.setQueryData(chatAgentsKey, {
      agents: [main, pinned, regular],
    })

    const optId = createOptimisticAgentId()
    const optAgent = buildOptimisticChatAgent({
      optimisticId: optId,
      name: "New Bot",
      kgId: "",
      metadata: { description: "Fast bot" },
    })
    const optSession = buildOptimisticSession(optAgent, {
      description: "Fast bot",
    })
    expect(optSession.id).toBe(optId)
    expect(optSession.agentId).toBe(optId)

    insertOptimisticAgentInCache(
      queryClient,
      { kgID: "", uid: "user-1" },
      optAgent
    )
    const afterInsert = queryClient.getQueryData<{
      pages: ChatSidebarList[]
    }>(dirKey)!
    expect(afterInsert.pages[0]!.agents.map((a) => a.id)).toEqual([
      "main",
      "pinned-1",
      optId,
      "regular-1",
    ])
    expect(afterInsert.pages[0]!.agentsTotal).toBe(4)

    // Reconcile with authoritative server response.
    const realSession = makeSession({
      id: "server-agent-99",
      agentId: "server-agent-99",
      title: "New Bot",
    })
    const realAgent = chatAgentFromCreatedSession(realSession, "", {
      description: "Fast bot",
    })
    replaceOptimisticAgentInCache(
      queryClient,
      { kgID: "", uid: "user-1" },
      optId,
      realAgent
    )
    const afterReconcile = queryClient.getQueryData<{
      pages: ChatSidebarList[]
    }>(dirKey)!
    expect(afterReconcile.pages[0]!.agents.map((a) => a.id)).toEqual([
      "main",
      "pinned-1",
      "server-agent-99",
      "regular-1",
    ])

    // Insert a second optimistic agent and roll it back on failure.
    const doomedId = createOptimisticAgentId()
    const doomed = buildOptimisticChatAgent({
      optimisticId: doomedId,
      name: "Doomed",
      kgId: "",
    })
    insertOptimisticAgentInCache(
      queryClient,
      { kgID: "", uid: "user-1" },
      doomed
    )
    expect(
      queryClient
        .getQueryData<{ pages: ChatSidebarList[] }>(dirKey)!
        .pages[0]!.agents.some((a) => a.id === doomedId)
    ).toBe(true)

    removeOptimisticAgentFromCache(
      queryClient,
      { kgID: "", uid: "user-1" },
      doomedId
    )
    const afterRollback = queryClient.getQueryData<{
      pages: ChatSidebarList[]
    }>(dirKey)!
    expect(afterRollback.pages[0]!.agents.map((a) => a.id)).toEqual([
      "main",
      "pinned-1",
      "server-agent-99",
      "regular-1",
    ])
    expect(afterRollback.pages[0]!.agentsTotal).toBe(4)
    expect(
      queryClient
        .getQueryData<{ agents: ChatAgent[] }>(chatAgentsKey)!
        .agents.some((a) => a.id === doomedId)
    ).toBe(false)
  })

  it("normalizes undefined scope kgID to empty string when matching caches", () => {
    const queryClient = new QueryClient()
    const dirKey = ["sessions", "", "user-1", "agent-directory", ""]
    const chatAgentsKey = ["chatAgents", "", 50, false]
    const mainAgent = makeAgent({ id: "main", kind: "main", name: "Main" })
    queryClient.setQueryData(dirKey, {
      pages: [{ agents: [mainAgent], agentsTotal: 1 }],
      pageParams: [undefined],
    })
    queryClient.setQueryData(chatAgentsKey, {
      agents: [mainAgent],
    })

    const optId = createOptimisticAgentId()
    const optimistic = buildOptimisticChatAgent({
      optimisticId: optId,
      name: "Unresolved KG Bot",
      kgId: "",
    })
    insertOptimisticAgentInCache(
      queryClient,
      { kgID: undefined, uid: "user-1" },
      optimistic
    )
    expect(
      queryClient
        .getQueryData<{ pages: ChatSidebarList[] }>(dirKey)!
        .pages[0]!.agents.map((a) => a.id)
    ).toEqual(["main", optId])
    expect(
      queryClient
        .getQueryData<{ agents: ChatAgent[] }>(chatAgentsKey)!
        .agents.map((a) => a.id)
    ).toEqual(["main", optId])

    const realAgent = chatAgentFromCreatedSession(
      makeSession({
        id: "real-unresolved-1",
        agentId: "real-unresolved-1",
        title: "Unresolved KG Bot",
      }),
      "",
      {}
    )
    replaceOptimisticAgentInCache(
      queryClient,
      { kgID: undefined, uid: "user-1" },
      optId,
      realAgent
    )
    expect(
      queryClient
        .getQueryData<{ pages: ChatSidebarList[] }>(dirKey)!
        .pages[0]!.agents.map((a) => a.id)
    ).toEqual(["main", "real-unresolved-1"])
    expect(
      queryClient
        .getQueryData<{ agents: ChatAgent[] }>(chatAgentsKey)!
        .agents.map((a) => a.id)
    ).toEqual(["main", "real-unresolved-1"])

    const doomedId = createOptimisticAgentId()
    insertOptimisticAgentInCache(
      queryClient,
      { kgID: undefined, uid: "user-1" },
      buildOptimisticChatAgent({
        optimisticId: doomedId,
        name: "Doomed",
        kgId: "",
      })
    )
    removeOptimisticAgentFromCache(
      queryClient,
      { kgID: undefined, uid: "user-1" },
      doomedId
    )
    expect(
      queryClient
        .getQueryData<{ pages: ChatSidebarList[] }>(dirKey)!
        .pages[0]!.agents.map((a) => a.id)
    ).toEqual(["main", "real-unresolved-1"])
    expect(
      queryClient
        .getQueryData<{ agents: ChatAgent[] }>(chatAgentsKey)!
        .agents.map((a) => a.id)
    ).toEqual(["main", "real-unresolved-1"])
  })

  it("migrates local composer drafts on reconcile and discards them on rollback", () => {
    const optId = createOptimisticAgentId()
    saveDraft(
      {
        accountVersion: 1,
        uid: "user-1",
        agentID: optId,
        kgID: "",
        localOnly: true,
      },
      { prompt: "Typed before POST settled", updatedAt: 1000 }
    )

    migrateOptimisticComposerDraft(1, "user-1", "", optId, "real-thread-7")

    expect(
      readLocalDraft({
        accountVersion: 1,
        uid: "user-1",
        agentID: optId,
        kgID: "",
        localOnly: true,
      })
    ).toBeNull()
    expect(
      readLocalDraft({
        accountVersion: 1,
        uid: "user-1",
        agentID: "real-thread-7",
        kgID: "",
        localOnly: false,
      })?.prompt
    ).toBe("Typed before POST settled")

    const doomedId = createOptimisticAgentId()
    saveDraft(
      {
        accountVersion: 1,
        uid: "user-1",
        agentID: doomedId,
        kgID: "",
        localOnly: true,
      },
      { prompt: "Aborted draft", updatedAt: 2000 }
    )
    discardOptimisticComposerDraft(1, "user-1", "", doomedId)
    expect(
      readLocalDraft({
        accountVersion: 1,
        uid: "user-1",
        agentID: doomedId,
        kgID: "",
        localOnly: true,
      })
    ).toBeNull()
  })

  it("lists a new agent once while its placeholder is still there (DITTO-5034)", () => {
    const optimisticId = createOptimisticAgentId()
    const realId = createdSessionIdFor(creationRequestId(optimisticId)!)
    const placeholder = buildOptimisticChatAgent({
      optimisticId,
      name: "Slowpoke",
      kgId: "",
    })
    const real = { ...placeholder, id: realId, mainThreadId: realId }
    const other = { ...placeholder, id: "other", mainThreadId: "other" }

    expect(
      dedupeAgents([real, placeholder, other]).map((agent) => agent.id)
    ).toEqual([optimisticId, "other"])
    expect(dedupeAgents([real, other]).map((agent) => agent.id)).toEqual([
      realId,
      "other",
    ])
  })

  it("keeps what was typed for an agent that could not be created (DITTO-5034)", () => {
    const optimisticId = createOptimisticAgentId()
    const scope = { accountVersion: 1, uid: "user-1", kgID: "" }
    saveDraft(
      { ...scope, agentID: optimisticId, localOnly: true },
      { prompt: "Half a thought", updatedAt: Date.now() }
    )

    expect(
      keepComposerDraftOfFailedCreation(1, "user-1", "", optimisticId)
    ).toBe("Half a thought")
    expect(
      readLocalDraft({
        ...scope,
        agentID: createdSessionIdFor(creationRequestId(optimisticId)!),
      })?.prompt
    ).toBe("Half a thought")
    expect(
      readLocalDraft({ ...scope, agentID: optimisticId, localOnly: true })
        ?.prompt ?? ""
    ).toBe("")
  })

  it("deduplicates across later directory pages when inserting an optimistic agent (TLA+ invNoDuplicateAgentIdsAcrossPages)", () => {
    const optId = createOptimisticAgentId()
    const opt = buildOptimisticChatAgent({
      optimisticId: optId,
      name: "Paginated Opt",
      kgId: "",
    })
    const main = makeAgent({ id: "main", kind: "main", name: "Main" })
    const dirKey = ["sessions", "", "user-1", "agent-directory", ""]
    queryClient.setQueryData(dirKey, {
      pages: [
        { ...makeDirectoryPage([main]), agentsTotal: 2 },
        makeDirectoryPage([opt]),
      ],
      pageParams: [undefined, "cursor-1"],
    })

    insertOptimisticAgentInCache(queryClient, { kgID: "", uid: "user-1" }, opt)

    const updated = queryClient.getQueryData<{ pages: ChatSidebarList[] }>(
      dirKey
    )!
    const allIds = updated.pages.flatMap((page) => page.agents.map((a) => a.id))
    expect(allIds).toEqual(["main", optId])
    expect(updated.pages[0]!.agentsTotal).toBe(2)
  })

  it("decrements agentsTotal when replacing an optimistic agent whose real entry is already hydrated on another page (TLA+ invAgentsTotalMatchesActualCount)", () => {
    const optId = createOptimisticAgentId()
    const opt = buildOptimisticChatAgent({
      optimisticId: optId,
      name: "New Bot",
      kgId: "",
    })
    const real = makeAgent({ id: "real-99", name: "New Bot" })
    const main = makeAgent({ id: "main", kind: "main", name: "Main" })
    const dirKey = ["sessions", "", "user-1", "agent-directory", ""]
    queryClient.setQueryData(dirKey, {
      pages: [
        { ...makeDirectoryPage([main, opt]), agentsTotal: 3 },
        makeDirectoryPage([real]),
      ],
      pageParams: [undefined, "cursor-1"],
    })

    replaceOptimisticAgentInCache(
      queryClient,
      { kgID: "", uid: "user-1" },
      optId,
      real
    )

    const updated = queryClient.getQueryData<{ pages: ChatSidebarList[] }>(
      dirKey
    )!
    const allIds = updated.pages.flatMap((page) => page.agents.map((a) => a.id))
    expect(allIds).toEqual(["main", "real-99"])
    expect(updated.pages[0]!.agentsTotal).toBe(2)
  })

  it("ignores stale promise settlement after clear or re-registration (TLA+ invClearedCreationNeverResurrects / invStalePromiseNeverDeletesNewerPending)", async () => {
    const optId = createOptimisticAgentId()
    const first = Promise.withResolvers<Session>()
    registerOptimisticAgentCreation(optId, first.promise)
    clearOptimisticAgentCreation(optId)
    first.resolve(makeSession({ id: "stale-after-clear" }))
    await Promise.resolve()
    await Promise.resolve()
    expect(await awaitOptimisticAgentCreation(optId)).toBeNull()

    const optId2 = createOptimisticAgentId()
    const p1 = Promise.withResolvers<Session>()
    const p2 = Promise.withResolvers<Session>()
    registerOptimisticAgentCreation(optId2, p1.promise)
    registerOptimisticAgentCreation(optId2, p2.promise)
    p1.resolve(makeSession({ id: "stale-session" }))
    await Promise.resolve()
    await Promise.resolve()

    expect(isOptimisticAgentCreationPending(optId2)).toBe(true)
    const awaiting = awaitOptimisticAgentCreation(optId2)
    p2.resolve(makeSession({ id: "fresh-session" }))
    expect((await awaiting)?.id).toBe("fresh-session")
  })
})
