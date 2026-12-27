import { z } from "zod"

const WorkflowRunApprovalItemSchema = z.object({
  source: z.string().default("recipe_action"),
  status: z.string().default("pending"),
  actionId: z.string().optional(),
  approvalId: z.string().optional(),
  runId: z.string().optional().default(""),
  recipeId: z.string().optional(),
  automationId: z.string().optional(),
  workflow: z.string().optional().default(""),
  toolName: z.string().default(""),
  toolTitle: z.string().optional(),
  summary: z.string().optional().default(""),
  tier: z.string().optional(),
  arguments: z.string().optional(),
})

export type WorkflowRunApprovalItem = z.infer<
  typeof WorkflowRunApprovalItemSchema
>

const WorkflowRunReportSchema = z.object({
  kind: z.literal("workflow_run_report"),
  provenance: z.object({
    recipeId: z.string().optional(),
    automationId: z.string().optional(),
    recipeName: z.string().default(""),
    runId: z.string().default(""),
    trigger: z.string().optional().default("manual"),
    status: z.string().default(""),
    wakeState: z.string().optional(),
    outcome: z.string().optional(),
  }),
  runHref: z.string().optional().default(""),
  runOutput: z.string().optional().default(""),
  wakeReason: z.string().optional(),
  errorMessage: z.string().optional(),
  savedFiles: z
    .array(z.string())
    .nullish()
    .transform((v) => v ?? []),
  pendingApprovals: z
    .array(WorkflowRunApprovalItemSchema)
    .nullish()
    .transform((v) => v ?? []),
})

export type WorkflowRunReport = z.infer<typeof WorkflowRunReportSchema>

export function parseWorkflowRunReport(
  value: unknown
): WorkflowRunReport | null {
  const result = WorkflowRunReportSchema.safeParse(value)
  return result.success ? result.data : null
}
