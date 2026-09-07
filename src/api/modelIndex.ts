import { z } from "zod"

/**
 * `GET /api/v5/models/index` (CONTRACT R2.1): the product-line tree the quick
 * picks and the line view render from. Built server-side from every catalog
 * the caller can see and cached for a few minutes.
 */

export const ModelIndexProviderSchema = z.object({
  provider: z.string(),
  /** The provider-specific catalog id (what `policy.model` may hold). */
  id: z.string(),
})

export const ModelIndexModelSchema = z.object({
  canonicalId: z.string(),
  displayName: z.string(),
  tier: z.string().default(""),
  tierLabel: z.string().default(""),
  tierRank: z.number().default(0),
  variants: z.array(z.string()).default([]),
  size: z.string().default(""),
  confidential: z.boolean().default(false),
  releaseTimestamp: z.number().nullable().default(null),
  providers: z.array(ModelIndexProviderSchema).default([]),
})

export const ModelIndexFamilySchema = z.object({
  familyKey: z.string(),
  familyLabel: z.string(),
  generation: z.string().default(""),
  latestRelease: z.number().nullable().default(null),
  models: z.array(ModelIndexModelSchema).default([]),
})

export const ModelIndexLineSchema = z.object({
  line: z.string(),
  vendor: z.string(),
  openWeights: z.boolean().default(false),
  latestRelease: z.number().nullable().default(null),
  families: z.array(ModelIndexFamilySchema).default([]),
})

export const ModelIndexResponseSchema = z.object({
  lines: z.array(ModelIndexLineSchema).default([]),
})

export type ModelIndexProvider = z.infer<typeof ModelIndexProviderSchema>
export type ModelIndexModel = z.infer<typeof ModelIndexModelSchema>
export type ModelIndexFamily = z.infer<typeof ModelIndexFamilySchema>
export type ModelIndexLine = z.infer<typeof ModelIndexLineSchema>
export type ModelIndexResponse = z.infer<typeof ModelIndexResponseSchema>

export const EMPTY_MODEL_INDEX: ModelIndexResponse = { lines: [] }
