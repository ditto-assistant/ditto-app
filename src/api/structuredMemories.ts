import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/** Labeled memories of a space (`/api/v5/structured-memories`). */

export const MEMORY_KINDS = [
  "decision",
  "constraint",
  "standing_rule",
  "plan",
  "outcome",
  "note",
] as const
export type MemoryKind = (typeof MEMORY_KINDS)[number]

const LabelsSchema = z.object({
  /** 1 to 10; 0 when nobody set one. */
  importance: z.number().default(0),
  // A kind this build does not know is shown as a note.
  kind: z.enum(MEMORY_KINDS).catch("note").default("note"),
  /** GitHub repositories as owner/name. */
  repos: z
    .array(z.string())
    .nullish()
    .transform((repos) => repos ?? []),
  /** The agent that wrote it, by its own account. */
  agent: z.string().default(""),
})

const AuthorSchema = z.object({ uid: z.string(), name: z.string().default("") })

export const StructuredMemorySchema = LabelsSchema.extend({
  id: z.string(),
  title: z.string(),
  preview: z.string().default(""),
  timestamp: z.coerce.date(),
  /** The connected client the save came through, as the server saw it. */
  harness: z.string().default(""),
  /** The signed-in person who saved it. */
  author: AuthorSchema,
  canEdit: z.boolean().default(false),
})
export type StructuredMemory = z.infer<typeof StructuredMemorySchema>

export const StructuredMemoryListSchema = z.object({
  /** Most important first. */
  memories: z.array(StructuredMemorySchema).default([]),
  repos: z.array(z.object({ name: z.string(), count: z.number() })).default([]),
  authors: z.array(AuthorSchema.extend({ count: z.number() })).default([]),
  total: z.number().default(0),
  partial: z.boolean().default(false),
})
export type StructuredMemoryList = z.infer<typeof StructuredMemoryListSchema>

export interface StructuredMemoryFilter {
  kind?: MemoryKind
  repo?: string
  author?: string
  minImportance?: number
}

export function structuredMemoriesUrl(
  kgId: string,
  filter: StructuredMemoryFilter
): string {
  const params = new URLSearchParams()
  if (kgId) params.set("graph", kgId)
  if (filter.kind) params.set("kind", filter.kind)
  if (filter.repo) params.set("repo", filter.repo)
  if (filter.author) params.set("author", filter.author)
  if (filter.minImportance)
    params.set("minImportance", String(filter.minImportance))
  const query = params.toString()
  return `/api/v5/structured-memories${query ? `?${query}` : ""}`
}

export interface MemoryLabelsPatch {
  importance?: number
  kind?: MemoryKind
  repos?: string[]
}

export function updateMemoryLabels(
  pairId: string,
  kgId: string,
  patch: MemoryLabelsPatch
) {
  const query = kgId ? `?${new URLSearchParams({ graph: kgId })}` : ""
  return fetchDittoAPIOrThrow(
    `/api/v5/structured-memories/${encodeURIComponent(pairId)}${query}`,
    LabelsSchema,
    { method: "PATCH", body: patch }
  )
}
