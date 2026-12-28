import { z } from "zod"
import { OutlineBlockSchema, WorkflowPlanSchema } from "@/api/recipes"
import { RecipeWriteSpecSchema } from "@/api/recipeSpecSchema"
import {
  TemplateEnhancementSchema,
  TemplateRequirementSchema,
} from "@/api/workflowTemplates"

/**
 * A workflow runs manually or on a schedule, and the model proposes both halves
 * on one card. When this is present, Apply creates the workflow AND the schedule
 * row that triggers it — the same reconciliation the Workflows editor performs,
 * so an in-chat scheduled workflow is indistinguishable from a hand-built one.
 */
const OutlineSchema = z.array(OutlineBlockSchema)

const ProposalScheduleSchema = z.object({
  runMode: z.enum(["cron", "once", "event"]),
  cronExpr: z.string().optional(),
  runAt: z.string().optional(),
  timezone: z.string().optional(),
  maxRuns: z
    .number()
    .finite()
    .transform((n) => Math.max(0, Math.floor(n)))
    .optional(),
  expiresAt: z.string().optional(),
  clearLimit: z.boolean().optional(),
  summary: z.string().optional(),
  // True for a cron schedule. The card leads with "Repeats" or "One time" so
  // the difference never hides inside the summary sentence.
  recurring: z.boolean().optional(),
})

export const RecipeApprovalProposalSchema = z.object({
  // "recipe_update_proposal" is the same card editing a workflow that already
  // exists: identical spec, but Apply PATCHes the recipeId instead of creating.
  kind: z.enum(["recipe_proposal", "recipe_update_proposal"]),
  status: z.string(),
  // Server-issued operation id makes a resumed result stable across retries.
  authoringOperationId: z.string().uuid().optional(),
  kgId: z.string().optional(),
  spec: RecipeWriteSpecSchema,
  schedule: ProposalScheduleSchema.nullable().optional(),
  // Present only on an update proposal: the saved workflow being replaced.
  recipeId: z.string().nullable().optional(),
  // Captured by the server with this proposal, never refreshed at Apply time.
  recipeUpdatedAt: z.string().nullable().optional(),
  // What the edit does to the workflow's schedule: "" leaves it exactly as it
  // is, "set" applies `schedule`, "clear" makes it run on demand. Only an update
  // carries this — on create, `schedule` alone says whether it is scheduled.
  scheduleAction: z.enum(["", "set", "clear"]).nullish(),
  // The row currently backing the schedule, so Apply knows whether to create,
  // update, or delete it rather than guessing.
  automationId: z.string().nullable().optional(),
  automationUpdatedAt: z.string().nullable().optional(),
  // The tool-call id of an earlier proposal this one revises. Set when the user
  // asked for a change before applying, so the thread keeps ONE live Apply
  // button instead of stacking cards that each create a separate workflow.
  supersedes: z.string().nullable().optional(),
  stepSummary: z.array(z.string()).nullable().optional(),
  // Older cards (and automation cards) carry plain-language warnings here; a
  // workflow proposal now names its auto-run tools in `autoApprove` instead,
  // so this renders only when a card actually sends it.
  implications: z.array(z.string()).nullable().optional(),
  // Each tool the workflow would run without asking, once, in the app's own
  // words ("reads web pages") with what kind of thing it does.
  autoApprove: z
    .array(
      z.object({
        tool: z.string(),
        label: z.string().default(""),
        effect: z.string().default(""),
      })
    )
    .nullish()
    .catch(undefined),
  // The tools the steps may call that a run parks for approval, classified by
  // the backend. Absent on proposals from an older backend.
  approvalTools: z.array(z.string()).nullable().optional(),
  // The private pages the workflow links to, found by the server. Saving the
  // card approves these. A page that is not the person's own has no title.
  pageLinks: z
    .array(
      z.object({
        title: z.string().default(""),
        // Any text: the card links only http(s) and shows the rest as text, so
        // a page can never be approved without being shown.
        url: z.string().default(""),
        fingerprint: z.string(),
      })
    )
    .nullish()
    .catch(undefined),
  // Stamped into the stored card when it is applied, so chat history (and the
  // assistant) know which workflow and schedule it created.
  appliedRecipeId: z.string().nullable().optional(),
  appliedAutomationId: z.string().nullable().optional(),
  // The run the applied card's Run now started last, written into the stored
  // card, so a reloaded card still follows and opens it.
  lastRunId: z.string().nullable().optional(),
  overlappingRunIds: z.string().nullish().catch(undefined),
  // Set when the card came from a template (use_workflow_template): the card
  // re-resolves it once the person connects an app it needs.
  templateId: z.string().nullable().optional(),
  // Connections the template needs that the person lacks; Create waits for
  // them, and each has a Connect button right on the card.
  missing: z.array(TemplateRequirementSchema).nullish(),
  // Optional connections the template uses when present (Slack delivery…).
  enhancements: z.array(TemplateEnhancementSchema).nullish(),
  // The built workflow as the sentences a person reads, the same ones the
  // Workflows page shows. Shown in place of the step list when present.
  outline: OutlineSchema.nullish().catch(undefined),
  // The plan the steps were assembled from, sent back with the save so the
  // workflow opens on its outline afterwards.
  plan: WorkflowPlanSchema.nullish().catch(undefined),
  // One sentence on what an edit changed.
  changeSummary: z.string().nullish(),
  // An edit asked for in chat is saved by the backend before the card is
  // drawn. `previous` is the workflow as it was, for Undo, and `appliedAt` the
  // workflow's updatedAt right after the edit: Undo is offered only while the
  // workflow still carries it, so it never rolls back a later change.
  previous: z
    .object({
      spec: RecipeWriteSpecSchema.nullish(),
      plan: WorkflowPlanSchema.nullish().catch(undefined),
      schedule: ProposalScheduleSchema.nullish(),
      scheduleChanged: z.boolean().optional(),
    })
    .nullish()
    .catch(undefined),
  appliedAt: z.string().nullish(),
})

export type RecipeApprovalProposal = z.infer<
  typeof RecipeApprovalProposalSchema
>

// Separate kind keeps older clients from treating an async result as a legacy
// recipe card whose Apply makes independent workflow and schedule requests.
export const WorkflowAuthoringProposalSchema = z.object({
  kind: z.literal("workflow_authoring_proposal"),
  proposal: RecipeApprovalProposalSchema.extend({
    authoringOperationId: z.string().uuid(),
    kgId: z.string(),
  }),
})

export function parseRecipeApprovalProposal(
  value: unknown
): RecipeApprovalProposal | null {
  const result = RecipeApprovalProposalSchema.safeParse(value)
  return result.success ? result.data : null
}
