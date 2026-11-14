import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/**
 * Dream Diff: a reviewable changeset of proposed memory edits
 * (backend pkg/services/dreamdiff, GET/POST /api/v5/dream-diff).
 * Nothing in memory changes until the person decides an item.
 */

export const DreamDiffKindSchema = z.enum([
  "merge",
  "contradiction",
  "stale",
  "promote",
])
export type DreamDiffKind = z.infer<typeof DreamDiffKindSchema>

export const DreamDiffSourceSchema = z.object({
  pairID: z.string(),
  at: z.string().optional(),
  text: z.string().default(""),
  missing: z.boolean().optional(),
})
export type DreamDiffSource = z.infer<typeof DreamDiffSourceSchema>

export const DreamDiffItemSchema = z.object({
  id: z.string(),
  kind: DreamDiffKindSchema,
  title: z.string(),
  detail: z.string().default(""),
  question: z.string().optional(),
  proposal: z.string().optional(),
  keepPairID: z.string().optional(),
  pairIDs: z.array(z.string()).default([]),
  status: z.enum(["pending", "accepted", "dismissed"]),
  retired: z.number().default(0),
  decidedAt: z.string().optional(),
  sources: z.array(DreamDiffSourceSchema).default([]),
})
export type DreamDiffItem = z.infer<typeof DreamDiffItemSchema>

export const DreamDiffChangesetSchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  dream: z.string().default(""),
  sampled: z.number().default(0),
  counts: z.object({
    merge: z.number().default(0),
    contradiction: z.number().default(0),
    stale: z.number().default(0),
    promote: z.number().default(0),
  }),
  pending: z.number().default(0),
  items: z.array(DreamDiffItemSchema).default([]),
})
export type DreamDiffChangeset = z.infer<typeof DreamDiffChangesetSchema>

export const DreamDiffResponseSchema = z.object({
  changeset: DreamDiffChangesetSchema.nullable(),
  reused: z.boolean().optional(),
})
export type DreamDiffResponse = z.infer<typeof DreamDiffResponseSchema>

const DreamDiffDecisionResponseSchema = z.object({
  item: DreamDiffItemSchema,
})

export type DreamDiffDecision = "accept" | "dismiss"

/** `?graph=<kgID>`, omitted for the person's main memory. */
export const dreamDiffQuery = (kgID?: string) =>
  kgID ? `?${new URLSearchParams({ graph: kgID })}` : ""

export const dreamDiffURL = (kgID?: string) =>
  `/api/v5/dream-diff${dreamDiffQuery(kgID)}`

export function runDreamDiff(kgID?: string) {
  return fetchDittoAPIOrThrow(
    `/api/v5/dream-diff/run${dreamDiffQuery(kgID)}`,
    DreamDiffResponseSchema,
    { method: "POST", body: {} }
  )
}

export async function decideDreamDiffItem(
  itemID: string,
  decision: DreamDiffDecision,
  kgID?: string,
  keepPairID?: string
): Promise<DreamDiffItem> {
  const res = await fetchDittoAPIOrThrow(
    `/api/v5/dream-diff/items/${encodeURIComponent(itemID)}/decision${dreamDiffQuery(kgID)}`,
    DreamDiffDecisionResponseSchema,
    { method: "POST", body: { decision, keepPairID } }
  )
  return res.item
}

/** Replaces one decided item in a cached changeset and recounts pending. */
export function withDecidedItem(
  changeset: DreamDiffChangeset,
  item: DreamDiffItem
): DreamDiffChangeset {
  const items = changeset.items.map((existing) => {
    if (existing.id !== item.id) return existing
    // A memory the decision retired comes back missing. Keep the text the
    // person just read so the hunk can show it struck through.
    const before = new Map(existing.sources.map((s) => [s.pairID, s]))
    return {
      ...item,
      sources: item.sources.map((source) =>
        source.missing && !source.text
          ? {
              ...source,
              text: before.get(source.pairID)?.text ?? "",
              at: source.at ?? before.get(source.pairID)?.at,
            }
          : source
      ),
    }
  })
  return {
    ...changeset,
    items,
    pending: items.filter((entry) => entry.status === "pending").length,
  }
}
