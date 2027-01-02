import { z } from "zod"

// Apart from standingApprovals.ts because the approval cards' schemas need only
// this at startup; the rest is for the approval picker and Settings.

export const StandingScopeOptionSchema = z.object({
  level: z.string(),
  key: z.string().nullish(),
  actionKey: z.string().nullish(),
  actionLabel: z.string().nullish(),
  appName: z.string().nullish(),
  targetKind: z.string().nullish(),
  targetValue: z.string().nullish(),
  targetLabel: z.string().nullish(),
  category: z.string().nullish(),
  categoryLabel: z.string().nullish(),
  agentId: z.string().nullish(),
  label: z.string(),
  description: z.string().nullish(),
  scopeSummary: z.string().nullish(),
  requiresTtl: z.boolean().nullish(),
  defaultTtl: z.string().nullish(),
  recommended: z.boolean().nullish(),
  locked: z.boolean().nullish(),
  lockedReason: z.string().nullish(),
})

export type StandingScopeOption = z.infer<typeof StandingScopeOptionSchema>

/**
 * Narrow standing approval metadata attached to an approval card row
 * (tool_approvals or composio_action_proposals).
 */
export const StandingApprovalStatusSchema = z.object({
  eligible: z.boolean(),
  active: z.boolean(),
  grantId: z.string().nullish(),
  actionLabel: z.string().nullish(),
  appName: z.string().nullish(),
  targetKind: z.string().nullish(),
  targetLabel: z.string().nullish(),
  scopeLevel: z.string().nullish(),
  scopeSummary: z.string().nullish(),
  expiresAt: z.string().nullish(),
  category: z.string().nullish(),
  categoryLabel: z.string().nullish(),
  agentId: z.string().nullish(),
  agentLabel: z.string().nullish(),
  multiLevelEnabled: z.boolean().nullish(),
  options: z.array(StandingScopeOptionSchema).nullish(),
  allowedTtls: z.array(z.string()).nullish(),
  excluded: z.boolean().nullish(),
  excludedReason: z.string().nullish(),
  destructive: z.boolean().nullish(),
  outbound: z.boolean().nullish(),
})

export type StandingApprovalStatus = z.infer<
  typeof StandingApprovalStatusSchema
>
