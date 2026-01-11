import { z } from "zod"
import { BASE_URL } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { Result } from "@/types/common"
import { StoredContentType } from "@/types/content"
import { ComprehensivePairDetails, PairSubject } from "./kg"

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

/**
 * Batch search memories using text queries (GET version for HTTP caching).
 * Query params are sorted alphabetically to ensure consistent cache keys.
 *
 * @example
 * const result = await searchMemoriesV4("userId", ["cooking recipes", "travel plans"])
 */
export async function searchMemoriesV4(
  userID: string,
  queries: string[],
  options: {
    stripImages?: boolean
    alreadyFoundPairIDs?: string[]
  } = {}
): Promise<Result<Memory[]>> {
  if (!queries || queries.length === 0) {
    return { err: "At least one query is required" }
  }

  try {
    const url = new URL(`${BASE_URL}/api/v4/users/${userID}/memories/search`)
    // Sort queries alphabetically for consistent cache keys
    const sortedQueries = [...queries].sort()
    url.searchParams.set("queries", sortedQueries.join(","))

    if (options.stripImages) {
      url.searchParams.set("stripImages", "true")
    }

    if (options.alreadyFoundPairIDs && options.alreadyFoundPairIDs.length > 0) {
      // Sort pair IDs alphabetically for consistent cache keys
      const sortedPairIDs = [...options.alreadyFoundPairIDs].sort()
      url.searchParams.set("alreadyFoundPairIDs", sortedPairIDs.join(","))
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
      const validated = MemoriesResponseSchema.safeParse(data)
      if (!validated.success) {
        console.error("Validation error:", validated.error)
        return { err: "Invalid response from server" }
      }
      return { ok: validated.data.memories ?? [] }
    } else {
      const errorText = await response.text()
      return {
        err: `Unable to search memories. Error: ${response.status} - ${errorText}`,
      }
    }
  } catch (error) {
    console.error("Error searching memories:", error)
    return {
      err: `Unable to search memories. Error: ${error instanceof Error ? error.message : error}`,
    }
  }
}

// ============================================================================
// Combined Search with Details (eliminates waterfall pattern)
// ============================================================================

// Schema for pair subject in the combined response
const SearchWithDetailsPairSubjectSchema = z.object({
  id: z.string(),
  subjectText: z.string(),
  description: z.string().optional(),
  pairCount: z.number().default(0),
  isKeySubject: z.boolean(),
})

// Schema for pair details in the combined response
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
    title: data.title ?? "Memory Pair",
    description: data.description ?? "",
    timestampFormatted: data.timestamp
      ? new Date(data.timestamp).toLocaleString()
      : "",
  }))

// Combined response schema
const SearchWithDetailsResponseSchema = z.object({
  memories: z.array(MemorySchema),
  details: z.record(z.string(), SearchWithDetailsPairSchema),
})

export type SearchWithDetailsResponse = {
  memories: Memory[]
  details: Record<string, ComprehensivePairDetails>
}

/**
 * Search memories AND get comprehensive pair details in a single request.
 * This eliminates the waterfall pattern of search -> collect IDs -> get details.
 *
 * @example
 * const result = await searchMemoriesWithDetails("userId", ["cooking recipes"])
 * // result.ok.memories contains the memory tree
 * // result.ok.details is a map of pairId -> ComprehensivePairDetails
 */
export async function searchMemoriesWithDetails(
  userID: string,
  queries: string[],
  options: {
    stripImages?: boolean
    alreadyFoundPairIDs?: string[]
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

    if (options.stripImages) {
      url.searchParams.set("stripImages", "true")
    }

    if (options.alreadyFoundPairIDs && options.alreadyFoundPairIDs.length > 0) {
      // Sort pair IDs alphabetically for consistent cache keys
      const sortedPairIDs = [...options.alreadyFoundPairIDs].sort()
      url.searchParams.set("alreadyFoundPairIDs", sortedPairIDs.join(","))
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
