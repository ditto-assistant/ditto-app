import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ComposeSubmitReceipt } from "@/contexts/ComposeContext"
import {
  COMPOSER_RETRY_MS,
  LIVE_PROMPT_CLAIM_TIMEOUT_MS,
  type LivePromptControl,
  onLivePromptRequest,
  requestLivePrompt,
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

  it("withdraws a claimed prompt still waiting its turn when Live Mode ends", async () => {
    const submit = vi.fn()
    let control: LivePromptControl | undefined
    // The composer claims at once but runs asides one at a time: this one
    // waits behind another before it checks whether it may still send.
    stop = onLivePromptRequest(async (_request, given) => {
      control = given
      await new Promise((resolve) => setTimeout(resolve, 5000))
      if (given.signal.aborted) return { status: "cancelled" }
      given.accept()
      submit()
      return { status: "queued" }
    })
    const session = new AbortController()
    let settled: ComposeSubmitReceipt | undefined
    void submitWhenComposerReady(
      { text: "abandoned" },
      { signal: session.signal }
    ).then((receipt) => {
      settled = receipt
    })
    await vi.advanceTimersByTimeAsync(1000)
    expect(control?.signal.aborted).toBe(false)
    session.abort()
    await vi.advanceTimersByTimeAsync(0)
    // Answered now, not at the 80s claim timeout.
    expect(settled).toMatchObject({ status: "cancelled" })
    expect(control?.signal.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(submit).not.toHaveBeenCalled()
  })

  it("keeps the composer's receipt for a prompt it took before Live Mode ended", async () => {
    let finish!: (receipt: ComposeSubmitReceipt) => void
    stop = onLivePromptRequest((_request, given) => {
      given.accept()
      return new Promise((resolve) => {
        finish = resolve
      })
    })
    const session = new AbortController()
    const pending = submitWhenComposerReady(
      { text: "sent" },
      { signal: session.signal }
    )
    await vi.advanceTimersByTimeAsync(0)
    session.abort()
    finish({ status: "queued" })
    await expect(pending).resolves.toEqual({ status: "queued" })
  })

  it("gives up as unavailable at the deadline", async () => {
    const pending = submitWhenComposerReady({ text: "hi" }, { timeoutMs: 500 })
    await vi.advanceTimersByTimeAsync(1000)
    await expect(pending).resolves.toMatchObject({ status: "unavailable" })
  })
})

describe("requestLivePrompt", () => {
  let stop: (() => void) | undefined
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    stop?.()
    stop = undefined
    vi.useRealTimers()
  })

  it("ends a claimed request whose handler never settles", async () => {
    let control: LivePromptControl | undefined
    stop = onLivePromptRequest((_request, given) => {
      control = given
      return new Promise(() => {})
    })
    let settled: ComposeSubmitReceipt | undefined
    void requestLivePrompt({ text: "hi" }).then((receipt) => {
      settled = receipt
    })
    await vi.advanceTimersByTimeAsync(LIVE_PROMPT_CLAIM_TIMEOUT_MS - 1)
    expect(settled).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(settled).toMatchObject({ status: "failed" })
    // Withdrawn, so the composer cannot send it after the failure.
    expect(control?.signal.aborted).toBe(true)
  })

  it("reports a taken but unfinished send as started, not failed", async () => {
    let control: LivePromptControl | undefined
    stop = onLivePromptRequest((_request, given) => {
      control = given
      given.accept()
      return new Promise(() => {})
    })
    const pending = requestLivePrompt({ text: "hi" })
    await vi.advanceTimersByTimeAsync(LIVE_PROMPT_CLAIM_TIMEOUT_MS)
    await expect(pending).resolves.toMatchObject({ status: "started" })
    expect(control?.signal.aborted).toBe(false)
  })

  it("lets a composer still waiting its turn see the request was withdrawn", async () => {
    const submit = vi.fn()
    stop = onLivePromptRequest(async (_request, control) => {
      await new Promise((resolve) =>
        setTimeout(resolve, LIVE_PROMPT_CLAIM_TIMEOUT_MS + 1000)
      )
      if (control.signal.aborted) return { status: "cancelled" }
      control.accept()
      submit()
      return { status: "queued" }
    })
    const pending = requestLivePrompt({ text: "hi" })
    await vi.advanceTimersByTimeAsync(LIVE_PROMPT_CLAIM_TIMEOUT_MS + 2000)
    await expect(pending).resolves.toMatchObject({ status: "failed" })
    expect(submit).not.toHaveBeenCalled()
  })

  it("answers with the handler's receipt when it settles in time", async () => {
    stop = onLivePromptRequest(async () => ({ status: "queued" }))
    await expect(requestLivePrompt({ text: "hi" })).resolves.toEqual({
      status: "queued",
    })
  })
})
