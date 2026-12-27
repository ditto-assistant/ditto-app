import { z } from "zod"
import { safeExternalURL } from "@/lib/artifactTypes"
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

/** What sharing would do, or did, with one memory. */
export const SHARE_STATUSES = [
  "ready",
  "shared",
  "blocked",
  "unavailable",
] as const

const ShareOutcomeSchema = z.object({
  // A status this build does not know can't be approved.
  status: z.enum(SHARE_STATUSES).catch("unavailable"),
  /** Empty unless it is a web address, because it becomes a link. */
  url: z.string().default("").transform(safeExternalURL),
  /** What was found or is missing, in English. Never the memory's text. */
  reasons: z
    .array(z.string())
    .nullish()
    .transform((reasons) => reasons ?? []),
})
export type ShareOutcome = z.infer<typeof ShareOutcomeSchema>

const ShareCandidateSchema = StructuredMemorySchema.extend(
  ShareOutcomeSchema.shape
).extend({
  /** Attached files the link would show too. */
  files: z.number().default(0),
})
export type ShareCandidate = z.infer<typeof ShareCandidateSchema>

export const SharePreviewSchema = z.object({
  /** Set when the space is encrypted, so sharing keeps a readable copy. */
  notice: z.string().default(""),
  memories: z.array(ShareCandidateSchema).default([]),
  total: z.number().default(0),
  partial: z.boolean().default(false),
})

const ShareResultsSchema = z.object({
  results: z.array(ShareOutcomeSchema.extend({ id: z.string() })).default([]),
})

/** The server previews and shares this many memories at a time. */
export const SHARE_PAGE = 50

const SHARE_PATH = "/api/v5/structured-memories/share"

export function sharePreviewUrl(kgId: string, repos: string[], offset: number) {
  const params = new URLSearchParams({ graph: kgId })
  for (const repo of repos) params.append("repo", repo)
  if (offset) params.set("offset", String(offset))
  return `${SHARE_PATH}?${params}`
}

/** Gives the approved memories public links. The server checks each again. */
export function shareMemories(
  kgId: string,
  repos: string[],
  memoryIds: string[]
) {
  return fetchDittoAPIOrThrow(
    `${SHARE_PATH}?${new URLSearchParams({ graph: kgId })}`,
    ShareResultsSchema,
    { method: "POST", body: { repos, memoryIds } }
  )
}
