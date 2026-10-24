import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ComposeSubmitReceipt } from "@/contexts/ComposeContext"
import {
  COMPOSER_RETRY_MS,
  onLivePromptRequest,
  submitWhenComposerReady,
} from "@/lib/livePromptEvents"

describe("submitWhenComposerReady", () => {
  let stop: (() => void) | undefined
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    stop?.()
    stop = undefined
    vi.useRealTimers()
  })

  it("retries until a composer mounts, then submits once", async () => {
    const handler = vi.fn(
      async (): Promise<ComposeSubmitReceipt> => ({ status: "queued" })
    )
    const pending = submitWhenComposerReady({ text: "hi" })
    await vi.advanceTimersByTimeAsync(COMPOSER_RETRY_MS * 2)
    stop = onLivePromptRequest(handler)
    await vi.advanceTimersByTimeAsync(COMPOSER_RETRY_MS)
    await expect(pending).resolves.toEqual({ status: "queued" })
    expect(handler).toHaveBeenCalledOnce()
  })

  it("never submits once Live Mode has ended, even if a composer mounts", async () => {
    const handler = vi.fn(
      async (): Promise<ComposeSubmitReceipt> => ({ status: "queued" })
    )
    const session = new AbortController()
    const pending = submitWhenComposerReady(
      { text: "abandoned" },
      { signal: session.signal }
    )
    await vi.advanceTimersByTimeAsync(COMPOSER_RETRY_MS / 2)
    session.abort()
    stop = onLivePromptRequest(handler)
    await vi.advanceTimersByTimeAsync(COMPOSER_RETRY_MS * 10)
    await expect(pending).resolves.toMatchObject({ status: "cancelled" })
    expect(handler).not.toHaveBeenCalled()
  })

  it("gives up as unavailable at the deadline", async () => {
    const pending = submitWhenComposerReady({ text: "hi" }, { timeoutMs: 500 })
    await vi.advanceTimersByTimeAsync(1000)
    await expect(pending).resolves.toMatchObject({ status: "unavailable" })
  })
})
