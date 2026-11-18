import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  AWAY_DIGEST_FOCUS_HOLD_MS,
  awayDigestHoldsFocus,
  awayDigestMessage,
  awayDigestPending,
  dismissAwayDigest,
  resetAwayDigest,
  setAwayDigestPending,
  settleAwayDigest,
} from "./awayDigest"

const message = (pairId = "p1") => ({
  pairId,
  text: "Sam is waiting on you in Telegram. Want help replying?",
  createdAt: "2026-11-17T08:00:00Z",
})

describe("away digest store", () => {
  beforeEach(() => {
    resetAwayDigest()
    try {
      sessionStorage.clear()
    } catch {
      // jsdom without storage: the in-memory set is used.
    }
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("holds composer focus while an open is in flight and right after Ditto speaks", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-11-17T08:00:00Z"))
    expect(awayDigestHoldsFocus("u")).toBe(false)
    setAwayDigestPending("u")
    expect(awayDigestPending("u")).toBe(true)
    expect(awayDigestHoldsFocus("u")).toBe(true)
    settleAwayDigest("u", message())
    expect(awayDigestMessage("u")?.pairId).toBe("p1")
    expect(awayDigestHoldsFocus("u")).toBe(true)
    vi.setSystemTime(Date.now() + AWAY_DIGEST_FOCUS_HOLD_MS + 1)
    expect(awayDigestHoldsFocus("u")).toBe(false)
    // The turn itself stays on Home until dismissed.
    expect(awayDigestMessage("u")?.pairId).toBe("p1")
  })

  it("does not hold focus when nothing happened", () => {
    setAwayDigestPending("u")
    settleAwayDigest("u", undefined)
    expect(awayDigestPending("u")).toBe(false)
    expect(awayDigestHoldsFocus("u")).toBe(false)
    expect(awayDigestMessage("u")).toBeNull()
  })

  it("keeps the message on screen when a later open finds nothing new", () => {
    setAwayDigestPending("u")
    settleAwayDigest("u", message())
    setAwayDigestPending("u")
    settleAwayDigest("u", undefined)
    expect(awayDigestMessage("u")?.pairId).toBe("p1")
  })

  it("never shows one account's message to another", () => {
    setAwayDigestPending("u")
    settleAwayDigest("u", message())
    expect(awayDigestMessage("other")).toBeNull()
    expect(awayDigestHoldsFocus("other")).toBe(false)
    setAwayDigestPending("other")
    expect(awayDigestMessage("other")).toBeNull()
    expect(awayDigestMessage("u")).toBeNull()
    // A late answer for the previous account is dropped.
    settleAwayDigest("u", message("late"))
    expect(awayDigestMessage("u")).toBeNull()
  })

  it("dismissal hides that message and releases focus, but not a new period's", () => {
    setAwayDigestPending("u")
    settleAwayDigest("u", message("p1"))
    dismissAwayDigest("p1")
    expect(awayDigestMessage("u")).toBeNull()
    expect(awayDigestHoldsFocus("u")).toBe(false)
    setAwayDigestPending("u")
    settleAwayDigest("u", message("p2"))
    expect(awayDigestMessage("u")?.pairId).toBe("p2")
  })
})
