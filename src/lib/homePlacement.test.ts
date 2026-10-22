import { describe, expect, it, vi } from "vitest"
import type { ChatPlacementResponse } from "@/api/chatPlacement"
import type { Result } from "@/types/common"
import { resolveHomePlacement } from "./homePlacement"

const answer = (
  overrides: Partial<ChatPlacementResponse> = {}
): Result<ChatPlacementResponse> => ({
  ok: {
    placed: false,
    threadID: "",
    title: "",
    reason: "no_match",
    confidence: 0,
    ...overrides,
  },
})

const input = { agentId: "main", message: "how do I get to Alfama", kgID: "" }

describe("resolveHomePlacement", () => {
  it("sends a placed message to the chat the backend named", async () => {
    const place = vi.fn().mockResolvedValue(
      answer({
        placed: true,
        threadID: "thread-lisbon",
        title: "Lisbon trip in May",
        reason: "matched",
        confidence: 0.96,
      })
    )

    await expect(resolveHomePlacement({ ...input, place })).resolves.toEqual({
      kind: "thread",
      threadId: "thread-lisbon",
      title: "Lisbon trip in May",
    })
    expect(place).toHaveBeenCalledWith(
      "main",
      input.message,
      undefined,
      expect.any(AbortSignal)
    )
  })

  it("passes the active space through", async () => {
    const place = vi.fn().mockResolvedValue(answer())

    await resolveHomePlacement({ ...input, kgID: "app_1_owner", place })

    expect(place).toHaveBeenCalledWith(
      "main",
      input.message,
      "app_1_owner",
      expect.any(AbortSignal)
    )
  })

  it.each([
    ["the backend found no chat", answer({ reason: "no_match" })],
    ["placement is off", answer({ reason: "disabled" })],
    ["placed without a thread", answer({ placed: true, threadID: "" })],
    ["the request failed", { err: new Error("offline") }],
  ])("sends to Main when %s", async (_name, result) => {
    const place = vi.fn().mockResolvedValue(result)

    await expect(resolveHomePlacement({ ...input, place })).resolves.toEqual({
      kind: "main",
    })
  })

  it("sends to Main when the request throws", async () => {
    const place = vi.fn().mockRejectedValue(new Error("network"))

    await expect(resolveHomePlacement({ ...input, place })).resolves.toEqual({
      kind: "main",
    })
  })

  it("sends to Main without waiting on a slow answer", async () => {
    vi.useFakeTimers()
    try {
      const place = vi.fn().mockReturnValue(new Promise(() => {}))
      const pending = resolveHomePlacement({ ...input, place, timeoutMs: 50 })

      await vi.advanceTimersByTimeAsync(50)

      await expect(pending).resolves.toEqual({ kind: "main" })
      // The request it stopped waiting on is cancelled, not left running.
      const signal = place.mock.calls[0]![3] as AbortSignal
      expect(signal.aborted).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it("cancels the request and sends to Main when the caller stops waiting", async () => {
    const place = vi.fn().mockReturnValue(new Promise(() => {}))
    const caller = new AbortController()
    const pending = resolveHomePlacement({
      ...input,
      place,
      signal: caller.signal,
    })

    caller.abort()

    await expect(pending).resolves.toEqual({ kind: "main" })
    const signal = place.mock.calls[0]![3] as AbortSignal
    expect(signal.aborted).toBe(true)
  })

  it("does not ask when the caller already stopped waiting", async () => {
    const place = vi.fn()
    const caller = new AbortController()
    caller.abort()

    await expect(
      resolveHomePlacement({ ...input, place, signal: caller.signal })
    ).resolves.toEqual({ kind: "main" })
    expect(place).not.toHaveBeenCalled()
  })

  it("does not ask about a message with no text", async () => {
    const place = vi.fn()

    await expect(
      resolveHomePlacement({ ...input, message: "   ", place })
    ).resolves.toEqual({ kind: "main" })
    expect(place).not.toHaveBeenCalled()
  })
})
