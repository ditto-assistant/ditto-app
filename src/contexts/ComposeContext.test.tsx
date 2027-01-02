import { flush } from "solid-js"
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { ChatSocketClient, ChatSocketEvent } from "@/api/chatSocket"
import type { Session } from "@/api/sessions"
import { rememberCodeThread } from "@/lib/codeThreads"
import {
  createOptimisticAgentId,
  getResolvedOptimisticSession,
  registerOptimisticAgentCreation,
} from "@/lib/optimisticAgentCreation"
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

const attachmentSurface = vi.hoisted(() => ({
  temporary: (() => false) as () => boolean,
  chatID: (() => null) as () => string | null,
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => (attachmentSurface.temporary() ? "temporary" : "chat"),
}))
vi.mock("@/lib/temporaryChats", () => ({
  activeTemporaryChatID: () => attachmentSurface.chatID(),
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
  attachmentSurface.temporary = () => false
  attachmentSurface.chatID = () => null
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

const sentEdit = (message: string, documents: File[] = []) => ({
  message,
  images: [],
  documents,
  audios: [],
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

  it("puts an edit that can't be sent after the draft set aside for it", () => {
    const compose = renderComposeProvider()
    const added = new File(["image"], "added.png", { type: "image/png" })
    compose().setMessage("draft")
    flush()
    compose().beginMessageEdit("pair-2", "old text")
    flush()
    compose().setMessage("new text")
    compose().setImages([added])
    flush()

    compose().finishMessageEdit(compose().editingMessage()!, sentEdit(""))?.()
    flush()
    expect(compose().editingMessage()).toBeNull()
    expect(compose().message()).toBe("draft\n\nnew text")
    expect(compose().images()).toEqual([added])
  })

  it("brings the draft, its files and its reply back after an edit is sent", () => {
    const compose = renderComposeProvider()
    const image = new File(["image"], "draft.png", { type: "image/png" })
    const document = new File(["document"], "draft.pdf")
    const audio = new File(["audio"], "draft.wav")
    const reply = { pairID: "pair-1", role: "user" as const, preview: "hello" }
    compose().beginMessageReply(reply)
    compose().setMessage("draft")
    compose().setImages([image])
    compose().setDocuments([document])
    compose().setAudios([audio])
    flush()

    compose().beginMessageEdit("pair-2", "old text")
    flush()
    compose().setMessage("new text")
    flush()

    const restore = compose().finishMessageEdit(
      compose().editingMessage()!,
      sentEdit("new text")
    )
    flush()
    expect(compose().editingMessage()).toBeNull()
    expect(compose().message()).toBe("new text")

    compose().setMessage("")
    restore?.()
    flush()
    expect(compose().message()).toBe("draft")
    expect(compose().images()).toEqual([image])
    expect(compose().documents()).toEqual([document])
    expect(compose().audios()).toEqual([audio])
    expect(compose().replyingTo()).toEqual(reply)
    expect(promptStorageMock.savePrompt).toHaveBeenLastCalledWith(
      "draft",
      expect.objectContaining({ replyTo: expect.anything() })
    )
  })

  it("keeps text typed while the edit was being sent, after the draft", () => {
    const compose = renderComposeProvider()
    compose().setMessage("draft")
    flush()
    compose().beginMessageEdit("pair-2", "old text")
    flush()
    const restore = compose().finishMessageEdit(
      compose().editingMessage()!,
      sentEdit("old text")
    )
    compose().setMessage("typed since")
    restore?.()
    flush()
    expect(compose().message()).toBe("draft\n\ntyped since")
  })

  it("does not bring the sent text or files back with what was added since", () => {
    const compose = renderComposeProvider()
    const sentFile = new File(["sent"], "sent.pdf")
    const newFile = new File(["new"], "new.pdf")
    compose().setMessage("draft")
    flush()
    compose().beginMessageEdit("pair-2", "old text")
    flush()
    compose().setMessage("new text and more")
    compose().setDocuments([sentFile, newFile])
    flush()
    compose().finishMessageEdit(
      compose().editingMessage()!,
      sentEdit("new text", [sentFile])
    )?.()
    flush()
    expect(compose().message()).toBe("draft\n\nand more")
    expect(compose().documents()).toEqual([newFile])
  })

  it("has nothing to bring back when there was no draft", () => {
    const compose = renderComposeProvider()
    compose().beginMessageEdit("pair-2", "old text")
    flush()
    expect(
      compose().finishMessageEdit(
        compose().editingMessage()!,
        sentEdit("old text")
      )
    ).toBeNull()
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
describe("ComposeProvider attachment draft ownership", () => {
  const file = (name: string) => new File([name], name)
  const scopedComposer = () => {
    const [scope, setScope] = createSignal("chat-a")
    promptStorageMock.scopeKey = scope
    return { compose: renderComposeProvider(), setScope }
  }

  it("keeps all attachment kinds in their own chat or graph and restores them on return", () => {
    const { compose, setScope } = scopedComposer()
    const image = file("a.png")
    const document = file("a.pdf")
    const audio = file("a.wav")
    compose().setImages([image, "data:image/png;base64,owned"])
    compose().setDocuments([document])
    compose().setAudios([audio])
    flush()
    setScope("chat-b")
    flush()
    expect(compose().images()).toEqual([])
    expect(compose().documents()).toEqual([])
    expect(compose().audios()).toEqual([])
    const b = file("b.md")
    compose().setDocuments([b])
    flush()
    setScope("graph-b:chat-a")
    flush()
    expect(compose().documents()).toEqual([])
    setScope("chat-a")
    flush()
    expect(compose().images()).toEqual([image, "data:image/png;base64,owned"])
    expect(compose().documents()).toEqual([document])
    expect(compose().audios()).toEqual([audio])
    setScope("chat-b")
    flush()
    expect(compose().documents()).toEqual([b])
  })

  it("keeps an unsent edit, and the draft behind it, with its own chat", () => {
    const { compose, setScope } = scopedComposer()
    const original = file("draft.pdf")
    const added = file("edit.pdf")
    compose().setMessage("half a thought")
    compose().setDocuments([original])
    flush()
    compose().beginMessageEdit("pair-a", "old message")
    flush()
    const edit = compose().editingMessage()!
    compose().setMessage("new message")
    compose().setDocuments([added])
    flush()
    promptStorageMock.savePrompt.mockClear()

    setScope("chat-b")
    flush()
    expect(compose().message()).toBe("")
    expect(compose().documents()).toEqual([])
    expect(compose().editingMessage()).toBeNull()
    expect(compose().keepsMessageEdit(edit, "new message")).toBe(true)
    expect(compose().keepsMessageEdit(edit, "other")).toBe(false)

    setScope("chat-a")
    flush()
    expect(compose().editingMessage()).toBe(edit)
    expect(compose().message()).toBe("new message")
    expect(compose().documents()).toEqual([added])
    expect(promptStorageMock.savePrompt).not.toHaveBeenCalled()

    compose().cancelMessageEdit()
    flush()
    expect(compose().message()).toBe("half a thought")
    expect(compose().documents()).toEqual([original])

    setScope("chat-b")
    flush()
    setScope("chat-a")
    flush()
    expect(compose().editingMessage()).toBeNull()
  })

  it("keeps the edit over the chat's saved draft, which cancel brings back", () => {
    const { compose, setScope } = scopedComposer()
    compose().setMessage("half a thought")
    flush()
    compose().beginMessageEdit("pair-a", "old message")
    flush()
    compose().setMessage("new message")
    flush()
    setScope("chat-b")
    flush()
    promptStorageMock.hydration = {
      prompt: "half a thought",
      updatedAt: 3,
      source: "local",
    }
    setScope("chat-a")
    flush()
    expect(compose().message()).toBe("new message")
    compose().cancelMessageEdit()
    flush()
    expect(compose().message()).toBe("half a thought")
  })

  it("ends an edit sent from its chat without touching the chat now open", () => {
    const { compose, setScope } = scopedComposer()
    compose().beginMessageEdit("pair-a", "old message")
    flush()
    const sent = compose().editingMessage()!
    setScope("chat-b")
    flush()
    compose().beginMessageEdit("pair-b", "another message")
    flush()

    expect(
      compose().finishMessageEdit(sent, sentEdit("old message"))
    ).toBeNull()
    flush()
    expect(compose().editingMessage()?.pairID).toBe("pair-b")
    expect(compose().message()).toBe("another message")

    setScope("chat-a")
    flush()
    expect(compose().editingMessage()).toBeNull()
  })

  it("keeps a document that finishes validating after its edit's chat was left", () => {
    const { compose, setScope } = scopedComposer()
    compose().beginMessageEdit("pair-a", "old message")
    flush()
    const attach = compose().captureDocumentAttachmentTarget()
    setScope("chat-b")
    flush()
    const late = file("late.pdf")
    attach([late])
    flush()
    expect(compose().documents()).toEqual([])
    setScope("chat-a")
    flush()
    expect(compose().documents()).toEqual([late])
  })

  it.each(["before", "after"])(
    "keeps a document checked %s its edit was sent from another chat",
    (when) => {
      const { compose, setScope } = scopedComposer()
      const sentFile = file("sent.pdf")
      const late = file("late.pdf")
      compose().beginMessageEdit("pair-a", "old message")
      flush()
      compose().setDocuments([sentFile])
      flush()
      const edit = compose().editingMessage()!
      const attach = compose().captureDocumentAttachmentTarget()
      setScope("chat-b")
      flush()
      if (when === "before") attach([late])
      compose().finishMessageEdit(edit, sentEdit("old message", [sentFile]))
      if (when === "after") attach([late])
      flush()
      expect(compose().documents()).toEqual([])
      setScope("chat-a")
      flush()
      expect(compose().editingMessage()).toBeNull()
      expect(compose().documents()).toEqual([late])
    }
  )

  it("brings an edit back after a temporary chat", () => {
    const [temporary, setTemporary] = createSignal(false)
    attachmentSurface.temporary = temporary
    const { compose } = scopedComposer()
    compose().setMessage("half a thought")
    flush()
    compose().beginMessageEdit("pair-a", "old message")
    flush()
    setTemporary(true)
    flush()
    expect(compose().editingMessage()).toBeNull()
    expect(compose().message()).toBe("half a thought")
    setTemporary(false)
    flush()
    expect(compose().message()).toBe("old message")
    compose().cancelMessageEdit()
    flush()
    expect(compose().message()).toBe("half a thought")
  })

  it("puts text forwarded to a chat with an open edit in the draft behind it", () => {
    const { compose, setScope } = scopedComposer()
    promptStorageMock.hydration = {
      prompt: "",
      updatedAt: 0,
      source: "none",
    }
    compose().setMessage("half a thought")
    flush()
    compose().beginMessageEdit("pair-a", "old message")
    flush()
    setScope("chat-b")
    flush()
    queueComposerPrefill("user-a", "main", "forwarded", {
      onBlocked: "append",
    })
    setScope("chat-a")
    flush()
    expect(compose().message()).toBe("old message")
    compose().cancelMessageEdit()
    flush()
    expect(compose().message()).toBe("half a thought\n\nforwarded")
  })

  it("hides saved files while the destination graph is still resolving", () => {
    const [ready, setReady] = createSignal(true)
    activeGraphMock.ready = ready
    const { compose } = scopedComposer()
    const original = file("personal.pdf")
    compose().setDocuments([original])
    flush()
    setReady(false)
    flush()
    expect(compose().documents()).toEqual([])
    setReady(true)
    flush()
    expect(compose().documents()).toEqual([original])
  })

  it("drops temporary chips on New and restores the destination saved chat's own draft", () => {
    const [temporary, setTemporary] = createSignal(false)
    const [chatID, setChatID] = createSignal<string | null>("temp-a")
    attachmentSurface.temporary = temporary
    attachmentSurface.chatID = chatID
    const { compose, setScope } = scopedComposer()
    const saved = file("saved.pdf")
    compose().setDocuments([saved])
    flush()
    setTemporary(true)
    flush()
    expect(compose().documents()).toEqual([])
    compose().setDocuments([file("temp.md")])
    flush()
    setChatID(null)
    flush()
    expect(compose().documents()).toEqual([])
    compose().setImages([file("empty-state.png")])
    flush()
    setChatID("temp-b")
    flush()
    expect(compose().images()).toEqual([])
    setScope("chat-b")
    setTemporary(false)
    flush()
    expect(compose().documents()).toEqual([])
    setScope("chat-a")
    flush()
    expect(compose().documents()).toEqual([saved])
  })

  it("forgets cached files on account lifecycle changes, including while temporary", () => {
    const [version, setVersion] = createSignal(0)
    authMock.accountScopedStateVersion = version
    const [temporary, setTemporary] = createSignal(false)
    attachmentSurface.temporary = temporary
    const { compose, setScope } = scopedComposer()
    compose().setDocuments([file("private.pdf")])
    flush()
    setScope("chat-b")
    flush()
    setTemporary(true)
    flush()
    setVersion(1)
    flush()
    setTemporary(false)
    setScope("chat-a")
    flush()
    expect(compose().documents()).toEqual([])
  })

  it("keeps files with a new agent when its real id replaces the pending one", async () => {
    const { compose, setScope } = scopedComposer()
    const pendingID = createOptimisticAgentId()
    const keyFor = (id: string) => JSON.stringify([0, "user-1", id, ""])
    const creation = Promise.resolve({ id: "agent-real" } as Session)
    registerOptimisticAgentCreation(pendingID, creation)
    setScope(keyFor(pendingID))
    flush()
    const document = file("brief.pdf")
    compose().setDocuments([document])
    flush()
    await creation
    await vi.waitFor(() =>
      expect(getResolvedOptimisticSession(pendingID)?.id).toBe("agent-real")
    )
    setScope("chat-b")
    flush()
    expect(compose().documents()).toEqual([])
    setScope(keyFor("agent-real"))
    flush()
    expect(compose().documents()).toEqual([document])
  })

  it("keeps files picked while the Space was still loading", () => {
    const [ready, setReady] = createSignal(false)
    activeGraphMock.ready = ready
    const { compose } = scopedComposer()
    const early = file("early.pdf")
    compose().setDocuments([early])
    flush()
    setReady(true)
    flush()
    expect(compose().documents()).toEqual([early])
  })

  it.each(["thread", "graph"])(
    "keeps a document validated after a %s switch with its original draft",
    (destination) => {
      const { compose, setScope } = scopedComposer()
      const append = compose().captureDocumentAttachmentTarget()
      setScope(destination)
      flush()
      const current = file("current.pdf")
      compose().setDocuments([current])
      flush()
      const validated = file("validated.docx")
      append([validated])
      flush()
      expect(compose().documents()).toEqual([current])
      setScope("chat-a")
      flush()
      expect(compose().documents()).toEqual([validated])
    }
  )

  it("adds a pending ordinary document to the draft kept behind an edit", () => {
    const { compose } = scopedComposer()
    const append = compose().captureDocumentAttachmentTarget()
    compose().beginMessageEdit("pair-a", "original message")
    flush()
    const validated = file("validated.docx")
    append([validated])
    flush()
    expect(compose().documents()).toEqual([])
    compose().cancelMessageEdit()
    flush()
    expect(compose().documents()).toEqual([validated])
  })

  it("does not attach a document from a canceled edit to a later edit of the same message", () => {
    const { compose } = scopedComposer()
    compose().beginMessageEdit("pair-a", "original message")
    flush()
    const append = compose().captureDocumentAttachmentTarget()
    compose().cancelMessageEdit()
    flush()
    compose().beginMessageEdit("pair-a", "original message")
    flush()
    append([file("old-edit.docx")])
    flush()
    expect(compose().documents()).toEqual([])
  })

  it("drops delayed temporary documents after departure even when the same chat reopens", () => {
    const [temporary, setTemporary] = createSignal(true)
    attachmentSurface.temporary = temporary
    const { compose } = scopedComposer()
    const append = compose().captureDocumentAttachmentTarget()
    setTemporary(false)
    flush()
    setTemporary(true)
    flush()
    append([file("departed.docx")])
    flush()
    expect(compose().documents()).toEqual([])
  })

  it("never restores a validated document across account lifecycle changes", () => {
    const [version, setVersion] = createSignal(0)
    authMock.accountScopedStateVersion = version
    const { compose } = scopedComposer()
    const append = compose().captureDocumentAttachmentTarget()
    setVersion(1)
    flush()
    append([file("private.docx")])
    flush()
    expect(compose().documents()).toEqual([])
  })

  it("waits for every concurrent document validation and settles each once", () => {
    const { compose } = scopedComposer()
    const first = compose().beginDocumentValidation()
    const second = compose().beginDocumentValidation()
    flush()
    expect(compose().isValidatingDocuments()).toBe(true)
    first()
    first()
    flush()
    expect(compose().isValidatingDocuments()).toBe(true)
    second()
    flush()
    expect(compose().isValidatingDocuments()).toBe(false)
  })

  it("only waits for validations owned by the active chat", () => {
    const { compose, setScope } = scopedComposer()
    const finishA = compose().beginDocumentValidation()
    flush()
    setScope("chat-b")
    flush()
    expect(compose().isValidatingDocuments()).toBe(false)
    const finishB = compose().beginDocumentValidation()
    finishA()
    flush()
    expect(compose().isValidatingDocuments()).toBe(true)
    setScope("chat-a")
    flush()
    expect(compose().isValidatingDocuments()).toBe(false)
    finishB()
  })

  it("keeps validation ownership separate for an edit and the draft behind it", () => {
    const { compose } = scopedComposer()
    const finishDraft = compose().beginDocumentValidation()
    compose().beginMessageEdit("pair-a", "original message")
    flush()
    expect(compose().isValidatingDocuments()).toBe(false)
    const finishEdit = compose().beginDocumentValidation()
    flush()
    expect(compose().isValidatingDocuments()).toBe(true)
    compose().cancelMessageEdit()
    flush()
    expect(compose().isValidatingDocuments()).toBe(true)
    finishDraft()
    flush()
    expect(compose().isValidatingDocuments()).toBe(false)
    finishEdit()
  })

  it("does not let an old validation settlement clear a new account's wait", () => {
    const [version, setVersion] = createSignal(0)
    authMock.accountScopedStateVersion = version
    const { compose } = scopedComposer()
    const finishOld = compose().beginDocumentValidation()
    setVersion(1)
    flush()
    expect(compose().isValidatingDocuments()).toBe(false)
    const finishNew = compose().beginDocumentValidation()
    finishOld()
    flush()
    expect(compose().isValidatingDocuments()).toBe(true)
    finishNew()
    flush()
    expect(compose().isValidatingDocuments()).toBe(false)
  })

  it("does not revive a departed Temporary Chat's pending validation", () => {
    const [temporary, setTemporary] = createSignal(true)
    attachmentSurface.temporary = temporary
    const { compose } = scopedComposer()
    const finishOld = compose().beginDocumentValidation()
    setTemporary(false)
    flush()
    setTemporary(true)
    flush()
    expect(compose().isValidatingDocuments()).toBe(false)
    const finishNew = compose().beginDocumentValidation()
    finishOld()
    flush()
    expect(compose().isValidatingDocuments()).toBe(true)
    finishNew()
    flush()
    expect(compose().isValidatingDocuments()).toBe(false)
  })
})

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
