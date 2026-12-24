// Referral programme fixtures for the simulator: Settings → Referrals shows a
// link, the reward table and one referral in every status, and the claim and
// public code lookup answer instead of falling through to the network.

const B = 1_000_000_000 // internal credit units per dollar

const SIMULATOR_REFERRAL_CODE = "mayr-2x7k"

const rewards = [
  {
    planTier: 101,
    planName: "Plus",
    monthlyPriceCents: 1900,
    dollars: 19,
    planVersion: "2026_10_actual_usage_v5",
    planKey: "solo",
  },
  {
    planTier: 102,
    planName: "Pro",
    monthlyPriceCents: 9700,
    dollars: 97,
    planVersion: "2026_10_actual_usage_v5",
    planKey: "pro",
  },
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
    planTier: 101,
    planName: "Plus",
    attributedAt: "2026-04-10T10:00:00Z",
    convertedAt: "2026-04-12T10:00:00Z",
    qualifiesAt: "2026-05-12T10:00:00Z",
    qualifiedAt: null,
    stayedAt: null,
    earnedTokens: rewards[0]!.instantTokens,
    pendingTokens:
      rewards[0]!.referrerTokens -
      rewards[0]!.instantTokens +
      rewards[0]!.stayedTokens,
  },
  {
    id: 4,
    status: "qualified",
    displayName: "Leo M.",
    planTier: 102,
    planName: "Pro",
    attributedAt: "2026-02-20T10:00:00Z",
    convertedAt: "2026-02-22T10:00:00Z",
    qualifiesAt: "2026-03-24T10:00:00Z",
    qualifiedAt: "2026-03-24T11:00:00Z",
    stayedAt: null,
    earnedTokens: rewards[1]!.referrerTokens,
    pendingTokens: rewards[1]!.stayedTokens,
  },
  {
    id: 3,
    status: "stayed",
    displayName: "Ana R.",
    planTier: 101,
    planName: "Plus",
    attributedAt: "2026-01-02T10:00:00Z",
    convertedAt: "2026-01-03T10:00:00Z",
    qualifiesAt: "2026-02-02T10:00:00Z",
    qualifiedAt: "2026-02-02T11:00:00Z",
    stayedAt: "2026-04-03T11:00:00Z",
    earnedTokens: rewards[0]!.referrerTokens + rewards[0]!.stayedTokens,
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
    planTier: 101,
    planName: "Plus",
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
