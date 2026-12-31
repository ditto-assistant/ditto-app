import { cleanup, render } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  chatHeldForConsent,
  retryTermsStatus,
  setConversationalOnboarding,
  useTermsSendState,
} from "./conversationalOnboardingState"
import {
  clearAllTermsConsentSnapshots,
  readTermsConsentSnapshot,
} from "@/lib/tosConsentSnapshot"
import TermsSendHoldSync, { TERMS_RETRY_DELAYS_MS } from "./TermsSendHoldSync"

// DITTO-2776: no composer sends before the account has accepted the current
// Terms, even before OnboardingGate has decided (no consent card yet).

type Status = { has_accepted: boolean; tos_version?: string } | null
const [uid, setUid] = createSignal("fresh")
const [status, setStatus] = createSignal<Status>(null)
const [readError, setReadError] = createSignal<string | null>(null)
const [blocked, setBlocked] = createSignal(false)
const refetch = vi.hoisted(() => vi.fn())
vi.mock("@tanstack/solid-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/solid-query")>()),
  useQueryClient: () => ({ refetchQueries: refetch }),
}))
const current = { id: 2, version: "2.0", content: "", published_at: "" }

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: uid() }) }),
}))
vi.mock("@/hooks/useTermsOfService", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/hooks/useTermsOfService")>()
  return {
    ...actual,
    useTermsOfService: () => ({
      get status() {
        return status()
      },
      get tos() {
        return current
      },
      get error() {
        return readError()
      },
      get blocked() {
        return blocked()
      },
    }),
  }
})

afterEach(() => {
  cleanup()
  setConversationalOnboarding(null)
  clearAllTermsConsentSnapshots()
  setUid("fresh")
  setStatus(null)
  setReadError(null)
  setBlocked(false)
  refetch.mockReset()
  vi.useRealTimers()
  flush()
})

describe("TermsSendHoldSync", () => {
  it("holds a send before the gate decides, and releases it on acceptance", () => {
    render(() => <TermsSendHoldSync />)
    flush()
    // No consent card yet (the gate has not decided) and the Terms status
    // is still loading: held, never open.
    expect(chatHeldForConsent("fresh")).toBe(true)
    // Known: the current Terms are not accepted.
    setStatus({ has_accepted: false })
    flush()
    expect(chatHeldForConsent("fresh")).toBe(true)
    // Accepted: released.
    setStatus({ has_accepted: true, tos_version: "2.0" })
    flush()
    expect(chatHeldForConsent("fresh")).toBe(false)
  })

  it("tells Home unknown, then owed, then accepted", () => {
    let terms: () => string = () => ""
    render(() => {
      terms = useTermsSendState()
      return <TermsSendHoldSync />
    })
    flush()
    expect(terms()).toBe("unknown")
    setStatus({ has_accepted: false })
    flush()
    expect(terms()).toBe("owed")
    setStatus({ has_accepted: true, tos_version: "2.0" })
    flush()
    expect(terms()).toBe("accepted")
  })

  it("a failed read is `error`: held, re-read with backoff, released on recovery", () => {
    vi.useFakeTimers()
    let terms: () => string = () => ""
    render(() => {
      terms = useTermsSendState()
      return <TermsSendHoldSync />
    })
    flush()
    expect(terms()).toBe("unknown")
    // The read fails with nothing cached: not loading any more.
    setReadError("HTTP 500")
    flush()
    expect(terms()).toBe("error")
    expect(chatHeldForConsent("fresh")).toBe(true)
    // Re-read with backoff: once after the first delay, again after the next.
    expect(refetch).not.toHaveBeenCalled()
    vi.advanceTimersByTime(TERMS_RETRY_DELAYS_MS[0])
    expect(refetch).toHaveBeenCalledTimes(2) // status and the Terms document
    vi.advanceTimersByTime(TERMS_RETRY_DELAYS_MS[1] - 1)
    expect(refetch).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(1)
    expect(refetch).toHaveBeenCalledTimes(4)
    // Retry reads it now.
    retryTermsStatus()
    expect(refetch).toHaveBeenCalledTimes(6)
    // Recovered and accepted: released, and the re-reads stop.
    setReadError(null)
    setStatus({ has_accepted: true, tos_version: "2.0" })
    flush()
    expect(terms()).toBe("accepted")
    expect(chatHeldForConsent("fresh")).toBe(false)
    vi.advanceTimersByTime(120_000)
    expect(refetch).toHaveBeenCalledTimes(6)
  })

  it("re-reads as soon as the browser reconnects, then only until answered", () => {
    vi.useFakeTimers()
    render(() => <TermsSendHoldSync />)
    setReadError("offline")
    flush()
    vi.advanceTimersByTime(TERMS_RETRY_DELAYS_MS[0])
    const before = refetch.mock.calls.length
    window.dispatchEvent(new Event("online"))
    expect(refetch).toHaveBeenCalledTimes(before + 2)
    setReadError(null)
    setStatus({ has_accepted: true, tos_version: "2.0" })
    flush()
    window.dispatchEvent(new Event("online"))
    expect(refetch).toHaveBeenCalledTimes(before + 2)
  })

  it("stays `error` while a failed read is re-read", () => {
    vi.useFakeTimers()
    let terms: () => string = () => ""
    render(() => {
      terms = useTermsSendState()
      return <TermsSendHoldSync />
    })
    setReadError("HTTP 500")
    flush()
    expect(terms()).toBe("error")
    // A re-read starts: the query is pending again, its error cleared, with
    // still no answer. That is not "loading" (Home's skeleton): still error.
    vi.advanceTimersByTime(TERMS_RETRY_DELAYS_MS[0])
    setReadError(null)
    flush()
    expect(terms()).toBe("error")
    // It fails again: still error.
    setReadError("HTTP 500")
    flush()
    expect(terms()).toBe("error")
    // Only an answer ends it.
    setReadError(null)
    setStatus({ has_accepted: false })
    flush()
    expect(terms()).toBe("owed")
  })

  it("a re-read that fails again does not restart the backoff", () => {
    vi.useFakeTimers()
    render(() => <TermsSendHoldSync />)
    setReadError("HTTP 500")
    flush()
    // First re-read after the first delay (t = 2 s).
    vi.advanceTimersByTime(TERMS_RETRY_DELAYS_MS[0])
    expect(refetch).toHaveBeenCalledTimes(2)
    // It runs as a real query does: pending again with its error cleared,
    // then failing again a second later (t = 3 s).
    setReadError(null)
    flush()
    vi.advanceTimersByTime(1_000)
    setReadError("HTTP 500")
    flush()
    // A restarted backoff would re-read 2 s after that failure (t = 5 s).
    vi.advanceTimersByTime(TERMS_RETRY_DELAYS_MS[0])
    expect(refetch).toHaveBeenCalledTimes(2)
    // The next re-read is the second delay after the first (t = 2 + 5 s).
    vi.advanceTimersByTime(
      TERMS_RETRY_DELAYS_MS[0] + TERMS_RETRY_DELAYS_MS[1] - 5_000
    )
    expect(refetch).toHaveBeenCalledTimes(4)
  })

  it("does not read again for a blocked account", () => {
    vi.useFakeTimers()
    render(() => <TermsSendHoldSync />)
    setBlocked(true)
    setReadError("This account is blocked.")
    flush()
    vi.advanceTimersByTime(TERMS_RETRY_DELAYS_MS.reduce((a, b) => a + b, 0))
    expect(refetch).not.toHaveBeenCalled()
  })

  it("does not hold an account whose Terms are current (control)", () => {
    setUid("established")
    setStatus({ has_accepted: true, tos_version: "2.0" })
    render(() => <TermsSendHoldSync />)
    flush()
    expect(chatHeldForConsent("established")).toBe(false)
    // An answer for one account never releases another.
    expect(chatHeldForConsent("someone-else")).toBe(true)
  })

  it("holds an account that accepted an older version only", () => {
    setStatus({ has_accepted: true, tos_version: "1.0" })
    render(() => <TermsSendHoldSync />)
    flush()
    expect(chatHeldForConsent("fresh")).toBe(true)
  })

  it("is only the consent card outside the app shell (no sync mounted)", () => {
    expect(chatHeldForConsent("fresh")).toBe(false)
    setConversationalOnboarding({ uid: "fresh", stage: "consent" })
    flush()
    expect(chatHeldForConsent("fresh")).toBe(true)
  })

  it("writes the local consent snapshot when Terms settle as accepted or owed", () => {
    render(() => <TermsSendHoldSync />)
    flush()
    expect(readTermsConsentSnapshot("fresh")).toBeNull()

    setStatus({ has_accepted: false })
    flush()
    expect(readTermsConsentSnapshot("fresh")).toBe("owed")

    setStatus({ has_accepted: true, tos_version: "2.0" })
    flush()
    expect(readTermsConsentSnapshot("fresh", "2.0")).toBe("consented")
  })
})
