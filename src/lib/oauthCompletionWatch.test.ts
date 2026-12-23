import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { watchOAuthCompletion } from "./oauthCompletionWatch"

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe("watchOAuthCompletion", () => {
  it("refreshes until the server reports the connection, then stops", () => {
    let connected = false
    const refresh = vi.fn()
    const onComplete = vi.fn()
    watchOAuthCompletion({
      refresh,
      isComplete: () => connected,
      onComplete,
      intervalMs: 1000,
    })

    vi.advanceTimersByTime(2000)
    expect(refresh).toHaveBeenCalledTimes(2)
    connected = true
    vi.advanceTimersByTime(1000)
    expect(onComplete).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(5000)
    expect(refresh).toHaveBeenCalledTimes(2)
    expect(onComplete).toHaveBeenCalledTimes(1)
  })

  it("checks as soon as the tab regains focus, which is when a finished window closes", () => {
    const refresh = vi.fn()
    let connected = false
    const onComplete = vi.fn()
    watchOAuthCompletion({
      refresh,
      isComplete: () => connected,
      onComplete,
    })

    window.dispatchEvent(new Event("focus"))
    expect(refresh).toHaveBeenCalledTimes(1)
    connected = true
    window.dispatchEvent(new Event("focus"))
    expect(onComplete).toHaveBeenCalledTimes(1)
  })

  it("gives up after the timeout and can be stopped early", () => {
    const refresh = vi.fn()
    watchOAuthCompletion({
      refresh,
      isComplete: () => false,
      onComplete: vi.fn(),
      intervalMs: 1000,
      timeoutMs: 3500,
    })
    vi.advanceTimersByTime(10_000)
    expect(refresh).toHaveBeenCalledTimes(3)

    const stoppedRefresh = vi.fn()
    const stop = watchOAuthCompletion({
      refresh: stoppedRefresh,
      isComplete: () => false,
      onComplete: vi.fn(),
    })
    stop()
    window.dispatchEvent(new Event("focus"))
    vi.advanceTimersByTime(10_000)
    expect(stoppedRefresh).not.toHaveBeenCalled()
  })

  it("completes as soon as an async refresh resolves without waiting for the next poll", async () => {
    let connected = false
    let finishRefresh!: () => void
    const refresh = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishRefresh = () => {
            connected = true
            resolve()
          }
        })
    )
    const onComplete = vi.fn()
    watchOAuthCompletion({
      refresh,
      isComplete: () => connected,
      onComplete,
      intervalMs: 3000,
    })

    window.dispatchEvent(new Event("focus"))
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(onComplete).not.toHaveBeenCalled()

    finishRefresh()
    await Promise.resolve()
    await Promise.resolve()

    expect(onComplete).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(10_000)
    expect(refresh).toHaveBeenCalledTimes(1)
  })
})
