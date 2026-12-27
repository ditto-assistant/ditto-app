import { z } from "zod"

const BrowserTargetSchema = z.object({
  element_id: z.string().optional(),
  selector: z.string().optional(),
  role: z.string().optional(),
  name: z.string().optional(),
  text: z.string().optional(),
})

const BrowserActionProposalSchema = z.object({
  kind: z.literal("browser_action_proposal"),
  status: z.literal("awaiting_confirmation"),
  confirmationToken: z.string(),
  action: z.string(),
  classification: z.literal("externally_consequential"),
  dry_run: z.object({
    action: z.string(),
    target: BrowserTargetSchema,
    description: z.string(),
  }),
})

export type BrowserActionProposal = z.infer<typeof BrowserActionProposalSchema>

export function parseBrowserActionProposal(
  value: unknown
): BrowserActionProposal | null {
  const result = BrowserActionProposalSchema.safeParse(value)
  return result.success ? result.data : null
}
