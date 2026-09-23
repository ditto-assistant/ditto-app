import { renderHook } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, type JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  prompt: vi.fn(),
  uploadPromptAttachments: vi.fn(),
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
vi.mock("@/lib/promptAttachments", () => ({
  uploadPromptAttachments: mocks.uploadPromptAttachments,
}))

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
    mocks.uploadPromptAttachments.mockReset()
    mocks.uploadPromptAttachments.mockResolvedValue([])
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

  // "Ask Ditto privately" is usually asking about something IN the chat, so it
  // takes attachments: they are uploaded first, then ride the same prompt.
  it("uploads attachments and sends them with the private ask", async () => {
    mocks.prompt.mockResolvedValue("")
    mocks.uploadPromptAttachments.mockResolvedValue([
      { type: "image", content: "https://cdn.example/shot.png" },
    ])
    const [sessionID] = createSignal<string | null>("external:telegram:files")
    const file = new File(["bytes"], "shot.png", { type: "image/png" })

    const chat = renderHook(() => useConnectorDittoChat(sessionID), { wrapper })
    chat.result.send("what is this?", [file])

    // Nothing is streamed until the upload resolves.
    expect(mocks.prompt).not.toHaveBeenCalled()
    expect(chat.result.isSending()).toBe(true)
    await flush()

    expect(mocks.uploadPromptAttachments).toHaveBeenCalledWith(
      [file],
      expect.objectContaining({ user: mocks.currentUser })
    )
    expect(mocks.prompt.mock.calls[0]?.[0].input).toEqual([
      { type: "text", content: "what is this?" },
      { type: "image", content: "https://cdn.example/shot.png" },
    ])
  })

  it("sends an attachment-only ask, and labels the pending card", async () => {
    let resolvePrompt: (value: string) => void = () => {}
    mocks.prompt.mockImplementation(
      () => new Promise<string>((resolve) => (resolvePrompt = resolve))
    )
    mocks.uploadPromptAttachments.mockResolvedValue([
      { type: "image", content: "https://cdn.example/chart.png" },
    ])
    const [sessionID] = createSignal<string | null>("external:telegram:only")

    const chat = renderHook(() => useConnectorDittoChat(sessionID), { wrapper })
    chat.result.send("", [
      new File(["bytes"], "chart.png", { type: "image/png" }),
    ])
    expect(chat.result.pendingExchange()?.prompt).toBe("1 attachment")
    await flush()

    expect(mocks.prompt.mock.calls[0]?.[0].input).toEqual([
      { type: "image", content: "https://cdn.example/chart.png" },
    ])
    resolvePrompt("")
    await flush()
  })

  it("does nothing when there is neither text nor a file", () => {
    const [sessionID] = createSignal<string | null>("external:telegram:empty")
    const chat = renderHook(() => useConnectorDittoChat(sessionID), { wrapper })

    chat.result.send("   ")
    expect(mocks.prompt).not.toHaveBeenCalled()
    expect(mocks.uploadPromptAttachments).not.toHaveBeenCalled()
    expect(chat.result.isSending()).toBe(false)
  })
  it("settles a live empty answer without leaving an optimistic thinking row", async () => {
    let finish: (value: string) => void = () => {}
    mocks.prompt.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          finish = resolve
        })
    )
    const [id] = createSignal<string | null>("external:empty-terminal")
    const chat = renderHook(() => useConnectorDittoChat(id), { wrapper })
    chat.result.send("Please answer")
    const rowID = chat.result.pendingExchange()?.id
    finish("")
    await flush()
    expect(chat.result.isSending()).toBe(false)
    expect(chat.result.pendingExchange()).toBeNull()
    expect(chat.result.exchanges()).toEqual([
      expect.objectContaining({
        id: rowID,
        prompt: "Please answer",
        response: "",
        pending: false,
        outcome: "empty",
      }),
    ])
  })

  it("retains a completed reply when history refresh fails without restoring its prompt", async () => {
    mocks.prompt.mockResolvedValue("A useful final answer")
    vi.spyOn(queryClient, "invalidateQueries").mockRejectedValue(
      new Error("history unavailable")
    )
    const onSendError = vi.fn()
    const [id] = createSignal<string | null>("external:history-failure")
    const chat = renderHook(() => useConnectorDittoChat(id, { onSendError }), {
      wrapper,
    })
    chat.result.send("Answer once")
    await flush()
    expect(chat.result.exchanges()[0]).toMatchObject({
      response: "A useful final answer",
      outcome: "answer",
    })
    expect(chat.result.isSending()).toBe(false)
    expect(onSendError).not.toHaveBeenCalled()
    expect(mocks.toastError).not.toHaveBeenCalled()
  })

  it("retains a failed partial reply and original attachments for deliberate recovery", async () => {
    let fail: (error: Error) => void = () => {}
    mocks.prompt.mockImplementation(
      () =>
        new Promise<string>((_resolve, reject) => {
          fail = reject
        })
    )
    const onSendError = vi.fn()
    const [id] = createSignal<string | null>("external:partial-failure")
    const file = new File(["context"], "context.txt", { type: "text/plain" })
    const chat = renderHook(() => useConnectorDittoChat(id, { onSendError }), {
      wrapper,
    })
    chat.result.send("Analyze this", [file])
    await flush()
    mocks.prompt.mock.calls[0]?.[0].textCallback("The first observation")
    fail(new Error("Connection lost"))
    await flush()
    const result = chat.result.exchanges()[0]!
    expect(result).toMatchObject({
      response: "The first observation",
      outcome: "failed",
      errorMessage: "Connection lost",
      pending: false,
    })
    expect(chat.result.isSending()).toBe(false)
    expect(chat.result.recoveryDraft(result.id)).toEqual({
      text: "Analyze this",
      files: [file],
    })
    expect(onSendError).toHaveBeenCalledWith("Analyze this", id(), [file])
    expect(mocks.prompt).toHaveBeenCalledTimes(1)
  })

  it("does not start a prompt when the account changes during attachment upload", async () => {
    let finishUpload: (value: never[]) => void = () => {}
    mocks.uploadPromptAttachments.mockImplementation(
      () =>
        new Promise<never[]>((resolve) => {
          finishUpload = resolve
        })
    )
    const [id] = createSignal<string | null>("external:upload-account-switch")
    const onSendError = vi.fn()
    const chat = renderHook(() => useConnectorDittoChat(id, { onSendError }), {
      wrapper,
    })
    chat.result.send("private file", [new File(["x"], "a.txt")])
    mocks.currentUser = { uid: "u2" }
    finishUpload([])
    await flush()
    expect(mocks.prompt).not.toHaveBeenCalled()
    expect(chat.result.exchanges()).toEqual([])
    expect(onSendError).not.toHaveBeenCalled()
    expect(mocks.toastError).not.toHaveBeenCalled()
    mocks.currentUser = { uid: "u1" }
    expect(chat.result.isSending()).toBe(false)
    expect(chat.result.exchanges()[0]).toMatchObject({
      outcome: "failed",
      errorMessage: "Not sent: the account changed during upload.",
    })
  })

  it("keeps late completion on the originating connector session", async () => {
    let finish: (value: string) => void = () => {}
    mocks.prompt.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          finish = resolve
        })
    )
    const [id, setID] = createSignal<string | null>("external:origin-session")
    const chat = renderHook(() => useConnectorDittoChat(id), { wrapper })
    chat.result.send("origin context")
    setID("external:new-session")
    finish("origin answer")
    await flush()
    expect(chat.result.exchanges()).toEqual([])
    setID("external:origin-session")
    expect(chat.result.exchanges()[0]).toMatchObject({
      prompt: "origin context",
      response: "origin answer",
    })
  })

  it("reconciles a late pair ID without duplicating or replacing the visible result identity", async () => {
    mocks.prompt.mockResolvedValue("Final answer")
    const [id] = createSignal<string | null>("external:late-pair")
    const chat = renderHook(() => useConnectorDittoChat(id), { wrapper })
    chat.result.send("Question")
    await flush()
    const rowID = chat.result.exchanges()[0]?.id
    queryClient.setQueryData(
      ["connector-ditto-pairs", id(), "u1"],
      [
        {
          id: "saved-pair",
          prompt: "Question",
          response: "Final answer",
          sentAt: new Date(),
        },
      ]
    )
    mocks.prompt.mock.calls[0]?.[0].onPairID("saved-pair")
    await flush()
    expect(chat.result.exchanges()).toHaveLength(1)
    expect(chat.result.exchanges()[0]?.id).toBe(rowID)
  })
  it("replaces a live empty outcome when readable durable history arrives later", async () => {
    mocks.prompt.mockResolvedValue("")
    const [id] = createSignal<string | null>("external:late-durable-answer")
    const chat = renderHook(() => useConnectorDittoChat(id), { wrapper })
    chat.result.send("Question")
    const rowID = chat.result.pendingExchange()?.id
    mocks.prompt.mock.calls[0]?.[0].onPairID("late-answer")
    await flush()
    expect(chat.result.exchanges()[0]?.outcome).toBe("empty")
    queryClient.setQueryData(
      ["connector-ditto-pairs", id(), "u1"],
      [
        {
          id: "late-answer",
          prompt: "Question",
          response: "A later saved answer",
          sentAt: new Date(),
        },
      ]
    )
    await flush()
    expect(chat.result.exchanges()).toEqual([
      expect.objectContaining({
        id: rowID,
        response: "A later saved answer",
        outcome: "answer",
      }),
    ])
  })
})
