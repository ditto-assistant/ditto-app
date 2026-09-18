import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ComposeProvider, useComposeContext } from "./ComposeContext"
import { queueComposerPrefill } from "@/lib/pendingComposerPrefill"

const promptStorageMock = vi.hoisted(() => ({
  agentId: (() => "main") as () => string,
  scopeKey: (() => '["main",""]') as () => string,
  promptData: undefined as { prompt?: string } | undefined,
  savePrompt: vi.fn(),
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

vi.mock("@/hooks/usePromptStorage", () => ({
  usePromptStorage: () => ({
    agentId: () => promptStorageMock.agentId(),
    scopeKey: () => promptStorageMock.scopeKey(),
    get promptData() {
      return promptStorageMock.promptData
    },
    savePrompt: promptStorageMock.savePrompt,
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
  promptStorageMock.promptData = undefined
  promptStorageMock.savePrompt.mockClear()
  authMock.user = () => ({ uid: "user-a" })
  authMock.accountScopedStateVersion = () => 0
})

afterEach(() => {
  cleanup()
})

describe("ComposeProvider callback registration", () => {
  it("only lets the current submit registration handle submit", () => {
    const compose = renderComposeProvider()
    const firstSubmit = vi.fn()
    const secondSubmit = vi.fn()

    const disposeFirst = compose().registerSubmitCallback(firstSubmit)
    const disposeSecond = compose().registerSubmitCallback(secondSubmit)

    disposeFirst()
    compose().handleSubmit()

    expect(firstSubmit).not.toHaveBeenCalled()
    expect(secondSubmit).toHaveBeenCalledTimes(1)

    disposeSecond()
    compose().handleSubmit()

    expect(secondSubmit).toHaveBeenCalledTimes(1)
  })

  it("only lets the current return-focus registration receive focus requests", () => {
    const compose = renderComposeProvider()
    const firstFocus = vi.fn()
    const secondFocus = vi.fn()

    const disposeFirst = compose().registerReturnFocusCallback(firstFocus)
    const disposeSecond = compose().registerReturnFocusCallback(secondFocus)

    disposeFirst()
    compose().focusMainInput()

    expect(firstFocus).not.toHaveBeenCalled()
    expect(secondFocus).toHaveBeenCalledTimes(1)

    disposeSecond()
    compose().focusMainInput()

    expect(secondFocus).toHaveBeenCalledTimes(1)
  })

  it("ignores stale before-submit disposers", () => {
    const compose = renderComposeProvider()
    const disposeFirst = compose().registerBeforeSubmitCallback(() => "old")
    const disposeSecond = compose().registerBeforeSubmitCallback(() => "new")

    disposeFirst()

    expect(compose().beforeSubmit()).toBe("new")

    disposeSecond()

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
    compose().setImages([image])
    compose().setDocuments([document])

    compose().beginMessageEdit("pair-1", "original message")

    expect(compose().editingMessage()).toEqual({
      pairID: "pair-1",
      originalText: "original message",
      agentID: "main",
    })
    expect(compose().message()).toBe("original message")
    expect(compose().images()).toEqual([])
    expect(compose().documents()).toEqual([])

    compose().setMessage("revised message")
    compose().cancelMessageEdit()

    expect(compose().editingMessage()).toBeNull()
    expect(compose().message()).toBe("unfinished draft")
    expect(compose().images()).toEqual([image])
    expect(compose().documents()).toEqual([document])
    expect(promptStorageMock.savePrompt).not.toHaveBeenCalledWith(
      "revised message"
    )
    expect(promptStorageMock.savePrompt).toHaveBeenLastCalledWith(
      "unfinished draft"
    )
  })

  it("finishes an edit without restoring the previous composer state", () => {
    const compose = renderComposeProvider()

    compose().setMessage("draft")
    compose().beginMessageEdit("pair-2", "old text")
    compose().setMessage("new text")
    compose().finishMessageEdit()

    expect(compose().editingMessage()).toBeNull()
    expect(compose().message()).toBe("new text")
  })

  it("captures the concrete knowledge graph for a shared-message edit", () => {
    const compose = renderComposeProvider()

    compose().beginMessageEdit("pair-shared", "old text", "app_company_owner")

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

    expect(compose().editingMessage()).toBeNull()
    expect(compose().message()).toBe("")
  })
})

describe("ComposeProvider per-thread waiting state", () => {
  it("clears every per-thread waiting flag at once", () => {
    const compose = renderComposeProvider()

    compose().setThreadWaiting("main", true)
    compose().setThreadWaiting("agent-2", true)
    expect(compose().isThreadWaiting("main")).toBe(true)
    expect(compose().isThreadWaiting("agent-2")).toBe(true)
    expect(compose().isAnyThreadWaiting()).toBe(true)

    compose().clearAllThreadWaiting()

    expect(compose().isThreadWaiting("main")).toBe(false)
    expect(compose().isThreadWaiting("agent-2")).toBe(false)
    expect(compose().isAnyThreadWaiting()).toBe(false)
  })

  it("leaves threads that were never waiting untouched", () => {
    const compose = renderComposeProvider()

    compose().clearAllThreadWaiting()

    expect(compose().isThreadWaiting("main")).toBe(false)
    expect(compose().isAnyThreadWaiting()).toBe(false)
  })
})

describe("ComposeProvider graph-scoped drafts", () => {
  it("seeds a queued starter only when the real thread draft is empty", async () => {
    promptStorageMock.promptData = { prompt: "" }
    queueComposerPrefill("user-a", "main", "Choose a source document")
    const compose = renderComposeProvider()

    await waitFor(() =>
      expect(compose().message()).toBe("Choose a source document")
    )
    expect(promptStorageMock.savePrompt).toHaveBeenCalledWith(
      "Choose a source document"
    )
  })

  it("preserves an existing draft and consumes the queued starter", async () => {
    promptStorageMock.promptData = { prompt: "My unfinished request" }
    queueComposerPrefill("user-a", "main", "Template starter")
    const compose = renderComposeProvider()

    await waitFor(() =>
      expect(compose().message()).toBe("My unfinished request")
    )
    expect(promptStorageMock.savePrompt).not.toHaveBeenCalledWith(
      "Template starter"
    )

    cleanup()
    promptStorageMock.promptData = { prompt: "" }
    const remounted = renderComposeProvider()
    await waitFor(() => expect(remounted().message()).toBe(""))
  })

  it("replaces a same-agent draft when the canonical graph changes", async () => {
    const [scopeKey, setScopeKey] = createSignal('["main",""]')
    promptStorageMock.scopeKey = scopeKey
    promptStorageMock.promptData = { prompt: "personal draft" }
    const compose = renderComposeProvider()

    await waitFor(() => expect(compose().message()).toBe("personal draft"))
    compose().setMessage("personal unsent text")

    promptStorageMock.promptData = { prompt: "company draft" }
    setScopeKey('["main","app_company_owner"]')

    await waitFor(() => expect(compose().message()).toBe("company draft"))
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
    compose().setImages([new File(["a"], "a-private.png")])
    compose().setDocuments([new File(["a"], "a-private.pdf")])
    compose().setAudios([new File(["a"], "a-private.wav")])
    compose().setThreadWaiting("main", true)
    compose().setIsWaitingForResponse(true)
    compose().beginMessageEdit("pair-a", "A private edit")

    promptStorageMock.promptData = { prompt: "B draft" }
    setUser({ uid: "user-b" })
    setAccountVersion(1)
    setScopeKey('[1,"user-b","main",""]')

    await waitFor(() => expect(compose().message()).toBe("B draft"))
    expect(compose().images()).toEqual([])
    expect(compose().documents()).toEqual([])
    expect(compose().audios()).toEqual([])
    expect(compose().editingMessage()).toBeNull()
    expect(compose().isWaitingForResponse()).toBe(false)
    expect(compose().isThreadWaiting("main")).toBe(false)

    compose().setMessage("B private draft")
    promptStorageMock.promptData = { prompt: "A restored server draft" }
    setUser({ uid: "user-a" })
    setAccountVersion(2)
    setScopeKey('[2,"user-a","main",""]')

    await waitFor(() =>
      expect(compose().message()).toBe("A restored server draft")
    )
    expect(compose().message()).not.toContain("B private")
  })
})
