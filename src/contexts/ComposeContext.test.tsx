import { flush } from "solid-js"
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ComposeProvider, useComposeContext } from "./ComposeContext"
import { queueComposerPrefill } from "@/lib/pendingComposerPrefill"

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

  it("leaves an edit's original attachment draft in its own chat", () => {
    const { compose, setScope } = scopedComposer()
    const original = file("draft.pdf")
    compose().setDocuments([original])
    flush()
    compose().beginMessageEdit("pair-a", "old message")
    flush()
    compose().setDocuments([file("edit.pdf")])
    flush()
    setScope("chat-b")
    flush()
    expect(compose().documents()).toEqual([])
    expect(compose().editingMessage()).toBeNull()
    setScope("chat-a")
    flush()
    expect(compose().documents()).toEqual([original])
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

  it("consumes a queued file after navigation without touching another chat", () => {
    const { compose, setScope } = scopedComposer()
    compose().setImages([file("queued.png")])
    compose().setDocuments([file("queued.pdf")])
    compose().setAudios([file("queued.wav")])
    flush()
    const consume = compose().captureAttachmentConsumption()
    setScope("chat-b")
    flush()
    const b = file("b.pdf")
    compose().setDocuments([b])
    flush()
    consume()
    flush()
    expect(compose().documents()).toEqual([b])
    setScope("chat-a")
    flush()
    expect(compose().images()).toEqual([])
    expect(compose().documents()).toEqual([])
    expect(compose().audios()).toEqual([])
  })

  it("preserves a newer attachment revision when an older queue receipt arrives", () => {
    const { compose, setScope } = scopedComposer()
    const original = file("queued.pdf")
    compose().setImages([file("queued.png")])
    compose().setAudios([file("queued.wav")])
    compose().setDocuments([original])
    flush()
    const consume = compose().captureAttachmentConsumption()
    compose().setDocuments([])
    flush()
    compose().setDocuments([original])
    flush()
    setScope("chat-b")
    flush()
    consume()
    setScope("chat-a")
    flush()
    expect(compose().documents()).toEqual([original])
    expect(compose().images()).toEqual([])
    expect(compose().audios()).toEqual([])
  })

  it("never lets an old account's receipt consume the next account's file draft", () => {
    const [version, setVersion] = createSignal(0)
    authMock.accountScopedStateVersion = version
    const { compose } = scopedComposer()
    const document = file("re-attached.pdf")
    compose().setDocuments([document])
    flush()
    const consume = compose().captureAttachmentConsumption()
    setVersion(1)
    flush()
    compose().setDocuments([document])
    flush()
    consume()
    flush()
    expect(compose().documents()).toEqual([document])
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
