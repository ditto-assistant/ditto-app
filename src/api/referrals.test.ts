import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  claimReferralCode,
  getReferralCodeInfo,
  ReferralClaimResponseSchema,
  ReferralsMeSchema,
} from "./referrals"

const mockFetchDittoAPI = vi.fn()

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => mockFetchDittoAPI(...args),
}))

beforeEach(() => {
  mockFetchDittoAPI.mockReset()
  mockFetchDittoAPI.mockResolvedValue({ ok: {} })
})

describe("ReferralsMeSchema", () => {
  it("parses the contract, including null timestamps and referredBy", () => {
    const parsed = ReferralsMeSchema.parse({
      enabled: true,
      code: "abcd-2345",
      link: "https://heyditto.ai/r/abcd-2345",
      rewards: [
        {
          planTier: 1,
          planName: "Spark",
          monthlyPriceCents: 500,
          refereeTokens: 2_500_000_000,
          referrerTokens: 3_750_000_000,
          instantTokens: 1_500_000_000,
          stayedTokens: 937_500_000,
        },
      ],
      totals: {
        earnedTokens: 0,
        pendingTokens: 0,
        attributed: 1,
        converted: 0,
        qualified: 0,
      },
      referrals: [
        {
          id: 1,
          status: "attributed",
          displayName: "Sam K.",
          planTier: 0,
          attributedAt: "2026-09-27T00:00:00Z",
          convertedAt: null,
          qualifiesAt: null,
          qualifiedAt: null,
          stayedAt: null,
          earnedTokens: 0,
          pendingTokens: 0,
        },
      ],
      referredBy: {
        inviter: "maya",
        status: "attributed",
        offer: [{ planTier: 1, planName: "Spark", refereeTokens: 2.5e9 }],
      },
    })
    expect(parsed.referrals[0].convertedAt).toBeNull()
    expect(parsed.referredBy?.inviter).toBe("maya")
  })

  it("defaults the optional collections of a disabled caller", () => {
    const parsed = ReferralsMeSchema.parse({ enabled: false })
    expect(parsed).toMatchObject({
      enabled: false,
      code: "",
      link: "",
      rewards: [],
      referrals: [],
      referredBy: null,
    })
  })

  it("keeps an unknown status instead of rejecting the page", () => {
    const parsed = ReferralsMeSchema.parse({
      enabled: true,
      referrals: [{ id: 1, status: "paused", attributedAt: "2026-09-27" }],
    })
    expect(parsed.referrals[0].status).toBe("paused")
  })
})

describe("ReferralClaimResponseSchema", () => {
  it("accepts any result string", () => {
    expect(
      ReferralClaimResponseSchema.parse({ result: "future_reason" })
    ).toEqual({ result: "future_reason", inviter: "" })
  })
})

describe("referral API calls", () => {
  it("claims with a POST body and the pinned user", async () => {
    const user = { uid: "u1" } as never
    await claimReferralCode("abcd-2345", user)
    expect(mockFetchDittoAPI).toHaveBeenCalledWith(
      "/api/v5/referrals/claim",
      ReferralClaimResponseSchema,
      { method: "POST", body: { code: "abcd-2345" }, user }
    )
  })

  it("looks a code up on the public path, encoded", async () => {
    await getReferralCodeInfo("ab/cd")
    expect(mockFetchDittoAPI.mock.calls[0][0]).toBe(
      "/api/v5/referrals/codes/ab%2Fcd"
    )
  })
})
