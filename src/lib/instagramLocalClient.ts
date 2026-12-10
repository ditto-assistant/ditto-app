import { z } from "zod"

/**
 * Renderer client for device-local Instagram posts.
 * The approval card collects photo paths on this computer. The cloud proposal
 * never carries cookies, and this module never reads browser storage for them.
 */

export const INSTAGRAM_CAPTION_MAX = 2200

export const InstagramPostProposalSpecSchema = z
  .object({
    proposalId: z.string().min(1),
    toolCallId: z.string().optional(),
    toolName: z.string().min(1),
    action: z.enum(["create_post", "schedule_post"]),
    caption: z.string(),
    scheduleAt: z.string().optional(),
    imageCountHint: z.number().int().min(1).max(10).optional(),
  })
  .strict()

export const InstagramPostProposalSchema = z.object({
  ok: z.boolean().optional(),
  kind: z.literal("instagram_post_proposal"),
  status: z.string(),
  executionTarget: z.literal("device_local").default("device_local"),
  neverAutoPost: z.boolean().default(true),
  requiresExplicitApproval: z.boolean().default(true),
  message: z.string().default(""),
  spec: InstagramPostProposalSpecSchema,
})

export type InstagramPostProposal = z.infer<typeof InstagramPostProposalSchema>

export function parseInstagramPostProposal(
  value: unknown
): InstagramPostProposal | null {
  const result = InstagramPostProposalSchema.safeParse(value)
  return result.success ? result.data : null
}

export function instagramCatalogConnection(signedIn: boolean): {
  connected: boolean
  status: "connected" | "available"
} {
  return signedIn
    ? { connected: true, status: "connected" }
    : { connected: false, status: "available" }
}

export function instagramLocalBridge() {
  if (typeof window === "undefined") return null
  return window.dittoDesktop?.instagramLocal ?? null
}
