import { flush } from "solid-js"
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { ChatSocketClient, ChatSocketEvent } from "@/api/chatSocket"
import { rememberCodeThread } from "@/lib/codeThreads"
import { ComposeProvider, useComposeContext } from "./ComposeContext"
import { queueComposerPrefill } from "@/lib/pendingComposerPrefill"

const socketMock = vi.hoisted(() => {
  const listeners = new Set<(event: ChatSocketEvent) => void>()
  let enabled = false
  const client: Partial<ChatSocketClient> = {
    onEvent: (listener: (event: ChatSocketEvent) => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
  return {
    enable: () => {
      enabled = true
    },
    disable: () => {
      enabled = false
      listeners.clear()
    },
    emit: (event: ChatSocketEvent) => {
      for (const listener of [...listeners]) listener(event)
    },
    client: () => (enabled ? (client as ChatSocketClient) : null),
  }
})

const llmMock = vi.hoisted(() => ({
  getStreamStatus: vi.fn(
    async (
      _uid: string,
      _scope?: { sessionId?: string; kgID?: string }
    ): Promise<{ isStreaming: boolean }> => ({ isStreaming: false })
  ),
}))

const agentJobsMock = vi.hoisted(() => ({
  listAgentJobs: vi.fn(async () => ({
    jobs: [] as Array<Record<string, unknown>>,
  })),
}))

const conversationMock = vi.hoisted(() => ({
  isSessionStreaming: vi.fn(() => false),
}))

vi.mock("@/contexts/ChatSocketContext", () => ({
  useOptionalChatSocket: () => ({
    client: socketMock.client,
    status: () => "open",
    supports: () => true,
  }),
}))

vi.mock("@/hooks/useConversationHistory", () => ({
  useOptionalConversationHistory: () => ({
    isSessionStreaming: conversationMock.isSessionStreaming,
  }),
}))

vi.mock("@/api/LLM", () => ({
  getStreamStatus: (
    uid: string,
    scope?: { sessionId?: string; kgID?: string }
  ) => llmMock.getStreamStatus(uid, scope),
}))

vi.mock("@/api/agentJobs", () => ({
  listAgentJobs: (...args: unknown[]) =>
    (agentJobsMock.listAgentJobs as (...a: unknown[]) => unknown)(...args),
}))

const promptStorageMock = vi.hoisted(() => ({
  agentId: (() => "main") as () => string,
  scopeKey: (() => '["main",""]') as () => string,
  hydration: undefined as
    | { prompt: string; updatedAt: number; source: string }
    | undefined,
  savePrompt: vi.fn(),
  discardPrompt: vi.fn(),
}))

const authMock = vi.hoisted(() => ({
  user: (() => ({ uid: "user-a" })) as () => { uid: string } | null,
  accountScopedStateVersion: (() => 0) as () => number,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: authMock.user,
    accountScopedStateVersion: authMock.accountScopedStateVersion,
  }),
}))

const activeGraphMock = vi.hoisted(() => ({
  kgID: (() => "") as () => string,
  ready: (() => true) as () => boolean,
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    alias: activeGraphMock.kgID() || "main",
    kgID: activeGraphMock.kgID(),
    status: activeGraphMock.kgID() ? "resolved" : "main",
    ready: activeGraphMock.ready(),
  }),
}))

vi.mock("@/hooks/usePromptStorage", () => ({
  usePromptStorage: () => ({
    agentId: () => promptStorageMock.agentId(),
    scopeKey: () => promptStorageMock.scopeKey(),
    hydration: () => promptStorageMock.hydration,
    isLoading: false,
    isDurable: () => true,
    savePrompt: promptStorageMock.savePrompt,
    discardPrompt: promptStorageMock.discardPrompt,
  }),
}))

type ComposeContextValue = ReturnType<typeof useComposeContext>

function ComposeContextProbe(props: {
  onContext: (compose: ComposeContextValue) => void
}) {
  props.onContext(useComposeContext())
  return null
}

function renderComposeProvider() {
  let compose!: ComposeContextValue

  render(() => (
    <ComposeProvider>
      <ComposeContextProbe onContext={(value) => (compose = value)} />
    </ComposeProvider>
  ))

  return () => compose
}

beforeEach(() => {
  sessionStorage.clear()
  socketMock.disable()
  llmMock.getStreamStatus.mockReset()
  llmMock.getStreamStatus.mockResolvedValue({ isStreaming: false })
  agentJobsMock.listAgentJobs.mockReset()
  agentJobsMock.listAgentJobs.mockResolvedValue({ jobs: [] })
  conversationMock.isSessionStreaming.mockReset()
  conversationMock.isSessionStreaming.mockReturnValue(false)
  promptStorageMock.agentId = () => "main"
  promptStorageMock.scopeKey = () => '["main",""]'
  promptStorageMock.hydration = undefined
  promptStorageMock.savePrompt.mockClear()
  promptStorageMock.discardPrompt.mockClear()
  authMock.user = () => ({ uid: "user-a" })
  authMock.accountScopedStateVersion = () => 0
  activeGraphMock.kgID = () => ""
  activeGraphMock.ready = () => true
})

afterEach(() => {
  cleanup()
  flush()
})

describe("ComposeProvider callback registration", () => {
  it("only lets the current submit registration handle submit", async () => {
    const compose = renderComposeProvider()
    const firstSubmit = vi.fn(() => ({ status: "completed" as const }))
    const secondSubmit = vi.fn(() => ({ status: "queued" as const }))

    const disposeFirst = compose().registerSubmitCallback(firstSubmit)
    const disposeSecond = compose().registerSubmitCallback(secondSubmit)

    disposeFirst()
    const receipt = await compose().handleSubmit()

    flush()
    expect(firstSubmit).not.toHaveBeenCalled()

    flush()
    expect(secondSubmit).toHaveBeenCalledTimes(1)

    flush()
    expect(receipt).toEqual({ status: "queued" })

    disposeSecond()
    await compose().handleSubmit()

    flush()
    expect(secondSubmit).toHaveBeenCalledTimes(1)
  })

  it("reports an unavailable composer instead of silently dropping submit", async () => {
    const compose = renderComposeProvider()

    await expect(compose().handleSubmit()).resolves.toMatchObject({
      status: "unavailable",
    })
  })

  it("only lets the current return-focus registration receive focus requests", () => {
    const compose = renderComposeProvider()
    const firstFocus = vi.fn()
    const secondFocus = vi.fn()

    const disposeFirst = compose().registerReturnFocusCallback(firstFocus)
    const disposeSecond = compose().registerReturnFocusCallback(secondFocus)

    disposeFirst()

    compose().focusMainInput()

    flush()
    expect(firstFocus).not.toHaveBeenCalled()

    flush()
    expect(secondFocus).toHaveBeenCalledTimes(1)

    disposeSecond()

    compose().focusMainInput()

    flush()
    expect(secondFocus).toHaveBeenCalledTimes(1)
  })

  it("delivers a pending focusMainInput request once the composer registers on mount", () => {
    const compose = renderComposeProvider()
    const onMountFocus = vi.fn()

    compose().focusMainInput()
    expect(onMountFocus).not.toHaveBeenCalled()

    const dispose = compose().registerReturnFocusCallback(onMountFocus)
    expect(onMountFocus).toHaveBeenCalledTimes(1)

    dispose()
    const laterFocus = vi.fn()
    compose().registerReturnFocusCallback(laterFocus)
    expect(laterFocus).not.toHaveBeenCalled()
  })

  it("invalidates a pending focusMainInput request when navigation scope changes before registration", () => {
    const [scopeKey, setScopeKey] = createSignal('["thread-a",""]')
    promptStorageMock.scopeKey = scopeKey
    const compose = renderComposeProvider()

    compose().focusMainInput()
    setScopeKey('["thread-b",""]')
    flush()

    const unrelatedFocus = vi.fn()
    compose().registerReturnFocusCallback(unrelatedFocus)
    expect(unrelatedFocus).not.toHaveBeenCalled()
  })

  it("clears a pending focusMainInput request when the account changes before registration", () => {
    const [user, setUser] = createSignal<{ uid: string } | null>({
      uid: "user-a",
    })
    const [accountVersion, setAccountVersion] = createSignal(0)
    authMock.user = user
    authMock.accountScopedStateVersion = accountVersion
    const compose = renderComposeProvider()

    compose().focusMainInput()
    setAccountVersion(1)
    setUser({ uid: "user-b" })
    flush()

    const nextAccountFocus = vi.fn()
    compose().registerReturnFocusCallback(nextAccountFocus)
    expect(nextAccountFocus).not.toHaveBeenCalled()
  })

  it("ignores stale before-submit disposers", () => {
    const compose = renderComposeProvider()
    const disposeFirst = compose().registerBeforeSubmitCallback(() => "old")
    const disposeSecond = compose().registerBeforeSubmitCallback(() => "new")

    disposeFirst()

    flush()
    expect(compose().beforeSubmit()).toBe("new")

    disposeSecond()

    flush()
    expect(compose().beforeSubmit()).toBeUndefined()
  })
})

describe("ComposeProvider message editing", () => {
  it("restores the prior draft and attachments when an edit is canceled", () => {
    const compose = renderComposeProvider()
    const image = new File(["image"], "draft.png", { type: "image/png" })
    const document = new File(["document"], "draft.pdf", {
      type: "application/pdf",
    })

    compose().setMessage("unfinished draft")
    flush()

    compose().setImages([image])
    flush()

    compose().setDocuments([document])
    flush()

    compose().beginMessageEdit("pair-1", "original message")
    flush()

    flush()
    expect(compose().editingMessage()).toEqual({
      pairID: "pair-1",
      originalText: "original message",
      agentID: "main",
    })

    flush()
    expect(compose().message()).toBe("original message")

    flush()
    expect(compose().images()).toEqual([])

    flush()
    expect(compose().documents()).toEqual([])

    compose().setMessage("revised message")
    flush()

    compose().cancelMessageEdit()
    flush()

    flush()
    expect(compose().editingMessage()).toBeNull()

    flush()
    expect(compose().message()).toBe("unfinished draft")

    flush()
    expect(compose().images()).toEqual([image])

    flush()
    expect(compose().documents()).toEqual([document])

    flush()
    expect(promptStorageMock.savePrompt).not.toHaveBeenCalledWith(
      "revised message"
    )

    flush()
    expect(promptStorageMock.savePrompt).toHaveBeenLastCalledWith(
      "unfinished draft"
    )
  })

  it("finishes an edit without restoring the previous composer state", () => {
    const compose = renderComposeProvider()

    compose().setMessage("draft")
    flush()

    compose().beginMessageEdit("pair-2", "old text")
    flush()

    compose().setMessage("new text")
    flush()

    compose().finishMessageEdit()
    flush()

    flush()
    expect(compose().editingMessage()).toBeNull()

    flush()
    expect(compose().message()).toBe("new text")
  })

  it("captures the concrete knowledge graph for a shared-message edit", () => {
    const compose = renderComposeProvider()

    compose().beginMessageEdit("pair-shared", "old text", "app_company_owner")
    flush()

    flush()
    expect(compose().editingMessage()).toEqual({
      pairID: "pair-shared",
      originalText: "old text",
      agentID: "main",
      kgID: "app_company_owner",
    })
  })

  it("captures the main knowledge graph sentinel for an edit", () => {
    const compose = renderComposeProvider()

    compose().beginMessageEdit("pair-main", "old text", "")
    flush()

    flush()
    expect(compose().editingMessage()).toEqual({
      pairID: "pair-main",
      originalText: "old text",
      agentID: "main",
      kgID: "",
    })
  })

  it("ignores empty message edit requests", () => {
    const compose = renderComposeProvider()

    compose().beginMessageEdit("pair-3", "   ")
    flush()

    flush()
    expect(compose().editingMessage()).toBeNull()

    flush()
    expect(compose().message()).toBe("")
  })
})

describe("ComposeProvider graph-scoped drafts", () => {
  it("seeds a queued starter only when the real thread draft is empty", async () => {
    promptStorageMock.hydration = { prompt: "", updatedAt: 1, source: "local" }
    queueComposerPrefill("user-a", "main", "Choose a source document")
    const compose = renderComposeProvider()

    await waitFor(() =>
      expect(compose().message()).toBe("Choose a source document")
    )

    flush()
    expect(promptStorageMock.savePrompt).toHaveBeenCalledWith(
      "Choose a source document"
    )
  })

  it("preserves an existing draft and defers the queued starter until an empty destination, consuming it once", async () => {
    promptStorageMock.hydration = {
      prompt: "My unfinished request",
      updatedAt: 1,
      source: "local",
    }
    queueComposerPrefill("user-a", "main", "Template starter")
    const compose = renderComposeProvider()

    await waitFor(() =>
      expect(compose().message()).toBe("My unfinished request")
    )

    flush()
    expect(promptStorageMock.savePrompt).not.toHaveBeenCalledWith(
      "Template starter"
    )

    flush()
    expect(
      sessionStorage.getItem("ditto.pendingComposerPrefill:user-a:main")
    ).toBe("Template starter")

    cleanup()
    flush()
    promptStorageMock.hydration = { prompt: "", updatedAt: 1, source: "local" }
    const emptyDestination = renderComposeProvider()
    await waitFor(() =>
      expect(emptyDestination().message()).toBe("Template starter")
    )

    flush()
    expect(
      promptStorageMock.savePrompt.mock.calls.filter(
        ([prompt]) => prompt === "Template starter"
      )
    ).toHaveLength(1)

    flush()
    expect(
      sessionStorage.getItem("ditto.pendingComposerPrefill:user-a:main")
    ).toBeNull()

    cleanup()
    flush()
    promptStorageMock.hydration = { prompt: "", updatedAt: 1, source: "local" }
    const consumedDestination = renderComposeProvider()
    await waitFor(() => expect(consumedDestination().message()).toBe(""))

    flush()
    expect(
      promptStorageMock.savePrompt.mock.calls.filter(
        ([prompt]) => prompt === "Template starter"
      )
    ).toHaveLength(1)

    flush()
    expect(
      sessionStorage.getItem("ditto.pendingComposerPrefill:user-a:main")
    ).toBeNull()
  })

  it("appends a forwarded message to an existing draft instead of holding it back", async () => {
    promptStorageMock.hydration = {
      prompt: "My unfinished request  ",
      updatedAt: 1,
      source: "local",
    }
    queueComposerPrefill("user-a", "main", "Forwarded message:\n\nHandoff", {
      onBlocked: "append",
    })
    const compose = renderComposeProvider()

    await waitFor(() =>
      expect(compose().message()).toBe(
        "My unfinished request\n\nForwarded message:\n\nHandoff"
      )
    )

    flush()
    expect(promptStorageMock.savePrompt).toHaveBeenCalledWith(
      "My unfinished request\n\nForwarded message:\n\nHandoff"
    )
    expect(
      sessionStorage.getItem("ditto.pendingComposerPrefill:user-a:main")
    ).toBeNull()
  })

  it("seeds a forwarded message as the whole draft when the destination is empty", async () => {
    promptStorageMock.hydration = { prompt: "", updatedAt: 1, source: "local" }
    queueComposerPrefill("user-a", "main", "Forwarded message:\n\nHandoff", {
      onBlocked: "append",
    })
    const compose = renderComposeProvider()

    await waitFor(() =>
      expect(compose().message()).toBe("Forwarded message:\n\nHandoff")
    )
    expect(
      sessionStorage.getItem("ditto.pendingComposerPrefill:user-a:main")
    ).toBeNull()
  })

  it("drops a forward that arrives while the person is typing, so it never resurfaces as a starter", async () => {
    const [hydration, setHydration] = createSignal<
      { prompt: string; updatedAt: number; source: string } | undefined
    >(undefined)
    Object.defineProperty(promptStorageMock, "hydration", {
      configurable: true,
      get: hydration,
    })
    try {
      const compose = renderComposeProvider()
      compose().setMessage("typing right now")
      flush()
      queueComposerPrefill("user-a", "main", "Forwarded message:\n\nOld", {
        onBlocked: "append",
      })
      setHydration({ prompt: "", updatedAt: 1, source: "local" })
      flush()

      expect(compose().message()).toBe("typing right now")
      expect(
        sessionStorage.getItem("ditto.pendingComposerPrefill:user-a:main")
      ).toBeNull()
    } finally {
      Object.defineProperty(promptStorageMock, "hydration", {
        configurable: true,
        writable: true,
        value: undefined,
      })
    }

    cleanup()
    flush()
    promptStorageMock.hydration = { prompt: "", updatedAt: 1, source: "local" }
    const later = renderComposeProvider()
    await waitFor(() => expect(later().message()).toBe(""))
    expect(promptStorageMock.savePrompt).not.toHaveBeenCalledWith(
      "Forwarded message:\n\nOld"
    )
  })

  it("keeps an existing draft and discards a blocked report starter", async () => {
    promptStorageMock.hydration = {
      prompt: "My unfinished request",
      updatedAt: 1,
      source: "local",
    }
    queueComposerPrefill("user-a", "main", "Report starter", {
      onBlocked: "discard",
    })
    const compose = renderComposeProvider()

    await waitFor(() =>
      expect(compose().message()).toBe("My unfinished request")
    )

    flush()
    expect(promptStorageMock.savePrompt).not.toHaveBeenCalledWith(
      "Report starter"
    )

    flush()
    expect(
      sessionStorage.getItem("ditto.pendingComposerPrefill:user-a:main")
    ).toBeNull()

    cleanup()
    flush()
    promptStorageMock.hydration = { prompt: "", updatedAt: 1, source: "local" }
    const emptyDestination = renderComposeProvider()
    await waitFor(() => expect(emptyDestination().message()).toBe(""))

    flush()
    expect(promptStorageMock.savePrompt).not.toHaveBeenCalledWith(
      "Report starter"
    )
  })

  it("uses a report starter once when the destination draft is empty", async () => {
    promptStorageMock.hydration = { prompt: "", updatedAt: 1, source: "local" }
    queueComposerPrefill("user-a", "main", "Report starter", {
      onBlocked: "discard",
    })
    const compose = renderComposeProvider()

    await waitFor(() => expect(compose().message()).toBe("Report starter"))

    flush()
    expect(promptStorageMock.savePrompt).toHaveBeenCalledWith("Report starter")

    flush()
    expect(
      sessionStorage.getItem("ditto.pendingComposerPrefill:user-a:main")
    ).toBeNull()
  })

  it("replaces a same-agent draft when the canonical graph changes", async () => {
    const [scopeKey, setScopeKey] = createSignal('["main",""]')
    promptStorageMock.scopeKey = scopeKey
    promptStorageMock.hydration = {
      prompt: "personal draft",
      updatedAt: 2,
      source: "server",
    }
    const compose = renderComposeProvider()

    await waitFor(() => expect(compose().message()).toBe("personal draft"))

    compose().setMessage("personal unsent text")
    flush()

    promptStorageMock.hydration = {
      prompt: "company draft",
      updatedAt: 3,
      source: "server",
    }
    setScopeKey('["main","app_company_owner"]')

    await waitFor(() => expect(compose().message()).toBe("company draft"))

    flush()
    expect(compose().message()).not.toContain("personal")
  })

  it("clears account A transient state and never restores it in B or A again", async () => {
    const [scopeKey, setScopeKey] = createSignal('[0,"user-a","main",""]')
    const [user, setUser] = createSignal<{ uid: string } | null>({
      uid: "user-a",
    })
    const [accountVersion, setAccountVersion] = createSignal(0)
    promptStorageMock.scopeKey = scopeKey
    authMock.user = user
    authMock.accountScopedStateVersion = accountVersion
    const compose = renderComposeProvider()

    compose().setMessage("A private draft")
    flush()

    compose().setImages([new File(["a"], "a-private.png")])
    flush()

    compose().setDocuments([new File(["a"], "a-private.pdf")])
    flush()

    compose().setAudios([new File(["a"], "a-private.wav")])
    flush()

    compose().setThreadWaiting("main", true, "agent-of-a")
    flush()
    expect(compose().threadAgentId("main")).toBe("agent-of-a")

    compose().setIsWaitingForResponse(true)
    flush()

    compose().beginMessageEdit("pair-a", "A private edit")
    flush()

    promptStorageMock.hydration = {
      prompt: "B draft",
      updatedAt: 4,
      source: "server",
    }
    setUser({ uid: "user-b" })
    setAccountVersion(1)
    setScopeKey('[1,"user-b","main",""]')

    await waitFor(() => expect(compose().message()).toBe("B draft"))

    flush()
    expect(compose().images()).toEqual([])

    flush()
    expect(compose().documents()).toEqual([])

    flush()
    expect(compose().audios()).toEqual([])

    flush()
    expect(compose().editingMessage()).toBeNull()

    flush()
    expect(compose().isWaitingForResponse()).toBe(false)

    flush()
    expect(compose().isThreadWaiting("main")).toBe(false)
    expect(compose().threadAgentId("main")).toBeUndefined()

    compose().setMessage("B private draft")
    flush()

    promptStorageMock.hydration = {
      prompt: "A restored server draft",
      updatedAt: 5,
      source: "server",
    }
    setUser({ uid: "user-a" })
    setAccountVersion(2)
    setScopeKey('[2,"user-a","main",""]')

    await waitFor(() =>
      expect(compose().message()).toBe("A restored server draft")
    )

    flush()
    expect(compose().message()).not.toContain("B private")
  })
})

// ditto-app#2243: every Ditto (graph) has a "main" thread, so a waiting flag
// keyed by the thread id alone lit up another Ditto's Streaming pill and Stop.
describe("ComposeProvider graph-scoped thread waiting", () => {
  const COMPANY = "app_42_owner-uid"

  it("keeps one graph's waiting thread out of another graph", () => {
    const [kgID, setKgID] = createSignal(COMPANY)
    activeGraphMock.kgID = kgID
    const compose = renderComposeProvider()

    // A stream starts on the company Ditto's Main Agent.
    compose().setThreadWaiting("main", true, "main")
    flush()
    expect(compose().isThreadWaiting("main")).toBe(true)
    expect(compose().waitingThreadIds()).toEqual(["main"])
    expect(compose().isAnyThreadWaiting()).toBe(true)

    // Switching to the personal main graph must not show it as streaming.
    setKgID("")
    flush()
    expect(compose().isThreadWaiting("main")).toBe(false)
    expect(compose().waitingThreadIds()).toEqual([])
    expect(compose().isAnyThreadWaiting()).toBe(false)
    expect(compose().threadAgentId("main")).toBeUndefined()
    // The graph-blind fallback still knows something is in flight.
    expect(compose().isAnyThreadWaitingInAnyGraph()).toBe(true)
    // Its own graph still reads it, from anywhere.
    expect(compose().isThreadWaiting("main", COMPANY)).toBe(true)

    // A frame naming its graph lands there, not in the viewed graph.
    compose().setThreadWaiting("main", false, undefined, COMPANY)
    flush()
    expect(compose().isThreadWaiting("main", COMPANY)).toBe(false)
    expect(compose().isAnyThreadWaitingInAnyGraph()).toBe(false)

    setKgID(COMPANY)
    flush()
    expect(compose().isThreadWaiting("main")).toBe(false)
  })

  it("never marks a thread busy under a graph that has not resolved", () => {
    const [ready, setReady] = createSignal(false)
    activeGraphMock.ready = ready
    activeGraphMock.kgID = () => COMPANY
    const compose = renderComposeProvider()

    compose().setThreadWaiting("main", true)
    flush()
    expect(compose().isAnyThreadWaitingInAnyGraph()).toBe(false)
    // An explicit graph still lands while the open one resolves.
    compose().setThreadWaiting("main", true, undefined, COMPANY)
    flush()
    setReady(true)
    flush()
    expect(compose().isThreadWaiting("main")).toBe(true)
    compose().setThreadWaiting("main", false)
    flush()
    expect(compose().isAnyThreadWaitingInAnyGraph()).toBe(false)
  })

  it("does not let the viewed graph clear another graph's flag", () => {
    const [kgID, setKgID] = createSignal("")
    activeGraphMock.kgID = kgID
    const compose = renderComposeProvider()

    compose().setThreadWaiting("main", true, undefined, COMPANY)
    flush()
    // Ditto B (personal main) settles its own idle "main" thread.
    compose().setThreadWaiting("main", false)
    flush()
    setKgID(COMPANY)
    flush()
    expect(compose().isThreadWaiting("main")).toBe(true)
  })
})

describe("ComposeProvider unmounted-composer WebSocket waiting sync", () => {
  afterEach(() => cleanup())

  it("clears per-thread and global waiting on stream.done while SendMessage is unmounted (Settings open)", () => {
    socketMock.enable()
    promptStorageMock.agentId = () => "social"
    const compose = renderComposeProvider()

    compose().setThreadWaiting("social", true, "social", "")
    compose().setIsWaitingForResponse(true)
    flush()
    expect(compose().isThreadWaiting("social", "")).toBe(true)
    expect(compose().isWaitingForResponse()).toBe(true)

    // Settings > Apps unmounts SendMessage; stream.done lands while unmounted.
    socketMock.emit({
      type: "stream.done",
      threadID: "social",
      agentID: "social",
      graphID: "",
    } as ChatSocketEvent)
    flush()

    expect(compose().isThreadWaiting("social", "")).toBe(false)
    expect(compose().isWaitingForResponse()).toBe(false)
  })

  it("clears waiting on terminal queue message and resume.miss while SendMessage is unmounted", () => {
    socketMock.enable()
    promptStorageMock.agentId = () => "social"
    const compose = renderComposeProvider()

    compose().setThreadWaiting("social", true, "social", "")
    compose().setIsWaitingForResponse(true)
    flush()

    socketMock.emit({
      type: "message",
      status: "completed",
      threadID: "social",
      agentID: "social",
      graphID: "",
      messageID: "m-1",
    } as ChatSocketEvent)
    flush()

    expect(compose().isThreadWaiting("social", "")).toBe(false)
    expect(compose().isWaitingForResponse()).toBe(false)

    compose().setThreadWaiting("social", true, "social", "")
    compose().setIsWaitingForResponse(true)
    flush()

    socketMock.emit({
      type: "resume.miss",
      threadID: "social",
      agentID: "social",
      graphID: "",
    } as ChatSocketEvent)
    flush()

    expect(compose().isThreadWaiting("social", "")).toBe(false)
    expect(compose().isWaitingForResponse()).toBe(false)
  })

  it("reconciles waiting threads on user-level sync.required while SendMessage is unmounted", async () => {
    socketMock.enable()
    promptStorageMock.agentId = () => "social"
    llmMock.getStreamStatus.mockResolvedValueOnce({ isStreaming: false })
    const compose = renderComposeProvider()

    compose().setThreadWaiting("social", true, "social", "")
    compose().setIsWaitingForResponse(true)
    flush()

    socketMock.emit({
      type: "sync.required",
      topic: "user:user-a",
    } as ChatSocketEvent)

    await waitFor(() => {
      expect(llmMock.getStreamStatus).toHaveBeenCalledWith("user-a", {
        sessionId: "social",
        kgID: "",
      })
      expect(compose().isThreadWaiting("social", "")).toBe(false)
      expect(compose().isWaitingForResponse()).toBe(false)
    })
  })

  it("defers socket waiting updates while SendMessage is mounted", () => {
    socketMock.enable()
    promptStorageMock.agentId = () => "social"
    const compose = renderComposeProvider()
    const release = compose().registerComposerSocketHandler?.()

    compose().setThreadWaiting("social", true, "social", "")
    flush()

    socketMock.emit({
      type: "stream.done",
      threadID: "social",
      agentID: "social",
      graphID: "",
    } as ChatSocketEvent)
    flush()

    // While SendMessage owns the socket handler, ComposeProvider does not touch it.
    expect(compose().isThreadWaiting("social", "")).toBe(true)

    // Once SendMessage unmounts (for example Settings opens), ComposeProvider resumes.
    release?.()
    socketMock.emit({
      type: "stream.done",
      threadID: "social",
      agentID: "social",
      graphID: "",
    } as ChatSocketEvent)
    flush()

    expect(compose().isThreadWaiting("social", "")).toBe(false)
  })

  it("treats Main as the active server session during an explicit New Thread draft", async () => {
    socketMock.enable()
    promptStorageMock.agentId = () => "__new_thread__:social"
    llmMock.getStreamStatus.mockResolvedValueOnce({ isStreaming: false })
    const compose = renderComposeProvider()

    // 1. Terminal queue message for Main clears Main waiting even with no cached queue.
    compose().setThreadWaiting("main", true, "main", "")
    compose().setIsWaitingForResponse(true)
    flush()

    socketMock.emit({
      type: "message",
      status: "completed",
      threadID: "main",
      agentID: "main",
      graphID: "",
      messageID: "m-main-1",
    } as ChatSocketEvent)
    flush()

    expect(compose().isThreadWaiting("main", "")).toBe(false)
    expect(compose().isWaitingForResponse()).toBe(false)

    // 2. prompt.status for Main resolves against Main, not the local draft ID.
    socketMock.emit({
      type: "prompt.status",
      graphID: "",
      data: {
        isStreaming: true,
        authorUID: "user-a",
        sessionID: "main",
      },
    } as ChatSocketEvent)
    flush()
    expect(compose().isWaitingForResponse()).toBe(true)

    socketMock.emit({
      type: "prompt.status",
      graphID: "",
      data: {
        isStreaming: false,
        authorUID: "user-a",
        sessionID: "main",
      },
    } as ChatSocketEvent)
    flush()
    expect(compose().isWaitingForResponse()).toBe(false)

    // 3. Fallback user-level sync.required queries Main, not __new_thread__:social.
    compose().setIsWaitingForResponse(true)
    flush()
    socketMock.emit({
      type: "sync.required",
      topic: "user:user-a",
    } as ChatSocketEvent)

    await waitFor(() => {
      expect(llmMock.getStreamStatus).toHaveBeenCalledWith("user-a", {
        sessionId: "main",
        kgID: "",
      })
      expect(compose().isWaitingForResponse()).toBe(false)
    })
  })

  it("ignores stale idle-status replies that resolve after the composer remounts", async () => {
    socketMock.enable()
    promptStorageMock.agentId = () => "social"
    let resolveStatus: ((v: { isStreaming: boolean }) => void) | undefined
    llmMock.getStreamStatus.mockImplementationOnce(
      () =>
        new Promise<{ isStreaming: boolean }>((resolve) => {
          resolveStatus = resolve
        })
    )
    const compose = renderComposeProvider()

    compose().setThreadWaiting("social", true, "social", "")
    compose().setIsWaitingForResponse(true)
    flush()

    // sync.required starts getStreamStatus while SendMessage is unmounted.
    socketMock.emit({
      type: "sync.required",
      topic: "user:user-a",
    } as ChatSocketEvent)
    await waitFor(() => expect(resolveStatus).toBeDefined())

    // Composer remounts and submits a new turn before the old check settles.
    const release = compose().registerComposerSocketHandler?.()
    compose().setThreadWaiting("social", true, "social", "")
    compose().setIsWaitingForResponse(true)
    flush()

    resolveStatus!({ isStreaming: false })
    await Promise.resolve()
    await Promise.resolve()
    flush()

    expect(compose().isThreadWaiting("social", "")).toBe(true)
    expect(compose().isWaitingForResponse()).toBe(true)
    release?.()
  })

  it("reconciles remembered Code threads on sync.required based on live active-job status", async () => {
    socketMock.enable()
    const thread = "code-unmounted-sync"
    rememberCodeThread(thread, "job-code-1", "2026-12-11T22:00:00Z")
    promptStorageMock.agentId = () => thread
    const compose = renderComposeProvider()

    compose().setThreadWaiting(thread, true, thread, "")
    compose().setIsWaitingForResponse(true)
    flush()

    // While a Code job is running, sync.required preserves waiting state.
    agentJobsMock.listAgentJobs.mockResolvedValueOnce({
      jobs: [
        {
          id: "job-code-1",
          threadId: thread,
          status: "running",
          createdAt: "2026-12-11T22:00:00Z",
        },
      ],
    })
    socketMock.emit({
      type: "sync.required",
      topic: "user:user-a",
    } as ChatSocketEvent)

    await waitFor(() =>
      expect(agentJobsMock.listAgentJobs).toHaveBeenCalledTimes(1)
    )
    expect(compose().isThreadWaiting(thread, "")).toBe(true)
    expect(compose().isWaitingForResponse()).toBe(true)

    // Once no running or pending job remains, sync.required clears waiting.
    agentJobsMock.listAgentJobs.mockResolvedValue({ jobs: [] })
    socketMock.emit({
      type: "sync.required",
      topic: "user:user-a",
    } as ChatSocketEvent)

    await waitFor(() => {
      expect(compose().isThreadWaiting(thread, "")).toBe(false)
      expect(compose().isWaitingForResponse()).toBe(false)
    })
  })
})
