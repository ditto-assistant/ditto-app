import { cleanup, render, waitFor } from "@solidjs/testing-library"
import type { User } from "firebase/auth"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// Real Solid 2 runtime, real component and flow. Only the auth, consent and
// native/network boundaries are mocked.
const NOW = Date.parse("2026-12-16T18:00:00Z")

const boundary = vi.hoisted(() => ({
  android: true,
  suppressed: false,
  read: vi.fn(),
  fetch: vi.fn(),
  confirm: vi.fn(),
}))

const [user, setUser] = createSignal<User | null>(null)
const [aiAccepted, setAIAccepted] = createSignal(false)
const [tosAccepted, setTOSAccepted] = createSignal(false)

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user }) }))
vi.mock("@/hooks/useAIDataConsent", () => ({
  useAIDataConsent: () => ({ isLoading: () => false, hasAccepted: aiAccepted }),
}))
vi.mock("@/hooks/useTermsOfService", () => ({
  useTermsOfService: () => ({ status: undefined, tos: undefined }),
  hasAcceptedCurrentTOS: () => tosAccepted(),
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ requestConfirmation: boundary.confirm }),
}))
vi.mock("@/lib/analytics", () => ({
  isAnalyticsSuppressed: () => boundary.suppressed,
}))
vi.mock("@/lib/platform", () => ({
  isNativeAndroidPlatform: () => boundary.android,
}))
vi.mock("@capacitor/core", () => ({
  registerPlugin: () => ({ read: boundary.read }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPI: boundary.fetch }))

import PlayInstallReferrerConsent from "./PlayInstallReferrerConsent"
import {
  PLAY_REFERRER_DONE_KEY,
  resetPlayInstallReferrerForTest,
} from "@/lib/playInstallReferrer"

function newUser(): User {
  return {
    uid: "u1",
    metadata: { creationTime: new Date(NOW - 60_000).toUTCString() },
  } as unknown as User
}

describe("PlayInstallReferrerConsent", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(NOW)
    localStorage.clear()
    resetPlayInstallReferrerForTest()
    boundary.android = true
    boundary.suppressed = false
    boundary.read.mockReset().mockResolvedValue({
      status: "match",
      utmCampaign: "dec26-x-brief-01",
    })
    boundary.fetch.mockReset().mockResolvedValue({ ok: { recorded: true } })
    boundary.confirm.mockReset().mockResolvedValue(true)
    setUser(null)
    setAIAccepted(false)
    setTOSAccepted(false)
    flush()
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it("asks once and sends the label when an eligible account's consents arrive", async () => {
    render(() => <PlayInstallReferrerConsent />)

    // Signed in, but the mandatory consents are not given yet: nothing runs.
    setUser(newUser())
    flush()
    await Promise.resolve()
    expect(boundary.read).not.toHaveBeenCalled()
    expect(boundary.confirm).not.toHaveBeenCalled()

    // createEffect(compute, apply) re-runs apply when the account becomes eligible.
    setAIAccepted(true)
    setTOSAccepted(true)
    flush()

    await waitFor(() => expect(boundary.fetch).toHaveBeenCalledTimes(1))
    expect(boundary.read).toHaveBeenCalledTimes(1)
    expect(boundary.confirm).toHaveBeenCalledTimes(1)
    expect(boundary.fetch.mock.calls[0]![0]).toBe(
      "/api/v5/attribution/play-install-referrer"
    )
    expect(boundary.fetch.mock.calls[0]![2]).toMatchObject({
      method: "POST",
      body: { utmCampaign: "dec26-x-brief-01", consent: true },
    })
    expect(localStorage.getItem(PLAY_REFERRER_DONE_KEY)).toBe("1")

    // Another change of the same inputs never asks again.
    setAIAccepted(false)
    flush()
    setAIAccepted(true)
    flush()
    await Promise.resolve()
    expect(boundary.confirm).toHaveBeenCalledTimes(1)
  })

  it("does nothing off Android, and nothing for an account outside the flight", async () => {
    boundary.android = false
    const web = render(() => <PlayInstallReferrerConsent />)
    setUser(newUser())
    setAIAccepted(true)
    setTOSAccepted(true)
    flush()
    await Promise.resolve()
    expect(boundary.read).not.toHaveBeenCalled()
    web.unmount()

    // Mounted before the flight (no clock check at mount): the flow checks
    // the time itself when the account becomes eligible.
    boundary.android = true
    vi.setSystemTime(Date.parse("2026-12-16T16:00:00Z"))
    setUser(null)
    flush()
    render(() => <PlayInstallReferrerConsent />)
    setUser(newUser())
    flush()
    await Promise.resolve()
    expect(boundary.read).not.toHaveBeenCalled()
    expect(boundary.confirm).not.toHaveBeenCalled()
  })
})
