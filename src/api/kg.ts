import { z } from "zod"
import { routes } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import {
  Result,
  Subject,
  SubjectSchema,
  SubjectSearchResult,
  SubjectSearchResultSchema,
} from "@/types/common"

/**
 * Sanitizes subject text input to prevent injection attacks
 * @param text - The subject text to sanitize
 * @returns Sanitized subject text
 */
function sanitizeSubjectText(text: string): string {
  return text
    .trim() // Remove leading/trailing whitespace
    .slice(0, 200) // Limit to 200 characters
    .replace(/[<>]/g, "") // Remove potential HTML/XML tags
    .replace(/[\x00-\x1F\x7F]/g, "") // Remove control characters
}

/**
 * Validates that sanitized subject text is not empty
 * @param text - The sanitized subject text
 * @returns true if valid, false otherwise
 */
function isValidSubjectText(text: string): boolean {
  return text.length > 0 && text.length <= 200
}

/**
 * Converts Zod validation errors to user-friendly messages
 * @param errorData - The flattened Zod error data
 * @returns A readable error message
 */
function formatValidationError(errorData: {
  formErrors?: string[]
  fieldErrors?: Record<string, string[] | undefined>
}): string {
  const { formErrors, fieldErrors } = errorData

  const messages: string[] = []

  if (formErrors && formErrors.length > 0) {
    messages.push(...formErrors)
  }

  if (fieldErrors && Object.keys(fieldErrors).length > 0) {
    for (const [field, errors] of Object.entries(fieldErrors)) {
      if (Array.isArray(errors) && errors.length > 0) {
        messages.push(`${field}: ${errors.join(", ")}`)
      }
    }
  }

  return messages.length > 0
    ? messages.join("; ")
    : "Invalid data format received from server"
}

const RenameSubjectResponseSchema = z.object({
  success: z.boolean(),
  subject: SubjectSchema,
  message: z.string(),
})
export type RenameSubjectResponse = z.infer<typeof RenameSubjectResponseSchema>

const GetTopSubjectsResponseSchema = z.object({
  results: z.array(SubjectSchema),
  metadata: z.object({
    limit: z.number(),
    offset: z.number(),
  }),
})
type GetTopSubjectsResponse = z.infer<typeof GetTopSubjectsResponseSchema>

export async function searchSubjects({
  userID,
  query,
  topK = 5,
  minSimilarity = 0.1,
}: {
  userID: string
  query: string
  topK?: number
  minSimilarity?: number
}): Promise<Result<SubjectSearchResult>> {
  try {
    const url = new URL(routes.kgSubjectsSearch(userID))
    url.searchParams.set("query", query)
    url.searchParams.set("topK", String(topK))
    url.searchParams.set("minSimilarity", String(minSimilarity))

    const response = await fetchWithDittoHeaders(() => url.toString(), {
      method: "GET",
      headers: { Accept: "application/json" },
    })

    if (response.status === 401) {
      return { err: "User not logged in" }
    }

    if (response.ok) {
      const rawData: unknown = await response.json()
      const validatedData = SubjectSearchResultSchema.safeParse(rawData)
      if (!validatedData.success) {
        return {
          err: `searchSubjects: Invalid response data: ${validatedData.error}`,
        }
      }
      return { ok: validatedData.data }
    } else {
      return { err: `Unable to search subjects. Error: ${response.status}` }
    }
  } catch (error) {
    return { err: `Unable to search subjects. Error: ${error}` }
  }
}

export async function getTopSubjects({
  userID,
  limit = 15,
  offset = 0,
}: {
  userID: string
  limit?: number
  offset?: number
}): Promise<
  Result<{ results: Subject[]; metadata: { limit: number; offset: number } }>
> {
  try {
    const url = new URL(routes.kgTopSubjects(userID))
    url.searchParams.set("limit", String(limit))
    url.searchParams.set("offset", String(offset))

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
      return { err: errorData.error || "Invalid request parameters" }
    }

    if (response.ok) {
      const rawData: unknown = await response.json()
      const validatedResponse = GetTopSubjectsResponseSchema.safeParse(rawData)
      if (!validatedResponse.success) {
        return {
          err: `getTopSubjects: Invalid response data: ${validatedResponse.error.flatten()}`,
        }
      }
      return { ok: validatedResponse.data }
    } else {
      return { err: `Unable to get top subjects. Error: ${response.status}` }
    }
  } catch (error) {
    return { err: `Unable to get top subjects. Error: ${error}` }
  }
}

// PatchSubjectRequest represents fields that can be updated on a subject
export interface PatchSubjectRequest {
  subjectText?: string
  description?: string
}

/**
 * Patch a subject's text and/or description.
 * At least one field must be provided.
 * Empty strings are not allowed for either field.
 */
export async function patchSubject({
  userID,
  subjectId,
  updates,
}: {
  userID: string
  subjectId: string
  updates: PatchSubjectRequest
}): Promise<Result<RenameSubjectResponse>> {
  // Validate that at least one field is provided
  if (updates.subjectText === undefined && updates.description === undefined) {
    return {
      err: "At least one field (subjectText or description) is required",
    }
  }

  // Build the request body with only provided fields
  const body: PatchSubjectRequest = {}

  if (updates.subjectText !== undefined) {
    // Sanitize subject text
    const sanitizedText = sanitizeSubjectText(updates.subjectText)
    if (!isValidSubjectText(sanitizedText)) {
      return {
        err: "Invalid subject text: must be between 1 and 200 characters after sanitization",
      }
    }
    body.subjectText = sanitizedText
  }

  if (updates.description !== undefined) {
    // Sanitize description (allow up to 1000 chars)
    const sanitizedDescription = updates.description
      .trim()
      .slice(0, 1000)
      .replace(/[<>]/g, "")
      .replace(/[\x00-\x1F\x7F]/g, "")

    if (sanitizedDescription === "") {
      return { err: "Description cannot be empty" }
    }
    body.description = sanitizedDescription
  }

  try {
    const response = await fetchWithDittoHeaders(
      () => routes.kgPatchSubject(userID, subjectId),
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
      }
    )

    if (response.status === 401) {
      return { err: "User not logged in" }
    }

    if (response.ok) {
      const rawData: unknown = await response.json()
      const validatedResponse = RenameSubjectResponseSchema.safeParse(rawData)
      if (!validatedResponse.success) {
        return {
          err: `patchSubject: Invalid response data: ${validatedResponse.error.flatten()}`,
        }
      }
      return { ok: validatedResponse.data }
    } else {
      return {
        err: `Unable to update subject. Error: ${response.status}`,
      }
    }
  } catch (error) {
    return { err: `Unable to update subject. Error: ${error}` }
  }
}

/**
 * Rename a subject (convenience wrapper around patchSubject)
 * @deprecated Use patchSubject instead
 */
export async function renameSubject({
  userID,
  subjectId,
  newSubjectText,
}: {
  userID: string
  subjectId: string
  newSubjectText: string
}): Promise<Result<RenameSubjectResponse>> {
  return patchSubject({
    userID,
    subjectId,
    updates: { subjectText: newSubjectText },
  })
}

/**
 * Update a subject's description (convenience wrapper around patchSubject)
 * @deprecated Use patchSubject instead
 */
export async function updateSubjectDescription({
  userID,
  subjectId,
  newDescription,
}: {
  userID: string
  subjectId: string
  newDescription: string
}): Promise<Result<RenameSubjectResponse>> {
  return patchSubject({
    userID,
    subjectId,
    updates: { description: newDescription },
  })
}

const PairSubjectSchema = z.object({
  id: z.string(),
  subjectText: z.string(),
  description: z.string().optional(),
  pairCount: z.number().default(0),
  isKeySubject: z.boolean(),
})
export type PairSubject = z.infer<typeof PairSubjectSchema>

// Helper to format timestamp
function formatTimestamp(timestamp: string | null): string {
  if (!timestamp) return ""
  try {
    return new Date(timestamp).toLocaleString()
  } catch {
    return ""
  }
}

const ComprehensivePairDetailsItemSchema = z
  .object({
    id: z.string(),
    firestorePairId: z.string().optional(),
    title: z.string().nullable().optional(),
    description: z.string().nullable().optional(),
    timestamp: z.string().nullable(),
    subjects: z.array(PairSubjectSchema).default([]),
  })
  .transform((data) => ({
    ...data,
    title: data.title ?? "Memory Pair",
    description: data.description ?? "",
    timestampFormatted: formatTimestamp(data.timestamp),
  }))
export type ComprehensivePairDetails = z.infer<
  typeof ComprehensivePairDetailsItemSchema
>

// Backend returns { results: [...] }, transform to map keyed by firestorePairId
const ComprehensivePairDetailsResponseSchema = z
  .object({
    results: z.array(ComprehensivePairDetailsItemSchema),
  })
  .transform((data) => {
    const map: Record<string, ComprehensivePairDetails> = {}
    for (const item of data.results) {
      const key = item.firestorePairId ?? item.id
      map[key] = item
    }
    return map
  })
export type ComprehensivePairDetailsResponse = Record<
  string,
  ComprehensivePairDetails
>

// Schema for subject pairs response (lightweight - just IDs)
const SubjectPairsResponseSchema = z.object({
  pairIds: z.array(z.string()),
})

// Schema for lightweight graph subject
const GraphSubjectSchema = z.object({
  id: z.string(),
  title: z.string(),
  pairCount: z.number(),
})
export type GraphSubject = z.infer<typeof GraphSubjectSchema>

// Schema for lightweight graph pair
const GraphPairSchema = z.object({
  id: z.string(),
  title: z.string(),
  subjectIds: z.array(z.string()),
})
export type GraphPair = z.infer<typeof GraphPairSchema>

// Schema for subject graph response
const SubjectGraphResponseSchema = z.object({
  subjects: z.array(GraphSubjectSchema),
  pairs: z.array(GraphPairSchema),
})
export type SubjectGraphResponse = z.infer<typeof SubjectGraphResponseSchema>

/**
 * Get lightweight graph data for top subjects.
 * Returns subjects (id, title, pairCount) and pairs (id, title, subjectIds).
 * This is optimized for rendering the memory network graph without loading full content.
 *
 * @param userID - The user ID
 * @param limit - Max subjects to include (default 7, max 15)
 * @returns Result containing subjects and pairs with their links
 */
/**
 * Get a single subject by its ID.
 * Used for lazy loading subject details when user taps on a graph node.
 *
 * @param userID - The user ID
 * @param subjectId - The subject UUID
 * @returns Result containing the full subject details
 */
export async function getSubjectById({
  userID,
  subjectId,
}: {
  userID: string
  subjectId: string
}): Promise<Result<Subject>> {
  try {
    const response = await fetchWithDittoHeaders(
      () => routes.kgSubjectById(userID, subjectId),
      {
        method: "GET",
        headers: { Accept: "application/json" },
      }
    )

    if (response.status === 401) {
      return { err: "User not logged in" }
    }

    if (response.status === 403) {
      return { err: "Cannot access another user's data" }
    }

    if (response.status === 404) {
      return { err: "Subject not found" }
    }

    if (response.ok) {
      const rawData: unknown = await response.json()
      const validatedData = SubjectSchema.safeParse(rawData)
      if (!validatedData.success) {
        return {
          err: `getSubjectById: Invalid response data: ${validatedData.error}`,
        }
      }
      return { ok: validatedData.data }
    } else {
      return {
        err: `Unable to get subject. Error: ${response.status}`,
      }
    }
  } catch (error) {
    return { err: `Unable to get subject. Error: ${error}` }
  }
}

export async function getSubjectGraph({
  userID,
  limit = 7,
}: {
  userID: string
  limit?: number
}): Promise<Result<SubjectGraphResponse>> {
  try {
    const url = new URL(routes.kgSubjectGraph(userID))
    if (limit !== 7) {
      url.searchParams.set("limit", String(limit))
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
      const rawData: unknown = await response.json()
      const validatedData = SubjectGraphResponseSchema.safeParse(rawData)
      if (!validatedData.success) {
        return {
          err: `getSubjectGraph: Invalid response data: ${validatedData.error}`,
        }
      }
      return { ok: validatedData.data }
    } else {
      return {
        err: `Unable to get subject graph. Error: ${response.status}`,
      }
    }
  } catch (error) {
    return { err: `Unable to get subject graph. Error: ${error}` }
  }
}

/**
 * Get Firestore pair IDs linked to given subject IDs.
 * This is a lightweight endpoint that only returns IDs, not full memory content.
 * Use this to build a graph structure, then fetch individual memory details on demand.
 *
 * @param userID - The user ID
 * @param subjectIds - Array of subject UUIDs to get pairs for
 * @returns Result containing array of Firestore pair IDs
 */
export async function getPairIDsBySubjectIDs({
  userID,
  subjectIds,
}: {
  userID: string
  subjectIds: string[]
}): Promise<Result<string[]>> {
  if (subjectIds.length === 0) {
    return { ok: [] }
  }

  try {
    const url = new URL(routes.kgSubjectPairs(userID))
    // Sort subject IDs alphabetically for consistent cache keys
    const sortedSubjectIds = [...subjectIds].sort()
    url.searchParams.set("subjectIds", sortedSubjectIds.join(","))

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
      const rawData: unknown = await response.json()
      const validatedData = SubjectPairsResponseSchema.safeParse(rawData)
      if (!validatedData.success) {
        return {
          err: `getPairIDsBySubjectIDs: Invalid response data: ${validatedData.error}`,
        }
      }
      return { ok: validatedData.data.pairIds }
    } else {
      return {
        err: `Unable to get pair IDs for subjects. Error: ${response.status}`,
      }
    }
  } catch (error) {
    return { err: `Unable to get pair IDs for subjects. Error: ${error}` }
  }
}

/**
 * Get comprehensive pair details using GET request for HTTP caching.
 * Pair IDs are sorted alphabetically to ensure consistent cache keys.
 *
 * @param userID - The user ID
 * @param pairIDs - Array of pair IDs to fetch details for
 * @returns Result containing pair details keyed by pair ID
 */
export async function getComprehensivePairDetails({
  userID,
  pairIDs,
}: {
  userID: string
  pairIDs: string[]
}): Promise<Result<ComprehensivePairDetailsResponse>> {
  if (pairIDs.length === 0) {
    return { ok: {} }
  }

  try {
    const url = new URL(routes.pairDetails(userID))
    // Sort pair IDs alphabetically for consistent cache keys
    const sortedPairIDs = [...pairIDs].sort()
    url.searchParams.set("pairIds", sortedPairIDs.join(","))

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
      const rawData: unknown = await response.json()
      const validatedData =
        ComprehensivePairDetailsResponseSchema.safeParse(rawData)
      if (!validatedData.success) {
        return {
          err: `getComprehensivePairDetails: Invalid response data: ${validatedData.error}`,
        }
      }
      return { ok: validatedData.data }
    } else {
      return {
        err: `Unable to get comprehensive pair details. Error: ${response.status}`,
      }
    }
  } catch (error) {
    return { err: `Unable to get comprehensive pair details. Error: ${error}` }
  }
}
