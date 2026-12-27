import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  createLiveQuietCall,
  LIVE_QUIET_CALL_GRACE_MS,
  LIVE_QUIET_CALL_MS,
} from "./liveQuietCall"

describe("createLiveQuietCall", () => {
  const on = { onAsk: vi.fn(), onAnswered: vi.fn(), onEnd: vi.fn() }
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
  })
  afterEach(() => vi.useRealTimers())

  it("counts from the last sound, not from the first", () => {
    const call = createLiveQuietCall(on)
    call.start()
    vi.advanceTimersByTime(LIVE_QUIET_CALL_MS - 1000)
    call.heard()
    vi.advanceTimersByTime(LIVE_QUIET_CALL_MS - 1)
    expect(on.onAsk).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(on.onAsk).toHaveBeenCalledOnce()
  })

  it("keeps its clock when the call reconnects", () => {
    const call = createLiveQuietCall(on)
    call.start()
    vi.advanceTimersByTime(LIVE_QUIET_CALL_MS / 2)
    call.start()
    vi.advanceTimersByTime(LIVE_QUIET_CALL_MS / 2)
    expect(on.onAsk).toHaveBeenCalledOnce()
  })

  it("gives the whole answer time even when the device slept past it", () => {
    const call = createLiveQuietCall(on)
    call.start()
    vi.setSystemTime(Date.now() + LIVE_QUIET_CALL_MS * 6)
    vi.advanceTimersByTime(LIVE_QUIET_CALL_MS)
    expect(on.onAsk).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(LIVE_QUIET_CALL_GRACE_MS - 1)
    expect(on.onEnd).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(on.onEnd).toHaveBeenCalledOnce()
  })

  it("does nothing before a call starts or once it stops", () => {
    const call = createLiveQuietCall(on)
    call.heard()
    vi.advanceTimersByTime(LIVE_QUIET_CALL_MS * 2)
    call.start()
    vi.advanceTimersByTime(LIVE_QUIET_CALL_MS)
    call.stop()
    expect(on.onAnswered).toHaveBeenCalledOnce()
    call.heard()
    vi.advanceTimersByTime(LIVE_QUIET_CALL_MS * 2)
    expect(on.onAsk).toHaveBeenCalledOnce()
    expect(on.onEnd).not.toHaveBeenCalled()
  })
})
