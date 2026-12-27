import { z } from "zod"

export const ComposioActionProposalSchema = z.object({
  kind: z.literal("composio_action_proposal"),
  proposalId: z.string().optional(),
  status: z.enum([
    "awaiting_confirmation",
    "pending",
    "executing",
    "approved",
    "denied",
    "failed",
    "expired",
  ]),
  message: z.string().default(""),
  spec: z.object({
    proposalId: z.string(),
    appName: z.string(),
    toolkitSlug: z.string(),
    actionName: z.string(),
    toolSlug: z.string(),
    account: z.string().optional(),
    arguments: z.record(z.string(), z.unknown()),
    expiresAt: z.string(),
    target: z
      .object({
        id: z.string(),
        name: z.string().optional(),
        kind: z.string(),
        mimeType: z.string().optional(),
      })
      .optional(),
  }),
})

export type ComposioActionProposal = z.infer<
  typeof ComposioActionProposalSchema
>
