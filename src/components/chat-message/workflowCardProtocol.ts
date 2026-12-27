import { z } from "zod"

/**
 * WorkflowCardSchema mirrors the backend workflowCard
 * (pkg/api/v2/chatv2-workflow-card.go): a SAVED workflow, drawn by
 * show_workflow, or by create_workflow when the user asked for a workflow they
 * already have (alreadyExists). The fields are a snapshot; the card reads the
 * workflow's live state so a card drawn earlier never offers a stale button.
 */
export const WorkflowCardSchema = z.object({
  kind: z.literal("workflow_card"),
  recipeId: z.string(),
  automationId: z.string().optional(),
  name: z.string(),
  // Empty string is the user's main workspace, like recipe_run_proposal.
  kgId: z.string().default(""),
  description: z.string().optional(),
  schedule: z.string().optional(),
  state: z.enum(["active", "paused", "manual"]),
  alreadyExists: z.boolean().optional(),
  // The run this card's Run now started last, written into the stored card,
  // so a reloaded card still follows and opens it (DITTO-1227).
  lastRunId: z.string().nullish(),
  overlappingRunIds: z.string().nullish().catch(undefined),
})

export type WorkflowCardData = z.infer<typeof WorkflowCardSchema>
