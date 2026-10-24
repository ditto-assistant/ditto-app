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
})

afterEach(() => {
  cleanup()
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

    expect(firstSubmit).not.toHaveBeenCalled()
    expect(secondSubmit).toHaveBeenCalledTimes(1)
    expect(receipt).toEqual({ status: "queued" })

    disposeSecond()
    await compose().handleSubmit()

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

describe("ComposeProvider graph-scoped drafts", () => {
  it("seeds a queued starter only when the real thread draft is empty", async () => {
    promptStorageMock.hydration = { prompt: "", updatedAt: 1, source: "local" }
    queueComposerPrefill("user-a", "main", "Choose a source document")
    const compose = renderComposeProvider()

    await waitFor(() =>
      expect(compose().message()).toBe("Choose a source document")
    )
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
    expect(promptStorageMock.savePrompt).not.toHaveBeenCalledWith(
      "Template starter"
    )

    expect(
      sessionStorage.getItem("ditto.pendingComposerPrefill:user-a:main")
    ).toBe("Template starter")

    cleanup()
    promptStorageMock.hydration = { prompt: "", updatedAt: 1, source: "local" }
    const emptyDestination = renderComposeProvider()
    await waitFor(() =>
      expect(emptyDestination().message()).toBe("Template starter")
    )
    expect(
      promptStorageMock.savePrompt.mock.calls.filter(
        ([prompt]) => prompt === "Template starter"
      )
    ).toHaveLength(1)
    expect(
      sessionStorage.getItem("ditto.pendingComposerPrefill:user-a:main")
    ).toBeNull()

    cleanup()
    promptStorageMock.hydration = { prompt: "", updatedAt: 1, source: "local" }
    const consumedDestination = renderComposeProvider()
    await waitFor(() => expect(consumedDestination().message()).toBe(""))
    expect(
      promptStorageMock.savePrompt.mock.calls.filter(
        ([prompt]) => prompt === "Template starter"
      )
    ).toHaveLength(1)
    expect(
      sessionStorage.getItem("ditto.pendingComposerPrefill:user-a:main")
    ).toBeNull()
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
    expect(promptStorageMock.savePrompt).not.toHaveBeenCalledWith(
      "Report starter"
    )
    expect(
      sessionStorage.getItem("ditto.pendingComposerPrefill:user-a:main")
    ).toBeNull()

    cleanup()
    promptStorageMock.hydration = { prompt: "", updatedAt: 1, source: "local" }
    const emptyDestination = renderComposeProvider()
    await waitFor(() => expect(emptyDestination().message()).toBe(""))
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
    expect(promptStorageMock.savePrompt).toHaveBeenCalledWith("Report starter")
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

    promptStorageMock.hydration = {
      prompt: "company draft",
      updatedAt: 3,
      source: "server",
    }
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

    promptStorageMock.hydration = {
      prompt: "B draft",
      updatedAt: 4,
      source: "server",
    }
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
    expect(compose().message()).not.toContain("B private")
  })
})
