import { z } from "zod"

/**
 * WorkflowGuideSchema mirrors the backend's workflowGuide (run_workflow on a
 * workflow that runs as a conversation, chatv2-workflow-run.go). The result
 * carries the guide's instructions for the model; the card shows only that
 * the guide has started, never the instructions.
 */
export const WorkflowGuideSchema = z.object({
  kind: z.literal("workflow_guide"),
  recipeId: z.string(),
  recipeName: z.string(),
  description: z.string().optional(),
})

export type WorkflowGuide = z.infer<typeof WorkflowGuideSchema>
