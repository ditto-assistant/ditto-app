import { z } from "zod"

/**
 * `GET /api/v5/models/index` (CONTRACT R2.1): the product-line tree the quick
 * picks and the line view render from. Built server-side from every catalog
 * the caller can see and cached for a few minutes.
 */

const ModelIndexProviderSchema = z.object({
  provider: z.string(),
  /** The provider-specific catalog id (what `policy.model` may hold). */
  id: z.string(),
})

const ModelIndexModelSchema = z.object({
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

const ModelIndexFamilySchema = z.object({
  familyKey: z.string(),
  familyLabel: z.string(),
  generation: z.string().default(""),
  latestRelease: z.number().nullable().default(null),
  models: z.array(ModelIndexModelSchema).default([]),
})

const ModelIndexLineSchema = z.object({
  line: z.string(),
  vendor: z.string(),
  openWeights: z.boolean().default(false),
  latestRelease: z.number().nullable().default(null),
  families: z.array(ModelIndexFamilySchema).default([]),
})

export const ModelIndexResponseSchema = z.object({
  lines: z.array(ModelIndexLineSchema).default([]),
})

export type ModelIndexResponse = z.infer<typeof ModelIndexResponseSchema>

export const EMPTY_MODEL_INDEX: ModelIndexResponse = { lines: [] }

export type ModelIndexModel = z.infer<typeof ModelIndexModelSchema>

/**
 * Resolve a pinned model name (`policy.model` / an endpoint route target) to
 * its index entry: the canonical id or any provider-specific catalog id.
 * One pass over the tree; the index is small (hundreds of models) and cached.
 */
export function findModelIndexEntry(
  index: ModelIndexResponse | undefined,
  name: string
): ModelIndexModel | undefined {
  if (!index || !name) return undefined
  for (const line of index.lines) {
    for (const family of line.families) {
      for (const model of family.models) {
        if (model.canonicalId === name) return model
        if (model.providers.some((provider) => provider.id === name)) {
          return model
        }
      }
    }
  }
  return undefined
}
