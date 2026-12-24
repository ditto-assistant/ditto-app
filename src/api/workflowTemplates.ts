import { z } from "zod"
import { OutlineBlockSchema, WorkflowPlanSchema } from "@/api/recipes"
import { RecipeWriteSpecSchema } from "@/api/recipeSpecSchema"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

// The starter-workflow catalog, served by the backend (single source:
// pkg/services/workflowtemplates) and resolved against this person's
// connections. The gallery, the workflow editor's picker and the chat's
// template card all read it.

/** How to connect an app: native Google (+ the service to enable), a
 * Composio toolkit, or a first-party install. */
export const TemplateConnectSchema = z.object({
  kind: z.enum(["google", "composio", "github", "slack", "native"]),
  appId: z.string().optional(),
  provider: z.string().optional(),
  service: z.string().optional(),
  toolkit: z.string().optional(),
})
export type TemplateConnect = z.infer<typeof TemplateConnectSchema>

export const TemplateRequirementSchema = z.object({
  app: z.string(),
  why: z.string().optional(),
  tools: z.array(z.string()).default([]),
  all: z.boolean().optional(),
  connect: TemplateConnectSchema.nullish(),
})
export type TemplateRequirement = z.infer<typeof TemplateRequirementSchema>

export const TemplateEnhancementSchema = TemplateRequirementSchema.extend({
  connected: z.boolean(),
})
export type TemplateEnhancement = z.infer<typeof TemplateEnhancementSchema>

export const WorkflowTemplateOfferSchema = z.object({
  id: z.string(),
  label: z.string(),
  category: z.string(),
  description: z.string(),
  // What the person ends up with, in a few words.
  outcome: z.string().optional().catch(undefined),
  // Among the few shown before any category is opened.
  featured: z.boolean().optional().catch(undefined),
  apps: z
    .array(z.string())
    .nullish()
    .transform((v) => v ?? []),
  schedule: z.object({ cronExpr: z.string() }).nullish(),
  ready: z.boolean(),
  missing: z
    .array(TemplateRequirementSchema)
    .nullish()
    .transform((v) => v ?? []),
  enhancements: z
    .array(TemplateEnhancementSchema)
    .nullish()
    .transform((v) => v ?? []),
  spec: RecipeWriteSpecSchema,
  // The plan the steps were assembled from, for a template written as one.
  // Saved with the workflow, it keeps the outline one whose parts can be
  // changed. Absent on a template written by hand as steps.
  plan: WorkflowPlanSchema.nullish()
    .catch(undefined)
    .transform((v) => v ?? undefined),
  // What the workflow does, as sentences (see WorkflowOutline).
  outline: z
    .array(OutlineBlockSchema)
    .nullish()
    .catch(undefined)
    .transform((v) => v ?? []),
})
export type WorkflowTemplateOffer = z.infer<typeof WorkflowTemplateOfferSchema>

export const WorkflowTemplatesResponseSchema = z.object({
  templates: z
    .array(WorkflowTemplateOfferSchema)
    .nullish()
    .transform((v) => v ?? []),
  categories: z
    .array(z.string())
    .nullish()
    .transform((v) => v ?? []),
})

export const WORKFLOW_TEMPLATES_QUERY_KEY = "workflow-templates"

/**
 * Re-resolve the catalog right after a connection changes. The backend caches
 * the tool catalog for a minute; `refresh=1` drops that cache so a template
 * waiting on the app the person just connected turns ready immediately.
 */
export function fetchFreshWorkflowTemplates(userId: string) {
  return fetchDittoAPIOrThrow(
    `/api/v2/users/${encodeURIComponent(userId)}/workflow-templates?refresh=1`,
    WorkflowTemplatesResponseSchema
  )
}
