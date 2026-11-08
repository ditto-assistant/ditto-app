import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"
import { DittoHTTPError, getErrorCode } from "@/types/errors"

// Space templates (DITTO-1589). A template is a published, versioned snapshot
// of a Space someone manages; spawning one creates a brand-new Space from that
// snapshot. The backend owns the manifest, so the preview here is exactly what
// a spawn creates and what it leaves behind (`excluded`).
//
// Routes (flag `space_templates`):
//   GET    /api/v5/space-templates            → { templates }
//   GET    /api/v5/space-templates/{id}       → TemplatePreview (latest version)
//   POST   /api/v5/space-templates            → publish / republish / dry run
//   DELETE /api/v5/space-templates/{id}       → retire (idempotent)
//   POST   /api/v5/space-templates/{id}/spawn → SpawnResult (Idempotency-Key)

export const SPACE_TEMPLATES_PATH = "/api/v5/space-templates"

// Go encodes an empty slice as null; read both as an empty list.
const list = <T extends z.ZodType>(item: T) =>
  z
    .array(item)
    .nullish()
    .transform((v) => v ?? [])

const count = z.number().int().nonnegative().catch(0)

export const TemplateVisibilitySchema = z.enum(["private", "company"])
export type TemplateVisibility = z.infer<typeof TemplateVisibilitySchema>

export const TemplateCountsSchema = z.object({
  agents: count,
  docs: count,
  workflows: count,
  schedules: count,
  connectorRequirements: count,
})
export type TemplateCounts = z.infer<typeof TemplateCountsSchema>

const EMPTY_COUNTS: TemplateCounts = {
  agents: 0,
  docs: 0,
  workflows: 0,
  schedules: 0,
  connectorRequirements: 0,
}

export const TemplateSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  visibility: TemplateVisibilitySchema,
  companyId: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  companyName: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  latestVersion: z.number().int(),
  canManage: z.boolean().default(false),
  // Present only for people who can manage the template.
  sourceSpace: z
    .object({ appID: z.string(), name: z.string().default("") })
    .nullish()
    .transform((v) => v ?? undefined),
  sourceArchived: z.boolean().default(false),
  retired: z.boolean().default(false),
  spawnable: z.boolean(),
  counts: TemplateCountsSchema.nullish().transform((v) => v ?? EMPTY_COUNTS),
  updatedAt: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
})
export type TemplateSummary = z.infer<typeof TemplateSummarySchema>

export const ConnectorRequirementSchema = z.object({
  // "composio" (an app) or "connection" (another MCP connection prefix).
  kind: z.string(),
  app: z.string(),
  label: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  tools: list(z.string()),
  usedBy: list(
    z.object({
      kind: z.string(),
      name: z.string(),
    })
  ),
})
export type ConnectorRequirement = z.infer<typeof ConnectorRequirementSchema>

export const TemplateAgentSchema = z.object({
  key: z.string(),
  name: z.string(),
  model: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  // "all" or "limited"; anything newer reads as limited.
  toolAccess: z.string().catch("limited"),
  toolCount: count,
  approvalToolCount: count,
  noteCount: count,
  safetyRuleCount: count,
  instructions: list(z.object({ title: z.string() })),
})
export type TemplateAgent = z.infer<typeof TemplateAgentSchema>

export const TemplateDocSchema = z.object({
  key: z.string(),
  path: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  title: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  type: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  bytes: count,
  agentName: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  excerpt: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
})
export type TemplateDoc = z.infer<typeof TemplateDocSchema>

export const TemplateWorkflowSchema = z.object({
  key: z.string(),
  name: z.string(),
  description: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  stepCount: count,
})
export type TemplateWorkflow = z.infer<typeof TemplateWorkflowSchema>

export const TemplateScheduleSchema = z.object({
  key: z.string(),
  name: z.string(),
  workflowName: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  trigger: z.string(),
  cronExpr: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  timezone: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  runAt: z
    .string()
    .nullish()
    .transform((v) => v ?? null),
  // Always true today: a spawned schedule never runs until someone turns it on.
  startsPaused: z.boolean().default(true),
})
export type TemplateSchedule = z.infer<typeof TemplateScheduleSchema>

export const TemplateExclusionSchema = z.object({
  kind: z.string(),
  count: count,
  reason: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
})
export type TemplateExclusion = z.infer<typeof TemplateExclusionSchema>

export const TemplatePreviewSchema = z.object({
  template: TemplateSummarySchema,
  version: z.number().int(),
  publishedAt: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  manifestSha256: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  space: z.object({
    name: z.string(),
    description: z
      .string()
      .nullish()
      .transform((v) => v ?? ""),
  }),
  agents: list(TemplateAgentSchema),
  docs: list(TemplateDocSchema),
  workflows: list(TemplateWorkflowSchema),
  schedules: list(TemplateScheduleSchema),
  connectorRequirements: list(ConnectorRequirementSchema),
  excluded: list(TemplateExclusionSchema),
})
export type TemplatePreview = z.infer<typeof TemplatePreviewSchema>

export const SpaceTemplateListSchema = z.object({
  templates: list(TemplateSummarySchema),
})
export type SpaceTemplateList = z.infer<typeof SpaceTemplateListSchema>

export const PublishTemplateResponseSchema = z.object({
  dryRun: z.boolean().default(false),
  // Absent on a dry run.
  template: TemplateSummarySchema.nullish().transform((v) => v ?? undefined),
  version: z
    .number()
    .int()
    .nullish()
    .transform((v) => v ?? undefined),
  // True when the snapshot equals the latest version: no new version was made.
  unchanged: z.boolean().default(false),
  preview: TemplatePreviewSchema,
})
export type PublishTemplateResponse = z.infer<
  typeof PublishTemplateResponseSchema
>

export const UnpublishTemplateResponseSchema = z.object({
  template: TemplateSummarySchema,
})
export type UnpublishTemplateResponse = z.infer<
  typeof UnpublishTemplateResponseSchema
>

const CreatedItemSchema = z.object({
  key: z.string(),
  id: z.string(),
  name: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
})

export const SpawnResultSchema = z.object({
  // True when this Idempotency-Key already created the Space: same Space back.
  replayed: z.boolean().default(false),
  space: z.object({
    appID: z.string(),
    kgID: z
      .string()
      .nullish()
      .transform((v) => v ?? ""),
    name: z.string(),
    slug: z
      .string()
      .nullish()
      .transform((v) => v ?? ""),
    ownerCompanyID: z
      .string()
      .nullish()
      .transform((v) => v ?? ""),
  }),
  template: z.object({
    id: z.string(),
    name: z.string(),
    version: z.number().int(),
  }),
  created: z
    .object({
      agents: list(CreatedItemSchema),
      docs: list(
        z.object({
          key: z.string(),
          id: z.string(),
          path: z
            .string()
            .nullish()
            .transform((v) => v ?? ""),
        })
      ),
      workflows: list(CreatedItemSchema),
      schedules: list(
        CreatedItemSchema.extend({ paused: z.boolean().default(true) })
      ),
    })
    .nullish()
    .transform(
      (v) =>
        v ?? {
          agents: [],
          docs: [],
          workflows: [],
          schedules: [],
        }
    ),
  connectorRequirements: list(ConnectorRequirementSchema),
})
export type SpawnResult = z.infer<typeof SpawnResultSchema>

export interface PublishTemplateInput {
  spaceAppId: string
  name?: string
  description?: string
  visibility: TemplateVisibility
  workflowIds?: string[]
  dryRun?: boolean
}

export interface SpawnTemplateInput {
  name?: string
  /** Create the Space in this organization (the caller must manage it). */
  companyId?: string
  /** Defaults to the latest version. */
  version?: number
}

/** One template's route, shared by the API calls and the preview query. */
export const spaceTemplatePath = (id: string) =>
  `${SPACE_TEMPLATES_PATH}/${encodeURIComponent(id)}`

export function listSpaceTemplates(): Promise<Result<SpaceTemplateList>> {
  return fetchDittoAPI(SPACE_TEMPLATES_PATH, SpaceTemplateListSchema)
}

export function getSpaceTemplate(id: string): Promise<Result<TemplatePreview>> {
  return fetchDittoAPI(spaceTemplatePath(id), TemplatePreviewSchema)
}

export function publishSpaceTemplate(
  body: PublishTemplateInput
): Promise<Result<PublishTemplateResponse>> {
  return fetchDittoAPI(SPACE_TEMPLATES_PATH, PublishTemplateResponseSchema, {
    method: "POST",
    body,
  })
}

export function unpublishSpaceTemplate(
  id: string
): Promise<Result<UnpublishTemplateResponse>> {
  return fetchDittoAPI(spaceTemplatePath(id), UnpublishTemplateResponseSchema, {
    method: "DELETE",
  })
}

/**
 * Create a Space from a template. `idempotencyKey` is required by the backend:
 * retrying the SAME submission with the same key replays it (the same Space
 * comes back with `replayed: true`) instead of creating a second one.
 */
export function spawnSpaceTemplate(
  id: string,
  body: SpawnTemplateInput,
  idempotencyKey: string
): Promise<Result<SpawnResult>> {
  return fetchDittoAPI(`${spaceTemplatePath(id)}/spawn`, SpawnResultSchema, {
    method: "POST",
    body,
    headers: { "Idempotency-Key": idempotencyKey },
  })
}

/** At most this many secret findings are listed back to the person. */
const MAX_SECRET_FINDINGS = 8

/**
 * The distinct, displayable paths of a `template_contains_secret` refusal's
 * `params.findings[].path`, from a typed backend error, any HTTP error with a
 * payload, or a plain error object. Only paths are read: the backend never
 * sends the value, and rule names are not shown.
 */
function secretFindingPaths(error: unknown): string[] {
  if (getErrorCode(error) !== "template_contains_secret") return []
  const payload =
    error instanceof DittoHTTPError
      ? error.payload
      : error && typeof error === "object"
        ? error
        : undefined
  const params =
    payload && typeof payload === "object"
      ? (payload as { params?: { findings?: unknown } }).params
      : undefined
  const findings = params?.findings
  if (!Array.isArray(findings)) return []
  const paths: string[] = []
  for (const finding of findings) {
    const path =
      finding && typeof finding === "object"
        ? (finding as { path?: unknown }).path
        : undefined
    if (typeof path !== "string") continue
    const trimmed = path.trim()
    if (!trimmed || trimmed.length > 200 || paths.includes(trimmed)) continue
    paths.push(trimmed)
  }
  return paths
}

/** The paths to list back to the person (at most MAX_SECRET_FINDINGS). */
export function templateSecretFindingPaths(error: unknown): string[] {
  return secretFindingPaths(error).slice(0, MAX_SECRET_FINDINGS)
}

/** How many distinct paths the error named in all, for "and N more". */
export function templateSecretFindingCount(error: unknown): number {
  return secretFindingPaths(error).length
}
