import { z } from "zod"

/**
 * AutomationApprovalProposalSchema mirrors the backend automationProposal
 * emitted by the in-chat create_automation tool
 * (pkg/api/v2/chatv2-automation-tool.go). The tool only PROPOSES; this card
 * creates the automation when the user clicks Apply (POST .../automations).
 */
const AutomationWriteSpecSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  // Workspace binding stamped by the backend proposal (the active chat graph;
  // "" = main). Must be declared explicitly — zod strips unknown keys, so
  // without this the Apply spread would silently drop the binding and the
  // automation would be created in the main workspace.
  kgId: z.string().optional(),
  // The backend serializes *bool as null when unset (json:"enabled", no
  // omitzero), so accept null — otherwise the whole proposal fails to parse and
  // the card silently falls back to the raw JSON tool-result view.
  enabled: z.boolean().nullable().optional(),
  triggerType: z.enum(["cron", "once"]),
  cronExpr: z.string().optional(),
  timezone: z.string().optional(),
  runAt: z.string().nullable().optional(),
  executionMode: z.enum(["agentic", "script", "recipe"]),
  goal: z.string().optional(),
  script: z.string().optional(),
  recipeId: z.string().optional(),
  model: z.string().optional(),
  // Nil Go slices serialize as null (e.g. an automation allowed to use all
  // tools), so accept null and normalize to [] rather than failing to parse.
  allowedTools: z
    .array(z.string())
    .nullable()
    .optional()
    .transform((v) => v ?? []),
  autoApproveTools: z
    .array(z.string())
    .nullable()
    .optional()
    .transform((v) => v ?? []),
  maxCostMillicents: z.number().optional(),
  timeoutSeconds: z.number().optional(),
  maxToolCalls: z.number().optional(),
  maxTurns: z.number().optional(),
  budgetMillicents: z.number().optional(),
  maxRuns: z.number().optional(),
  disableOnFailureCount: z.number().optional(),
  startAt: z.string().nullable().optional(),
  expiresAt: z.string().nullable().optional(),
  // The proposal builder serializes the Go zero value when the model omits
  // concurrency_policy. The create endpoint treats "" as the default "skip",
  // so normalize it here instead of rejecting the otherwise valid proposal and
  // falling through to the raw JSON tool-result view.
  concurrencyPolicy: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.enum(["skip", "allow"]).optional()
  ),
})

export const AutomationApprovalProposalSchema = z.object({
  kind: z.literal("automation_proposal"),
  status: z.string(),
  spec: AutomationWriteSpecSchema,
  scheduleSummary: z.string().default(""),
  implications: z.array(z.string()).nullable().optional(),
})

export type AutomationApprovalProposal = z.infer<
  typeof AutomationApprovalProposalSchema
>
