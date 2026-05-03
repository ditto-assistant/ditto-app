import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { formatTimestamp } from "@/lib/time"
// Import shared types
import type { ContentV2, Memory } from "@/types/memory"
import type { StoredContentType } from "@/types/content"

// Re-export types for backwards compatibility
export type { Memory } from "@/types/memory"

// ============================================================================
// Zod schemas for ContentV2 (replaces z.any() — see issue #901)
// ============================================================================

function stringifyContentValue(value: unknown): string {
  if (value == null) return ""
  if (typeof value === "string") return value
  if (
    typeof value === "number" ||
    typeof value === "boolean" ||
    typeof value === "bigint"
  ) {
    return String(value)
  }

  try {
    const serialized = JSON.stringify(value)
    return typeof serialized === "string" ? serialized : String(value)
  } catch {
    return String(value)
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

function parseToolCallArgs(value: unknown): {
  args: Record<string, unknown>
  rawArguments?: string
} {
  if (isRecord(value)) return { args: value }

  if (typeof value !== "string") return { args: {} }

  const trimmed = value.trim()
  if (!trimmed) return { args: {}, rawArguments: value }

  try {
    const parsed = JSON.parse(trimmed)
    if (isRecord(parsed)) return { args: parsed }
  } catch {
    // Preserve malformed or streaming argument text for display.
  }

  return { args: {}, rawArguments: value }
}

const ToolCallDataSchema = z
  .object({
    id: z.string().optional().default(""),
    name: z.string().optional().default(""),
    args: z.unknown().optional(),
    rawArguments: z.string().optional(),
  })
  .passthrough()
  .transform(({ args, rawArguments, ...toolCall }) => {
    const parsed = parseToolCallArgs(args)

    return {
      ...toolCall,
      args: parsed.args,
      rawArguments: rawArguments ?? parsed.rawArguments,
    }
  })

const ToolCallResponseSchema = z
  .object({
    id: z.string().optional().default(""),
    output: z.unknown().optional().transform(stringifyContentValue),
  })
  .passthrough()

const OptionalContentStringSchema = z.string().optional().default("")

/** Validates ContentV2 objects from the backend. Uses z.string() for `type`
 *  to stay forward-compatible with new content types (audio MIME types, etc).
 *  Cast to ZodType<ContentV2> so downstream schemas infer the correct type. */
export const ContentV2Schema: z.ZodType<ContentV2> = z
  .object({
    type: z.string() as z.ZodType<StoredContentType>,
    content: OptionalContentStringSchema,
    toolCall: ToolCallDataSchema.optional(),
    toolCallResponse: ToolCallResponseSchema.optional(),
    annotations: z.unknown().optional(),
    id: z.string().optional(),
    originalFilename: z.string().optional(),
    alt: z.string().optional(),
    isStreaming: z.boolean().optional(),
  })
  .passthrough()

// ============================================================================
// V3 Memories API
// ============================================================================

export const MemorySchema: z.ZodType<Memory> = z.object({
  id: z.string(),
  score: z.number().optional().default(0),
  timestamp: z.coerce.date(),
  vector_distance: z.number().optional().default(0),
  depth: z.number().optional().default(0),
  similarity: z.number().optional(),
  children: z.array(z.lazy(() => MemorySchema)).optional(),
  input: z.array(ContentV2Schema).optional(),
  output: z.array(ContentV2Schema).optional(),
  seedMemories: z
    .array(
      z.object({
        pairID: z.string(),
        parent: z.string().optional(),
        preview: z.string().optional(),
        timestamp: z.string().optional(),
        cosineSim: z.number().optional(),
        recencyScore: z.number().optional(),
        frequencyScore: z.number().optional(),
        compositeScore: z.number().optional(),
      })
    )
    .optional(),
  retrievalMetadata: z
    .object({
      w1Similarity: z.number(),
      w2Recency: z.number(),
      w3Frequency: z.number(),
      predictedIntent: z.string(),
    })
    .optional(),
  feedbackType: z.enum(["like", "dislike"]).optional(),
  feedbackComment: z.string().optional(),
  hasImages: z.boolean().optional(),
  imageUrls: z.array(z.string()).optional(),
})

const MemoriesResponseSchema = z.object({
  memories: z.array(MemorySchema).nullable(),
})

// Schema that extracts memories array and handles null
const MemoryArraySchema = MemoriesResponseSchema.transform(
  (data) => data.memories ?? []
)

/**
 * Get a memory and its related memories by pairID.
 * GET endpoint - browser cacheable for 24 hours.
 *
 * @example
 * const result = await getMemoryById("userId", "pairId123")
 */
export async function getMemoryById(
  pairID: string,
  options: { stripImages?: boolean } = {}
) {
  const params = new URLSearchParams()
  if (options.stripImages) {
    params.set("stripImages", "true")
  }
  const queryString = params.toString()
  const url = (userId: string) =>
    `/api/v3/users/${userId}/memories/${pairID}${queryString ? `?${queryString}` : ""}`
  return await fetchDittoAPIOrThrow(url, MemoryArraySchema)
}

// ============================================================================
// Combined Search with Details (full response)
// ============================================================================

// Schema for pair subject in search response
const SearchWithDetailsPairSubjectSchema = z.object({
  id: z.string(),
  subjectText: z.string(),
  description: z.string().optional(),
  pairCount: z.number().default(0),
  isKeySubject: z.boolean(),
})

// Schema for pair details in search response
const SearchWithDetailsPairSchema = z
  .object({
    id: z.string(),
    firestorePairId: z.string().optional(),
    title: z.string().nullable().optional(),
    description: z.string().nullable().optional(),
    timestamp: z.string().nullable(),
    subjects: z.array(SearchWithDetailsPairSubjectSchema).default([]),
  })
  .transform((data) => ({
    ...data,
    title: data.title ?? "Memory",
    description: data.description ?? "",
    timestampFormatted: formatTimestamp(data.timestamp),
  }))

// Schema for external memories (from MCP save_memory)
const ExternalMemorySchema = z.object({
  id: z.string(),
  content: z.string(),
  source: z.string(),
  sourceContext: z.string().optional(),
  description: z.string().optional(),
  timestamp: z.string(),
  similarity: z.number().optional(),
})

export type ExternalMemory = z.infer<typeof ExternalMemorySchema>

// Schema for paginated external memories list
const ExternalMemoryListResultSchema = z.object({
  id: z.string(),
  content: z.string(),
  source: z.string(),
  sourceContext: z.string().optional(),
  description: z.string().optional(),
  timestamp: z.string(),
  subjectsGenerated: z.boolean().default(false),
  kgLinked: z.boolean().default(false),
})

export type ExternalMemoryListResult = z.infer<
  typeof ExternalMemoryListResultSchema
>

// Matches backend `pagination.Paginated[ExternalMemoryListResult]`:
// items, page, nextPage (always page+1), prevPage (omitted when 0), pageSize.
const PaginatedExternalMemoriesSchema = z.object({
  items: z.array(ExternalMemoryListResultSchema),
  page: z.number(),
  nextPage: z.number(),
  prevPage: z.number().optional(),
  pageSize: z.number(),
})

export async function getExternalMemories(
  options: { page?: number; pageSize?: number } = {}
) {
  const params = new URLSearchParams()
  if (options.page && options.page !== 1)
    params.set("page", String(options.page))
  if (options.pageSize && options.pageSize !== 50)
    params.set("pageSize", String(options.pageSize))
  const queryString = params.toString()
  const url = (userId: string) =>
    `/api/v4/users/${userId}/memories/external${queryString ? `?${queryString}` : ""}`
  return await fetchDittoAPIOrThrow(url, PaginatedExternalMemoriesSchema)
}

export async function deleteExternalMemory(id: string) {
  const url = (userId: string) =>
    `/api/v4/users/${userId}/memories/external/${id}`
  return await fetchDittoAPIOrThrow(url, z.object({ success: z.boolean() }), {
    method: "DELETE",
  })
}

// Full response schema with memories and details
const SearchWithDetailsResponseSchema = z.object({
  memories: z.array(MemorySchema),
  details: z.record(z.string(), SearchWithDetailsPairSchema),
  externalMemories: z.array(ExternalMemorySchema).optional().default([]),
})

/**
 * Search memories and get full memory objects with pair details in a single request.
 * Returns complete Memory objects and comprehensive pair details.
 *
 * @example
 * const result = await searchMemoriesWithDetails("userId", ["cooking recipes"])
 * // result.ok.memories contains full Memory objects
 * // result.ok.details contains pair details keyed by firestorePairId
 */
export async function searchMemoriesWithDetails(
  queries: string[],
  options: {
    alreadyFoundPairIDs?: string[]
    stripImages?: boolean
  } = {}
) {
  if (!queries || queries.length === 0) {
    return { memories: [], details: {}, externalMemories: [] }
  }
  const params = new URLSearchParams()
  // Sort queries alphabetically for consistent cache keys
  const sortedQueries = [...queries].sort()
  params.set("queries", sortedQueries.join(","))
  if (options.alreadyFoundPairIDs && options.alreadyFoundPairIDs.length > 0) {
    // Sort pair IDs alphabetically for consistent cache keys
    const sortedPairIDs = [...options.alreadyFoundPairIDs].sort()
    params.set("alreadyFoundPairIDs", sortedPairIDs.join(","))
  }
  if (options.stripImages) {
    params.set("stripImages", "true")
  }
  const url = (userID: string) =>
    `/api/v4/users/${userID}/memories/search-with-details?${params.toString()}`
  return fetchDittoAPIOrThrow(url, SearchWithDetailsResponseSchema)
}

// ============================================================================
// Top Memory Subjects (full response)
// ============================================================================

// Schema for graph subject (lightweight)
const GraphSubjectSchema = z.object({
  id: z.string(),
  title: z.string(),
  pairCount: z.number(),
  description: z.string().nullable().optional(),
})

// Full response schema for top memory subjects
const TopMemorySubjectsResponseSchema = z.object({
  memories: z.array(MemorySchema),
  details: z.record(z.string(), SearchWithDetailsPairSchema),
  subjects: z.array(GraphSubjectSchema),
  externalMemories: z.array(ExternalMemorySchema).optional().default([]),
})

export type TopMemorySubjectsResponse = z.infer<
  typeof TopMemorySubjectsResponseSchema
>

export async function getTopMemorySubjects(
  options: { limit?: number; memoryLimit?: number; stripImages?: boolean } = {}
) {
  const params = new URLSearchParams()
  if (options.limit && options.limit !== 7) {
    params.set("limit", String(options.limit))
  }
  if (options.memoryLimit !== undefined && options.memoryLimit !== 20) {
    params.set("memoryLimit", String(options.memoryLimit))
  }
  if (options.stripImages) {
    params.set("stripImages", "true")
  }
  const queryString = params.toString()
  const url = (userID: string) =>
    `/api/v4/users/${userID}/memories/top-subjects${queryString ? `?${queryString}` : ""}`
  return await fetchDittoAPIOrThrow(url, TopMemorySubjectsResponseSchema)
}
