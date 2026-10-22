/// <reference lib="dom" />
import { cleanup, render } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getStoredReferralCode, storeReferralCode } from "@/lib/referralCode"
import { ReferralClaimSync } from "./useReferralClaim"

const mocks = vi.hoisted(() => ({
  claim: vi.fn(),
}))

const [user, setUser] = createSignal<{ uid: string } | null>(null)
const [profileReady, setProfileReady] = createSignal(false)

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user }),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    get isSuccess() {
      return profileReady()
    },
    isPlaceholderData: false,
    get data() {
      throw new Error("the claim sync must not read profile data")
    },
  }),
}))

vi.mock("@/api/referrals", () => ({
  claimReferralCode: (...args: unknown[]) => mocks.claim(...args),
}))

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

beforeEach(() => {
  localStorage.clear()
  mocks.claim.mockReset()
  mocks.claim.mockResolvedValue({ ok: { result: "bound", inviter: "maya" } })
  setUser(null)
  setProfileReady(false)
  window.history.replaceState(null, "", "/")
})
afterEach(cleanup)

describe("ReferralClaimSync", () => {
  it("claims once the signed-in account exists on the backend, then clears", async () => {
    storeReferralCode("abcd-2345")
    render(() => <ReferralClaimSync />)
    expect(mocks.claim).not.toHaveBeenCalled()

    setUser({ uid: "u1" })
    expect(mocks.claim).not.toHaveBeenCalled()

    setProfileReady(true)
    expect(mocks.claim).toHaveBeenCalledTimes(1)
    expect(mocks.claim).toHaveBeenCalledWith("abcd-2345", { uid: "u1" })
    await flush()
    expect(getStoredReferralCode()).toBeNull()
  })

  it("does not claim without a stored code", () => {
    setUser({ uid: "u1" })
    setProfileReady(true)
    render(() => <ReferralClaimSync />)
    expect(mocks.claim).not.toHaveBeenCalled()
  })

  it("claims a code stored after sign-in (a signed-in visitor opening /r/:code)", () => {
    setUser({ uid: "u1" })
    setProfileReady(true)
    render(() => <ReferralClaimSync />)
    storeReferralCode("abcd-2345")
    expect(mocks.claim).toHaveBeenCalledTimes(1)
  })

  it("tries once per page load and keeps the code after a server error", async () => {
    mocks.claim.mockResolvedValue({
      err: new Error("HTTP 503: down"),
    })
    storeReferralCode("abcd-2345")
    setUser({ uid: "u1" })
    setProfileReady(true)
    render(() => <ReferralClaimSync />)
    await flush()
    setProfileReady(false)
    setProfileReady(true)
    expect(mocks.claim).toHaveBeenCalledTimes(1)
    expect(getStoredReferralCode()).toBe("abcd-2345")
  })

  it("stores ?ref= from the boot URL", () => {
    window.history.replaceState(null, "", "/chat?ref=WXYZ-7777")
    render(() => <ReferralClaimSync />)
    expect(getStoredReferralCode()).toBe("wxyz-7777")
  })
})
