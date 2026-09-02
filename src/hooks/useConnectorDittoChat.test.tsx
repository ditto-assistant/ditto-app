import { renderHook } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, type JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  prompt: vi.fn(),
  fetchDittoAPIOrThrow: vi.fn(),
  toastError: vi.fn(),
  currentUser: { uid: "u1" },
}))

vi.mock("@/api/LLM", () => ({ prompt: mocks.prompt }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mocks.currentUser }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: mocks.fetchDittoAPIOrThrow,
}))
vi.mock("sonner-solid", () => ({ toast: { error: mocks.toastError } }))

import { useConnectorDittoChat } from "./useConnectorDittoChat"

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe("useConnectorDittoChat", () => {
  let queryClient: QueryClient

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    mocks.prompt.mockReset()
    mocks.fetchDittoAPIOrThrow.mockReset()
    mocks.fetchDittoAPIOrThrow.mockResolvedValue({ items: [], nextCursor: "" })
    mocks.toastError.mockReset()
    mocks.currentUser = { uid: "u1" }
  })

  const wrapper = (props: { children: JSX.Element }) => (
    <QueryClientProvider client={queryClient}>
      {props.children}
    </QueryClientProvider>
  )

  it("keeps one in-flight reply attached to its session across remounts", async () => {
    let resolvePrompt: (value: string) => void = () => {}
    mocks.prompt.mockImplementation(
      () => new Promise<string>((resolve) => (resolvePrompt = resolve))
    )
    const [sessionID] = createSignal<string | null>("external:telegram:large")

    const first = renderHook(() => useConnectorDittoChat(sessionID), {
      wrapper,
    })
    first.result.send("what are they talking about?")
    const promptOptions = mocks.prompt.mock.calls[0]?.[0]
    expect(promptOptions.source).toBe("connector_private")
    expect(first.result.isSending()).toBe(true)
    first.cleanup()

    const second = renderHook(() => useConnectorDittoChat(sessionID), {
      wrapper,
    })
    expect(second.result.pendingExchange()?.prompt).toBe(
      "what are they talking about?"
    )
    second.result.send("duplicate")
    expect(mocks.prompt).toHaveBeenCalledTimes(1)

    promptOptions.textCallback("They are discussing ")
    promptOptions.textCallback("emissions.")
    promptOptions.onUsage({
      model: "test/model",
      agentTurns: 2,
      inputTokens: 120,
      outputTokens: 20,
      costCredits: 1,
      billed: true,
      costAvailable: true,
    })
    expect(second.result.pendingExchange()?.response).toBe(
      "They are discussing emissions."
    )
    expect(second.result.pendingExchange()?.tokenUsage?.inputTokens).toBe(120)

    resolvePrompt("They are discussing emissions.")
    await flush()
    await flush()
    expect(second.result.pendingExchange()).toBeNull()
    expect(second.result.isSending()).toBe(false)
  })

  it("keeps concurrent replies isolated between connector sessions", async () => {
    const resolvers = new Map<string, (value: string) => void>()
    mocks.prompt.mockImplementation(
      (options: { sessionId: string }) =>
        new Promise<string>((resolve) => {
          resolvers.set(options.sessionId, resolve)
        })
    )
    const [sessionA] = createSignal<string | null>(
      "external:telegram:session-a"
    )
    const [sessionB] = createSignal<string | null>(
      "external:telegram:session-b"
    )
    const chatA = renderHook(() => useConnectorDittoChat(sessionA), { wrapper })
    const chatB = renderHook(() => useConnectorDittoChat(sessionB), { wrapper })

    chatA.result.send("question for A")
    chatB.result.send("question for B")

    expect(mocks.prompt).toHaveBeenCalledTimes(2)
    expect(chatA.result.pendingExchange()?.prompt).toBe("question for A")
    expect(chatB.result.pendingExchange()?.prompt).toBe("question for B")

    const optionsA = mocks.prompt.mock.calls[0]?.[0]
    const optionsB = mocks.prompt.mock.calls[1]?.[0]
    optionsA.textCallback("answer A")
    optionsB.textCallback("answer B")

    expect(chatA.result.pendingExchange()?.response).toBe("answer A")
    expect(chatB.result.pendingExchange()?.response).toBe("answer B")

    resolvers.get("external:telegram:session-a")?.("answer A")
    await flush()
    await flush()
    expect(chatA.result.pendingExchange()).toBeNull()
    expect(chatB.result.pendingExchange()?.response).toBe("answer B")

    resolvers.get("external:telegram:session-b")?.("answer B")
    await flush()
    await flush()
    expect(chatB.result.pendingExchange()).toBeNull()
  })

  it("isolates the same connector session between authenticated users", async () => {
    const resolvers = new Map<string, (value: string) => void>()
    mocks.prompt.mockImplementation(
      (options: { user: { uid: string } }) =>
        new Promise<string>((resolve) => {
          resolvers.set(options.user.uid, resolve)
        })
    )
    const [sessionID] = createSignal<string | null>(
      "external:telegram:shared-session"
    )
    const chat = renderHook(() => useConnectorDittoChat(sessionID), { wrapper })

    chat.result.send("private question from A")
    const optionsA = mocks.prompt.mock.calls[0]?.[0]
    optionsA.textCallback("private answer A")

    mocks.currentUser = { uid: "u2" }
    expect(chat.result.pendingExchange()).toBeNull()
    chat.result.send("private question from B")
    const optionsB = mocks.prompt.mock.calls[1]?.[0]
    optionsB.textCallback("private answer B")
    expect(chat.result.pendingExchange()?.response).toBe("private answer B")

    mocks.currentUser = { uid: "u1" }
    expect(chat.result.pendingExchange()?.response).toBe("private answer A")
    resolvers.get("u1")?.("private answer A")
    await flush()
    await flush()
    expect(chat.result.pendingExchange()).toBeNull()

    mocks.currentUser = { uid: "u2" }
    expect(chat.result.pendingExchange()?.response).toBe("private answer B")
    resolvers.get("u2")?.("private answer B")
    await flush()
    await flush()
    expect(chat.result.pendingExchange()).toBeNull()
  })

  it("does not restore a stale private draft after the account changes", async () => {
    let rejectPrompt: (error: Error) => void = () => {}
    mocks.prompt.mockImplementation(
      () =>
        new Promise<string>((_resolve, reject) => {
          rejectPrompt = reject
        })
    )
    const onSendError = vi.fn()
    const [sessionID] = createSignal<string | null>(
      "external:telegram:shared-session"
    )
    const chat = renderHook(
      () => useConnectorDittoChat(sessionID, { onSendError }),
      { wrapper }
    )

    chat.result.send("private draft from A")
    mocks.currentUser = { uid: "u2" }
    rejectPrompt(new Error("network failed"))
    await flush()
    await flush()

    expect(onSendError).not.toHaveBeenCalled()
    expect(mocks.toastError).not.toHaveBeenCalled()
    mocks.currentUser = { uid: "u1" }
    expect(chat.result.pendingExchange()).toBeNull()
  })
})
