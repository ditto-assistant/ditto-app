import { flush } from "solid-js"
/// <reference lib="dom" />
import { cleanup, render } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getStoredReferralCode, referralSignupPath } from "@/lib/referralCode"
import ReferralLanding from "./ReferralLanding"

const mocks = vi.hoisted(() => ({
  code: "",
  navigate: vi.fn(),
  loading: (() => false) as () => boolean,
  user: (() => null) as () => { uid: string } | null,
}))

vi.mock("@solidjs/router", () => ({
  useParams: () => ({ code: mocks.code }),
  useNavigate: () => mocks.navigate,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: mocks.user, isLoading: mocks.loading }),
}))

vi.mock("@/components/ui/loading/PageLoader", () => ({
  default: () => <div>Loading</div>,
}))

beforeEach(() => {
  localStorage.clear()
  mocks.navigate.mockReset()
  mocks.loading = () => false
  mocks.user = () => null
})
afterEach(cleanup)

describe("ReferralLanding", () => {
  it("stores the code and sends a signed-out visitor to signup", () => {
    mocks.code = "ABCD-2345"
    render(() => <ReferralLanding />)
    expect(getStoredReferralCode()).toBe("abcd-2345")
    expect(mocks.navigate).toHaveBeenCalledWith(referralSignupPath(), {
      replace: true,
    })
  })

  it("sends a signed-in visitor home, leaving the claim to the sync", () => {
    mocks.code = "abcd-2345"
    mocks.user = () => ({ uid: "u1" })
    render(() => <ReferralLanding />)
    expect(getStoredReferralCode()).toBe("abcd-2345")
    expect(mocks.navigate).toHaveBeenCalledWith("/", { replace: true })
  })

  it("waits for auth before choosing a destination", () => {
    const [loading, setLoading] = createSignal(true)
    mocks.loading = loading
    mocks.code = "abcd-2345"
    render(() => <ReferralLanding />)
    expect(mocks.navigate).not.toHaveBeenCalled()
    setLoading(false)
    flush()
    expect(mocks.navigate).toHaveBeenCalledWith(referralSignupPath(), {
      replace: true,
    })
  })

  it("drops an invalid code but still moves on", () => {
    mocks.code = "not-a-code!"
    render(() => <ReferralLanding />)
    expect(getStoredReferralCode()).toBeNull()
    expect(mocks.navigate).toHaveBeenCalledTimes(1)
  })
})
