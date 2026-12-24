import type { User } from "firebase/auth"
import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"

export const CampaignRewardResponseSchema = z.object({
  reward: z.object({
    id: z.string(),
    campaign: z.string(),
    recipientEmail: z.string(),
    expiresAt: z.string(),
    status: z.string(),
    benefitKind: z.string(),
    benefitState: z.string().optional(),
    redeemedAt: z.string().optional(),
    benefitUntil: z.string().optional(),
    creditUnits: z.number(),
  }),
})
export type CampaignReward = z.infer<
  typeof CampaignRewardResponseSchema
>["reward"]
export function previewCampaignReward(token: string, user: User) {
  return fetchDittoAPI(
    "/api/v5/campaign-rewards/preview",
    CampaignRewardResponseSchema,
    { method: "POST", body: { token }, user, cache: "no-store" }
  )
}
export function redeemCampaignReward(token: string, user: User) {
  return fetchDittoAPI(
    "/api/v5/campaign-rewards/redeem",
    CampaignRewardResponseSchema,
    { method: "POST", body: { token }, user, cache: "no-store" }
  )
}
