import type { User } from "firebase/auth"
import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"

// Referral programme v1 (backend docs/referrals.md). Every amount is in tokens
// (1B internal credit units = $1) and every timestamp is RFC3339 or null.

export const REFERRALS_ME_PATH = "/api/v5/referrals/me"
const REFERRALS_CLAIM_PATH = "/api/v5/referrals/claim"

const REFERRAL_STATUSES = [
  "attributed",
  "converted",
  "qualified",
  "stayed",
  "expired",
  "disqualified",
] as const
export type ReferralStatus = (typeof REFERRAL_STATUSES)[number]

export function isReferralStatus(value: string): value is ReferralStatus {
  return (REFERRAL_STATUSES as readonly string[]).includes(value)
}

// Statuses stay plain strings on the wire so a status the backend adds later
// renders as "unknown" in one row instead of failing the whole page.
const TimestampSchema = z.string().nullable().optional()

const ReferralRewardSchema = z.object({
  planTier: z.number(),
  planName: z.string().default(""),
  planVersion: z.string().optional(),
  planKey: z.string().optional(),
  monthlyPriceCents: z.number().default(0),
  refereeTokens: z.number().default(0),
  referrerTokens: z.number().default(0),
  instantTokens: z.number().default(0),
  stayedTokens: z.number().default(0),
})

const ReferralTotalsSchema = z.object({
  earnedTokens: z.number().default(0),
  pendingTokens: z.number().default(0),
  attributed: z.number().default(0),
  converted: z.number().default(0),
  qualified: z.number().default(0),
})

const ReferralSchema = z.object({
  id: z.number(),
  status: z.string(),
  displayName: z.string().default(""),
  planName: z.string().optional(),
  planTier: z.number().default(0),
  attributedAt: z.string(),
  convertedAt: TimestampSchema,
  qualifiesAt: TimestampSchema,
  qualifiedAt: TimestampSchema,
  stayedAt: TimestampSchema,
  earnedTokens: z.number().default(0),
  pendingTokens: z.number().default(0),
})

const ReferralOfferSchema = z.object({
  planTier: z.number(),
  planName: z.string().default(""),
  refereeTokens: z.number().default(0),
})

const ReferredBySchema = z.object({
  inviter: z.string().default(""),
  status: z.string(),
  offer: z.array(ReferralOfferSchema).default([]),
})

export const ReferralsMeSchema = z.object({
  enabled: z.boolean(),
  code: z.string().default(""),
  link: z.string().default(""),
  rewards: z.array(ReferralRewardSchema).default([]),
  totals: ReferralTotalsSchema.default({
    earnedTokens: 0,
    pendingTokens: 0,
    attributed: 0,
    converted: 0,
    qualified: 0,
  }),
  referrals: z.array(ReferralSchema).default([]),
  referredBy: ReferredBySchema.nullable().default(null),
})

// `result` is a string, not an enum: any 200 is a terminal answer for the
// stored code, including a reason this client does not know yet.
export const ReferralClaimResponseSchema = z.object({
  result: z.string(),
  inviter: z.string().default(""),
})

const ReferralCodeInfoSchema = z.object({
  valid: z.boolean(),
  inviter: z.string().default(""),
  offer: z.array(ReferralOfferSchema).default([]),
})

export type ReferralReward = z.infer<typeof ReferralRewardSchema>
export type ReferralTotals = z.infer<typeof ReferralTotalsSchema>
export type Referral = z.infer<typeof ReferralSchema>
export type ReferralOffer = z.infer<typeof ReferralOfferSchema>
export type ReferredBy = z.infer<typeof ReferredBySchema>
export type ReferralsMe = z.infer<typeof ReferralsMeSchema>
export type ReferralClaimResponse = z.infer<typeof ReferralClaimResponseSchema>
export type ReferralCodeInfo = z.infer<typeof ReferralCodeInfoSchema>

// GET /api/v5/referrals/me is read through useReferrals (useDittoQuery with
// REFERRALS_ME_PATH + ReferralsMeSchema), so it has no imperative wrapper.

/**
 * POST /api/v5/referrals/claim: binds the caller as the code's referee.
 * `user` pins the request to the account that was signed in when the claim
 * started, so an account switch mid-request cannot claim for the other one.
 */
export function claimReferralCode(
  code: string,
  user?: User
): Promise<Result<ReferralClaimResponse>> {
  return fetchDittoAPI(REFERRALS_CLAIM_PATH, ReferralClaimResponseSchema, {
    method: "POST",
    body: { code },
    user,
  })
}

/** GET /api/v5/referrals/codes/{code}: public lookup for a signup banner. */
export function getReferralCodeInfo(
  code: string
): Promise<Result<ReferralCodeInfo>> {
  return fetchDittoAPI(
    `/api/v5/referrals/codes/${encodeURIComponent(code)}`,
    ReferralCodeInfoSchema
  )
}
