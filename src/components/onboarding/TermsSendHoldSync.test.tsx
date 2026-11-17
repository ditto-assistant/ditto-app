import { cleanup, render } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  chatHeldForConsent,
  setConversationalOnboarding,
  useTermsSendState,
} from "./conversationalOnboardingState"
import TermsSendHoldSync from "./TermsSendHoldSync"

// DITTO-2776: no composer sends before the account has accepted the current
// Terms, even before OnboardingGate has decided (no consent card yet).

type Status = { has_accepted: boolean; tos_version?: string } | null
const [uid, setUid] = createSignal("fresh")
const [status, setStatus] = createSignal<Status>(null)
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
    }),
  }
})

afterEach(() => {
  cleanup()
  setConversationalOnboarding(null)
  setUid("fresh")
  setStatus(null)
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
    setConversationalOnboarding({ uid: "fresh", phase: "consent" })
    flush()
    expect(chatHeldForConsent("fresh")).toBe(true)
  })
})
