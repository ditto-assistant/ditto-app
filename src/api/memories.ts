import { z } from "zod"
import { BASE_URL } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { Result } from "@/types/common"
import { StoredContentType } from "@/types/content"

// ============================================================================
// Content Types (shared across memories API)
// ============================================================================

type ContentTypeV2 = StoredContentType

interface ToolCallData {
  id: string
  name: string
  args: Record<string, unknown>
  rawArguments?: string // Raw streaming text before JSON parsing
}

interface ToolCallResponse {
  id: string
  output: string // JSON string or plain text
}

// Zod schema for create_image tool result metadata
const CreateImageResultSchema = z.object({
  title: z.string(),
})

type CreateImageResult = z.infer<typeof CreateImageResultSchema>

export interface ContentV2 {
  type: ContentTypeV2
  content: string
  // optional fields present in some tool/file responses
  toolCall?: ToolCallData
  toolCallResponse?: ToolCallResponse
  annotations?: unknown
  id?: string
  originalFilename?: string
  // image-specific properties
  alt?: string
  // reasoning-specific properties
  isStreaming?: boolean
}

// ============================================================================
// Memory Types
// ============================================================================

export interface Memory {
  id: string
  score: number
  timestamp: Date
  vector_distance: number
  depth: number
  similarity?: number // For KG pairs data
  children?: Memory[]
  // Content arrays - use getMemoryText() from @/lib/memory-utils to extract text
  input?: ContentV2[]
  output?: ContentV2[]
  seedMemories?: Array<{
    pairID: string
    parent?: string
    preview?: string
    timestamp?: string
  }> // Seed memory IDs (pairIDs only) used as context
  // Image support fields
  hasImages?: boolean
  imageUrls?: string[]
}

// ============================================================================
// V3 Memories API
// ============================================================================

const MemorySchema: z.ZodType<Memory> = z.object({
  id: z.string(),
  score: z.number().optional().default(0),
  timestamp: z.coerce.date(),
  vector_distance: z.number().optional().default(0),
  depth: z.number().optional().default(0),
  similarity: z.number().optional(),
  children: z.array(z.lazy(() => MemorySchema)).optional(),
  input: z.array(z.any()).optional(),
  output: z.array(z.any()).optional(),
  seedMemories: z
    .array(
      z.object({
        pairID: z.string(),
        parent: z.string().optional(),
        preview: z.string().optional(),
        timestamp: z.string().optional(),
      })
    )
    .optional(),
  hasImages: z.boolean().optional(),
  imageUrls: z.array(z.string()).optional(),
})

const MemoriesResponseSchema = z.object({
  memories: z.array(MemorySchema).nullable(),
})

/**
 * Get a memory and its related memories by pairID.
 * GET endpoint - browser cacheable for 24 hours.
 *
 * @example
 * const result = await getMemoryById("userId", "pairId123")
 */
export async function getMemoryById(
  userID: string,
  pairID: string,
  options: { stripImages?: boolean } = {}
): Promise<Result<Memory[]>> {
  try {
    const params = new URLSearchParams()
    if (options.stripImages) {
      params.set("stripImages", "true")
    }
    const queryString = params.toString()
    const url = `${BASE_URL}/api/v3/users/${userID}/memories/${pairID}${queryString ? `?${queryString}` : ""}`

    const response = await fetchWithDittoHeaders(() => url, {
      method: "GET",
      headers: { Accept: "application/json" },
    })

    if (response.status === 401) {
      return { err: "User not logged in" }
    }

    if (response.ok) {
      const data = await response.json()
      const validated = MemoriesResponseSchema.safeParse(data)
      if (!validated.success) {
        console.error("Validation error:", validated.error)
        return { err: "Invalid response from server" }
      }
      return { ok: validated.data.memories ?? [] }
    } else {
      const errorText = await response.text()
      return {
        err: `Unable to get memory. Error: ${response.status} - ${errorText}`,
      }
    }
  } catch (error) {
    console.error("Error getting memory:", error)
    return {
      err: `Unable to get memory. Error: ${error instanceof Error ? error.message : error}`,
    }
  }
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

// Helper to format timestamp
function formatTimestamp(timestamp: string | null): string {
  if (!timestamp) return ""
  try {
    return new Date(timestamp).toLocaleString()
  } catch {
    return ""
  }
}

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

// Full response schema with memories and details
const SearchWithDetailsResponseSchema = z.object({
  memories: z.array(MemorySchema),
  details: z.record(z.string(), SearchWithDetailsPairSchema),
})

export type SearchWithDetailsResponse = z.infer<
  typeof SearchWithDetailsResponseSchema
>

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
  userID: string,
  queries: string[],
  options: {
    alreadyFoundPairIDs?: string[]
    stripImages?: boolean
  } = {}
): Promise<Result<SearchWithDetailsResponse>> {
  if (!queries || queries.length === 0) {
    return { ok: { memories: [], details: {} } }
  }

  try {
    const url = new URL(
      `${BASE_URL}/api/v4/users/${userID}/memories/search-with-details`
    )
    // Sort queries alphabetically for consistent cache keys
    const sortedQueries = [...queries].sort()
    url.searchParams.set("queries", sortedQueries.join(","))

    if (options.alreadyFoundPairIDs && options.alreadyFoundPairIDs.length > 0) {
      // Sort pair IDs alphabetically for consistent cache keys
      const sortedPairIDs = [...options.alreadyFoundPairIDs].sort()
      url.searchParams.set("alreadyFoundPairIDs", sortedPairIDs.join(","))
    }

    if (options.stripImages) {
      url.searchParams.set("stripImages", "true")
    }

    const response = await fetchWithDittoHeaders(() => url.toString(), {
      method: "GET",
      headers: { Accept: "application/json" },
    })

    if (response.status === 401) {
      return { err: "User not logged in" }
    }

    if (response.status === 403) {
      return { err: "Cannot access another user's data" }
    }

    if (response.status === 400) {
      const errorData = await response.json()
      return { err: errorData.error || "Bad request" }
    }

    if (response.ok) {
      const data = await response.json()
      const validated = SearchWithDetailsResponseSchema.safeParse(data)
      if (!validated.success) {
        console.error(
          "searchMemoriesWithDetails validation error:",
          validated.error
        )
        return { err: "Invalid response from server" }
      }
      return { ok: validated.data }
    } else {
      const errorText = await response.text()
      return {
        err: `Unable to search memories with details. Error: ${response.status} - ${errorText}`,
      }
    }
  } catch (error) {
    console.error("Error searching memories with details:", error)
    return {
      err: `Unable to search memories with details. Error: ${error instanceof Error ? error.message : error}`,
    }
  }
}

// ============================================================================
// Top Memory Subjects (full response)
// ============================================================================

// Schema for graph subject (lightweight)
const GraphSubjectSchema = z.object({
  id: z.string(),
  title: z.string(),
  pairCount: z.number(),
})
export type GraphSubject = z.infer<typeof GraphSubjectSchema>

// Full response schema for top memory subjects
const TopMemorySubjectsResponseSchema = z.object({
  memories: z.array(MemorySchema),
  details: z.record(z.string(), SearchWithDetailsPairSchema),
  subjects: z.array(GraphSubjectSchema),
})

export type TopMemorySubjectsResponse = z.infer<
  typeof TopMemorySubjectsResponseSchema
>

/**
 * Get top memory subjects with full Memory objects.
 * This returns complete Memory content so users can click on memory nodes
 * and see the full conversation in the graph view.
 *
 * @example
 * const result = await getTopMemorySubjects("userId", 7)
 * // result.ok.memories contains full Memory objects
 * // result.ok.details contains pair details keyed by firestorePairId
 * // result.ok.subjects contains top subjects for graph rendering
 */
export async function getTopMemorySubjects(
  userID: string,
  options: {
    limit?: number
    stripImages?: boolean
  } = {}
): Promise<Result<TopMemorySubjectsResponse>> {
  try {
    const url = new URL(
      `${BASE_URL}/api/v4/users/${userID}/memories/top-subjects`
    )

    if (options.limit && options.limit !== 7) {
      url.searchParams.set("limit", String(options.limit))
    }

    if (options.stripImages) {
      url.searchParams.set("stripImages", "true")
    }

    const response = await fetchWithDittoHeaders(() => url.toString(), {
      method: "GET",
      headers: { Accept: "application/json" },
    })

    if (response.status === 401) {
      return { err: "User not logged in" }
    }

    if (response.status === 403) {
      return { err: "Cannot access another user's data" }
    }

    if (response.ok) {
      const data = await response.json()
      const validated = TopMemorySubjectsResponseSchema.safeParse(data)
      if (!validated.success) {
        console.error("getTopMemorySubjects validation error:", validated.error)
        return { err: "Invalid response from server" }
      }
      return { ok: validated.data }
    } else {
      const errorText = await response.text()
      return {
        err: `Unable to get top memory subjects. Error: ${response.status} - ${errorText}`,
      }
    }
  } catch (error) {
    console.error("Error getting top memory subjects:", error)
    return {
      err: `Unable to get top memory subjects. Error: ${error instanceof Error ? error.message : error}`,
    }
  }
}
