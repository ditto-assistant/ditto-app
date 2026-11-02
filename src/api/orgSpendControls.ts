import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

const credits = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
const usage = z.number().nonnegative().max(Number.MAX_SAFE_INTEGER)
const remaining = z
  .number()
  .min(-Number.MAX_SAFE_INTEGER)
  .max(Number.MAX_SAFE_INTEGER)
export const OrgSpendControlsSchema = z.object({
  orgCreditUnits: credits.optional(),
  orgCreditReservedUnits: credits.optional(),
  fundingBlockedReason: z
    .enum([
      "",
      "debt",
      "existing_plan",
      "payment_hold",
      "pending_refill",
      "reserved_work",
    ])
    .optional(),
  ownerFunded: z.boolean(),
  ownerUID: z.string(),
  periodStart: z.string(),
  periodEnd: z.string(),
  orgLimitCreditUnits: credits,
  orgLimitAutomatic: z.boolean().optional(),
  defaultMemberLimitCreditUnits: credits,
  defaultMemberLimitAutomatic: z.boolean().optional(),
  usedCreditUnits: usage,
  reservedCreditUnits: usage,
  remainingCreditUnits: remaining,
  members: z.array(
    z.object({
      userUID: z.string(),
      limitCreditUnits: credits,
      usedCreditUnits: usage,
      reservedCreditUnits: usage,
      remainingCreditUnits: remaining,
      override: z.boolean(),
    })
  ),
})
export type OrgSpendControls = z.infer<typeof OrgSpendControlsSchema>
export type OrgSpendControlChange = {
  orgLimitCreditUnits?: number
  orgLimitAutomatic?: boolean
  defaultMemberLimitCreditUnits?: number
  defaultMemberLimitAutomatic?: boolean
  memberLimits: Array<{ userUID: string; limitCreditUnits: number | null }>
}
export function orgSpendControlsURL(companyId: string) {
  return `/api/v5/companies/${encodeURIComponent(companyId)}/billing/spend-controls`
}
export function updateOrgSpendControls(
  companyId: string,
  settings: OrgSpendControlChange
) {
  return fetchDittoAPIOrThrow(
    (_userId) => orgSpendControlsURL(companyId),
    OrgSpendControlsSchema,
    { method: "PATCH", body: settings }
  )
}
