import { z } from "zod"

// A receipt, not a live status view: older chat records stay unchanged when
// the operation finishes, and the agent posts the result in a new turn.
export const WorkflowAuthoringStartedSchema = z.object({
  kind: z.literal("workflow_authoring_started"),
  status: z.enum([
    "queued",
    "running",
    "completed",
    "failed",
    "outcome_unknown",
  ]),
  operation: z.enum(["create", "update"]),
  operation_id: z.string().uuid(),
})

export type WorkflowAuthoringStarted = z.infer<
  typeof WorkflowAuthoringStartedSchema
>
