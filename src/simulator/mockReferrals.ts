// Referral programme fixtures for the simulator: Settings → Referrals shows a
// link, the reward table and one referral in every status, and the claim and
// public code lookup answer instead of falling through to the network.

const B = 1_000_000_000 // internal credit units per dollar

const SIMULATOR_REFERRAL_CODE = "mayr-2x7k"

const rewards = [
  {
    planTier: 101,
    planName: "Solo",
    monthlyPriceCents: 1900,
    dollars: 19,
    planVersion: "2026_10_flexible_credits_v4",
    planKey: "solo",
  },
  {
    planTier: 102,
    planName: "Pro",
    monthlyPriceCents: 9700,
    dollars: 97,
    planVersion: "2026_10_flexible_credits_v4",
    planKey: "pro",
  },
  {
    planTier: 103,
    planName: "Business",
    monthlyPriceCents: 2500,
    dollars: 25,
    planVersion: "2026_10_flexible_credits_v4",
    planKey: "business",
  },
  { planTier: 1, planName: "Spark", monthlyPriceCents: 500, dollars: 5 },
  { planTier: 2, planName: "Strong", monthlyPriceCents: 1000, dollars: 10 },
  { planTier: 3, planName: "Hero", monthlyPriceCents: 2000, dollars: 20 },
  { planTier: 4, planName: "Legend", monthlyPriceCents: 10000, dollars: 100 },
].map(({ dollars, ...tier }) => {
  // Referee 50% of the monthly price, referrer 75%, split 40/60, Stayed Bonus
  // 25% of the referrer base (backend docs/referrals.md).
  const referrerTokens = dollars * 0.75 * B
  return {
    ...tier,
    refereeTokens: dollars * 0.5 * B,
    referrerTokens,
    instantTokens: referrerTokens * 0.4,
    stayedTokens: referrerTokens * 0.25,
  }
})

const referrals = [
  {
    id: 6,
    status: "attributed",
    displayName: "Sam K.",
    planTier: 0,
    attributedAt: "2026-04-28T10:00:00Z",
    convertedAt: null,
    qualifiesAt: null,
    qualifiedAt: null,
    stayedAt: null,
    earnedTokens: 0,
    pendingTokens: 0,
  },
  {
    id: 5,
    status: "converted",
    displayName: "Priya N.",
    planTier: 2,
    attributedAt: "2026-04-10T10:00:00Z",
    convertedAt: "2026-04-12T10:00:00Z",
    qualifiesAt: "2026-05-12T10:00:00Z",
    qualifiedAt: null,
    stayedAt: null,
    earnedTokens: 3 * B,
    pendingTokens: 4.5 * B + 1.875 * B,
  },
  {
    id: 4,
    status: "qualified",
    displayName: "Leo M.",
    planTier: 3,
    attributedAt: "2026-02-20T10:00:00Z",
    convertedAt: "2026-02-22T10:00:00Z",
    qualifiesAt: "2026-03-24T10:00:00Z",
    qualifiedAt: "2026-03-24T11:00:00Z",
    stayedAt: null,
    earnedTokens: 15 * B,
    pendingTokens: 3.75 * B,
  },
  {
    id: 3,
    status: "stayed",
    displayName: "Ana R.",
    planTier: 1,
    attributedAt: "2026-01-02T10:00:00Z",
    convertedAt: "2026-01-03T10:00:00Z",
    qualifiesAt: "2026-02-02T10:00:00Z",
    qualifiedAt: "2026-02-02T11:00:00Z",
    stayedAt: "2026-04-03T11:00:00Z",
    earnedTokens: 3.75 * B + 0.9375 * B,
    pendingTokens: 0,
  },
  {
    id: 2,
    status: "expired",
    displayName: "Chris D.",
    planTier: 0,
    attributedAt: "2025-12-01T10:00:00Z",
    convertedAt: null,
    qualifiesAt: null,
    qualifiedAt: null,
    stayedAt: null,
    earnedTokens: 0,
    pendingTokens: 0,
  },
  {
    id: 1,
    status: "disqualified",
    displayName: "Jo T.",
    planTier: 2,
    attributedAt: "2025-11-15T10:00:00Z",
    convertedAt: "2025-11-16T10:00:00Z",
    qualifiesAt: "2025-12-16T10:00:00Z",
    qualifiedAt: null,
    stayedAt: null,
    earnedTokens: 0,
    pendingTokens: 0,
  },
]

const sum = (key: "earnedTokens" | "pendingTokens") =>
  referrals.reduce((total, referral) => total + referral[key], 0)

const count = (...statuses: string[]) =>
  referrals.filter((referral) => statuses.includes(referral.status)).length

export const simulatorReferralsMe = () => ({
  enabled: true,
  code: SIMULATOR_REFERRAL_CODE,
  link: `https://heyditto.ai/r/${SIMULATOR_REFERRAL_CODE}`,
  rewards,
  totals: {
    earnedTokens: sum("earnedTokens"),
    pendingTokens: sum("pendingTokens"),
    attributed: referrals.length,
    converted: count("converted", "qualified", "stayed"),
    qualified: count("qualified", "stayed"),
  },
  referrals,
  // The demo user subscribes already, so nobody invited them.
  referredBy: null,
})

const offer = rewards.map(({ planTier, planName, refereeTokens }) => ({
  planTier,
  planName,
  refereeTokens,
}))

export const simulatorReferralCodeInfo = (code: string) => ({
  valid: code === SIMULATOR_REFERRAL_CODE,
  inviter: code === SIMULATOR_REFERRAL_CODE ? "mayarivera" : "",
  offer: code === SIMULATOR_REFERRAL_CODE ? offer : [],
})

// The demo account is not new, so a claim answers the way the backend would.
export const simulatorReferralClaim = () => ({
  result: "not_new",
  inviter: "",
})
