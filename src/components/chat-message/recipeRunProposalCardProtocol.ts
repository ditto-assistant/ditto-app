import { z } from "zod"

/**
 * RecipeRunProposalSchema mirrors the backend recipeRunProposal emitted by the
 * in-chat apply_recipe tool (pkg/api/v2/chatv2-recipe-tool.go). The tool only
 * PROPOSES; this card runs the recipe when the user clicks Run
 * (POST .../recipes/{id}/run-now).
 */
export const RecipeRunProposalSchema = z.object({
  kind: z.literal("recipe_run_proposal"),
  status: z.string(),
  recipeId: z.string(),
  recipeName: z.string(),
  // Empty string is an explicit Personal Main scope. Missing legacy scope must
  // remain distinguishable and fail closed rather than silently becoming Main.
  kgId: z.string().optional(),
  stepSummary: z.array(z.string()).nullable().optional(),
  context: z.unknown().optional(),
  // Set when the run was started with the card: the user picked the workflow
  // in the composer, which is their go-ahead. The card then follows that run
  // from the start, and again after a reload.
  runId: z.string().optional(),
})

export type RecipeRunProposal = z.infer<typeof RecipeRunProposalSchema>
