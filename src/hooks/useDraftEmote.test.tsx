import { createRoot, createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type {
  ChatSocketClient,
  ChatSocketStatus,
  DraftEmoteInput,
} from "@/api/chatSocket"
import {
  activeChatEmote,
  applyChatEmoteEvent,
  resetChatEmotes,
} from "@/lib/chatEmote"
import {
  DRAFT_EMOTE_DEBOUNCE_MS,
  DRAFT_EMOTE_MAX_WAIT_MS,
  useDraftEmote,
} from "./useDraftEmote"
import { DittoHTTPError } from "@/types/errors"

function createMockSocketClient(onSend: (input: DraftEmoteInput) => boolean) {
  return {
    sendDraftEmote: vi.fn(onSend),
  } as unknown as ChatSocketClient
}

describe("useDraftEmote", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    resetChatEmotes()
    flush()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("debounces slower than draft saving (1200ms) and dispatches over WebSocket when open", () => {
    const sent: DraftEmoteInput[] = []
    const client = createMockSocketClient((input) => {
      sent.push(input)
      return true
    })
    const [text, setText] = createSignal("")

    const dispose = createRoot((d) => {
      useDraftEmote({
        userId: () => "user-1",
        graphId: () => "",
        sessionId: () => "main",
        text,
        enabled: () => true,
        isStreaming: () => false,
        socketClient: () => client,
        socketStatus: () => "open",
        socketSupportsDraftEmote: () => true,
      })
      return d
    })

    // Rapid typing inside the 300ms draft-save window and up to 1199ms produces
    // zero decision-model calls.
    setText("I am feel")
    flush()
    vi.advanceTimersByTime(300)
    expect(sent).toHaveLength(0)

    setText("I am feeling really sad today")
    flush()
    vi.advanceTimersByTime(DRAFT_EMOTE_DEBOUNCE_MS - 1)
    expect(sent).toHaveLength(0)

    // Once the user pauses for 1200ms, exactly one WS frame is dispatched.
    vi.advanceTimersByTime(1)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({
      graphID: "",
      threadID: "main",
      content: "I am feeling really sad today",
    })
    expect(sent[0]!.draftSeq).toBeGreaterThan(0)

    // Trailing whitespace change (same normalized text) does not re-fire.
    setText("I am feeling really sad today   ")
    flush()
    vi.advanceTimersByTime(DRAFT_EMOTE_MAX_WAIT_MS + 500)
    expect(sent).toHaveLength(1)

    dispose()
  })

  it("updates periodically via maxWait during continuous typing without firing on every keystroke", () => {
    const sent: DraftEmoteInput[] = []
    const client = createMockSocketClient((input) => {
      sent.push(input)
      return true
    })
    const [text, setText] = createSignal("")

    const dispose = createRoot((d) => {
      useDraftEmote({
        userId: () => "user-1",
        graphId: () => "",
        sessionId: () => "main",
        text,
        enabled: () => true,
        isStreaming: () => false,
        socketClient: () => client,
        socketStatus: () => "open",
        socketSupportsDraftEmote: () => true,
      })
      return d
    })

    // Simulate typing every 500ms continuously (never pausing for 1200ms).
    const phrases = [
      "I started the morning",
      "I started the morning feeling super down",
      "I started the morning feeling super down and frustrated",
      "I started the morning feeling super down and frustrated about work",
      "I started the morning feeling super down and frustrated about work today",
      "I started the morning feeling super down and frustrated about work today honestly",
      "I started the morning feeling super down and frustrated about work today honestly ugh",
      "I started the morning feeling super down and frustrated about work today honestly ugh!",
    ]
    for (const phrase of phrases) {
      setText(phrase)
      flush()
      vi.advanceTimersByTime(500)
    }

    // 8 updates * 500ms = 4000ms > maxWait (3500ms): fired once via maxWait,
    // NOT 8 times on every keystroke.
    expect(sent).toHaveLength(1)
    expect(sent[0]!.content).toBe(phrases[6])

    dispose()
  })

  it("falls back to REST when WebSocket is not open and applies the draft emote", async () => {
    const classifyREST = vi.fn(async () => ({
      ok: {
        mood: "determined",
        phase: "draft",
        motion: "",
        confidence: 0.92,
        decided: true,
      },
      err: null,
    }))
    const [text, setText] = createSignal("")
    const [status] = createSignal<ChatSocketStatus>("degraded")

    const dispose = createRoot((d) => {
      useDraftEmote({
        userId: () => "user-1",
        graphId: () => "graph-1",
        sessionId: () => "thread-9",
        text,
        enabled: () => true,
        isStreaming: () => false,
        socketClient: () => null,
        socketStatus: status,
        socketSupportsDraftEmote: () => false,
        classifyREST:
          classifyREST as unknown as typeof import("@/api/userDrafts").classifyAgentDraftEmote,
      })
      return d
    })

    setText("Let's crush this presentation today!")
    flush()
    vi.advanceTimersByTime(DRAFT_EMOTE_DEBOUNCE_MS)
    await Promise.resolve()
    await Promise.resolve()
    flush()

    expect(classifyREST).toHaveBeenCalledTimes(1)
    expect(classifyREST).toHaveBeenCalledWith(
      "thread-9",
      "Let's crush this presentation today!",
      "user-1",
      expect.any(AbortSignal)
    )
    expect(activeChatEmote("graph-1", "thread-9")?.mood).toBe("determined")
    expect(activeChatEmote("graph-1", "thread-9")?.phase).toBe("draft")

    dispose()
  })

  it("skips short drafts, IME composition, and streaming, and clears draft emote when emptied or streaming starts", () => {
    const sent: DraftEmoteInput[] = []
    const client = createMockSocketClient((input) => {
      sent.push(input)
      applyChatEmoteEvent(
        input.threadID,
        input.graphID,
        { mood: "sad", phase: "draft" },
        { draftSeq: input.draftSeq }
      )
      return true
    })
    const [text, setText] = createSignal("hi")
    const [composing, setComposing] = createSignal(false)
    const [isStreaming, setIsStreaming] = createSignal(false)

    const dispose = createRoot((d) => {
      useDraftEmote({
        userId: () => "user-1",
        graphId: () => "",
        sessionId: () => "main",
        text,
        enabled: () => true,
        isStreaming,
        composing,
        socketClient: () => client,
        socketStatus: () => "open",
        socketSupportsDraftEmote: () => true,
      })
      return d
    })

    // Too short (< 8 chars) -> skipped.
    vi.advanceTimersByTime(DRAFT_EMOTE_MAX_WAIT_MS)
    expect(sent).toHaveLength(0)

    // IME composing -> skipped.
    setComposing(true)
    setText("I am feeling really sad today")
    flush()
    vi.advanceTimersByTime(DRAFT_EMOTE_MAX_WAIT_MS)
    expect(sent).toHaveLength(0)

    // Composition ends -> classifies after debounce.
    setComposing(false)
    flush()
    vi.advanceTimersByTime(DRAFT_EMOTE_DEBOUNCE_MS)
    flush()
    expect(sent).toHaveLength(1)
    expect(activeChatEmote("", "main")?.mood).toBe("sad")

    // Streaming starts -> draft emote cleared immediately.
    setIsStreaming(true)
    flush()
    expect(activeChatEmote("", "main")).toBeUndefined()

    // While streaming, typing does not dispatch draft emotes.
    setText("Typing something while streaming")
    flush()
    vi.advanceTimersByTime(DRAFT_EMOTE_MAX_WAIT_MS)
    expect(sent).toHaveLength(1)

    // After streaming stops and draft is cleared, nothing fires.
    setIsStreaming(false)
    setText("")
    flush()
    vi.advanceTimersByTime(DRAFT_EMOTE_MAX_WAIT_MS)
    expect(sent).toHaveLength(1)

    dispose()
  })

  it("uses agentId separately from sessionId on REST fallback and ignores stale REST responses after edits", async () => {
    let resolveFirst:
      | ((value: {
          ok: {
            mood: string
            phase: string
            motion: string
            confidence: number
            decided: boolean
          }
          err: null
        }) => void)
      | undefined
    const classifyREST = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve as typeof resolveFirst
        })
    )
    const [text, setText] = createSignal("")

    const dispose = createRoot((d) => {
      useDraftEmote({
        userId: () => "user-1",
        graphId: () => "graph-1",
        sessionId: () => "main",
        agentId: () => "pending-agent-42",
        text,
        enabled: () => true,
        isStreaming: () => false,
        socketClient: () => null,
        socketStatus: () => "degraded",
        socketSupportsDraftEmote: () => false,
        classifyREST:
          classifyREST as unknown as typeof import("@/api/userDrafts").classifyAgentDraftEmote,
      })
      return d
    })

    setText("I am feeling really sad today")
    flush()
    vi.advanceTimersByTime(DRAFT_EMOTE_DEBOUNCE_MS)
    expect(classifyREST).toHaveBeenCalledWith(
      "pending-agent-42",
      "I am feeling really sad today",
      "user-1",
      expect.any(AbortSignal)
    )

    // User edits the draft while REST is still in flight (before next debounce).
    setText("Wait actually I am excited now")
    flush()
    resolveFirst?.({
      ok: {
        mood: "sad",
        phase: "draft",
        motion: "",
        confidence: 0.9,
        decided: true,
      },
      err: null,
    })
    await Promise.resolve()
    await Promise.resolve()
    flush()

    // Stale REST response for superseded text must not be applied.
    expect(activeChatEmote("graph-1", "main")).toBeUndefined()

    dispose()
  })

  it("retries when sendDraftEmote rejects, when a socket drops before reply, and reads fresh socket state on maxWait", async () => {
    const sent: DraftEmoteInput[] = []
    let acceptSend = false
    const client = createMockSocketClient((input) => {
      if (!acceptSend) return false
      sent.push(input)
      return true
    })
    const [text, setText] = createSignal("")
    const [status, setStatus] = createSignal<ChatSocketStatus>("open")
    const [supportsWS, setSupportsWS] = createSignal(true)
    const [enabled, setEnabled] = createSignal(true)
    let failRest = true
    const classifyREST = vi.fn(async () =>
      failRest
        ? { ok: null, err: { status: 503, message: "unavailable" } }
        : {
            ok: { mood: "sad", phase: "draft", motion: "", decided: true },
            err: null,
          }
    )

    const dispose = createRoot((d) => {
      useDraftEmote({
        userId: () => "user-1",
        graphId: () => "",
        sessionId: () => "main",
        text,
        enabled,
        isStreaming: () => false,
        socketClient: () => client,
        socketStatus: status,
        socketSupportsDraftEmote: supportsWS,
        classifyREST:
          classifyREST as unknown as typeof import("@/api/userDrafts").classifyAgentDraftEmote,
      })
      return d
    })

    // 1. sendDraftEmote returns false -> falls through to REST; REST error clears
    //    dedupe so reconnect retries over WS.
    setText("I am feeling really down today")
    flush()
    vi.advanceTimersByTime(DRAFT_EMOTE_DEBOUNCE_MS)
    expect(sent).toHaveLength(0)
    expect(classifyREST).toHaveBeenCalledTimes(1)
    await Promise.resolve()
    await Promise.resolve()

    // Socket reconnects -> unchanged draft retries and succeeds.
    acceptSend = true
    failRest = false
    setStatus("connecting")
    flush()
    setStatus("open")
    flush()
    vi.advanceTimersByTime(DRAFT_EMOTE_DEBOUNCE_MS)
    expect(sent).toHaveLength(1)

    // 2. Socket drops before reply arrives -> dedupe clears and retries on reconnect.
    setStatus("connecting")
    flush()
    setStatus("open")
    flush()
    vi.advanceTimersByTime(DRAFT_EMOTE_DEBOUNCE_MS)
    expect(sent).toHaveLength(2)

    // Reply arrives for sent[1] -> subsequent reconnect must NOT re-send unchanged draft.
    applyChatEmoteEvent(
      "main",
      "",
      { mood: "sad", phase: "draft" },
      { draftSeq: sent[1]!.draftSeq }
    )
    setStatus("connecting")
    flush()
    setStatus("open")
    flush()
    vi.advanceTimersByTime(DRAFT_EMOTE_DEBOUNCE_MS)
    expect(sent).toHaveLength(2)

    // Disable -> re-enable must clear dedupe and re-classify unchanged text.
    setEnabled(false)
    flush()
    setEnabled(true)
    flush()
    vi.advanceTimersByTime(DRAFT_EMOTE_DEBOUNCE_MS)
    expect(sent).toHaveLength(3)

    // 3. Socket opens mid-continuous typing -> maxWait uses live WS instead of stale REST.
    classifyREST.mockClear()
    setStatus("connecting")
    setSupportsWS(false)
    flush()
    setText("Starting a long continuous message about")
    flush()
    vi.advanceTimersByTime(500)
    // Socket opens mid-typing while maxWait is already armed.
    setStatus("open")
    setSupportsWS(true)
    flush()
    const chunks = [
      "Starting a long continuous message about something",
      "Starting a long continuous message about something super",
      "Starting a long continuous message about something super exciting",
      "Starting a long continuous message about something super exciting today",
      "Starting a long continuous message about something super exciting today wow",
      "Starting a long continuous message about something super exciting today wow!",
    ]
    for (const chunk of chunks) {
      setText(chunk)
      flush()
      vi.advanceTimersByTime(500)
    }
    expect(classifyREST).not.toHaveBeenCalled()
    expect(sent).toHaveLength(4)

    dispose()
  })

  it("retries a transient REST failure once without looping infinitely", async () => {
    let calls = 0
    const classifyREST = vi.fn(async () => {
      calls += 1
      return { ok: null, err: { status: 503, message: "temporary error" } }
    })
    const [text, setText] = createSignal("")

    const dispose = createRoot((d) => {
      useDraftEmote({
        userId: () => "user-1",
        graphId: () => "graph-1",
        sessionId: () => "main",
        text,
        enabled: () => true,
        isStreaming: () => false,
        socketClient: () => null,
        socketStatus: () => "degraded",
        socketSupportsDraftEmote: () => false,
        classifyREST:
          classifyREST as unknown as typeof import("@/api/userDrafts").classifyAgentDraftEmote,
      })
      return d
    })

    setText("I am feeling quite sad right now")
    flush()
    vi.advanceTimersByTime(DRAFT_EMOTE_DEBOUNCE_MS)
    await Promise.resolve()
    await Promise.resolve()
    expect(calls).toBe(1)

    // After maxWaitMs, performs one bounded retry for the unchanged draft.
    vi.advanceTimersByTime(DRAFT_EMOTE_MAX_WAIT_MS)
    await Promise.resolve()
    await Promise.resolve()
    expect(calls).toBe(2)

    // Does not loop endlessly if the retry also fails.
    vi.advanceTimersByTime(DRAFT_EMOTE_MAX_WAIT_MS * 3)
    await Promise.resolve()
    await Promise.resolve()
    expect(calls).toBe(2)

    dispose()
  })

  it("does not schedule a delayed retry for deterministic 4xx REST errors", async () => {
    const classifyREST = vi.fn(async () => ({
      ok: null,
      err: new DittoHTTPError(403, "forbidden"),
    }))
    const [text, setText] = createSignal("")

    const dispose = createRoot((d) => {
      useDraftEmote({
        userId: () => "user-1",
        graphId: () => "graph-1",
        sessionId: () => "main",
        text,
        enabled: () => true,
        isStreaming: () => false,
        socketClient: () => null,
        socketStatus: () => "degraded",
        socketSupportsDraftEmote: () => false,
        classifyREST:
          classifyREST as unknown as typeof import("@/api/userDrafts").classifyAgentDraftEmote,
      })
      return d
    })

    setText("I am feeling quite sad right now")
    flush()
    vi.advanceTimersByTime(DRAFT_EMOTE_DEBOUNCE_MS)
    await Promise.resolve()
    await Promise.resolve()
    expect(classifyREST).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(DRAFT_EMOTE_MAX_WAIT_MS * 2)
    await Promise.resolve()
    await Promise.resolve()
    expect(classifyREST).toHaveBeenCalledTimes(1)

    dispose()
  })
})
