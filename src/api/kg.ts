import { z } from "zod"
import { routes } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import {
  PairRecentResult,
  PairRecentResultSchema,
  PairSearchResult,
  PairSearchResultSchema,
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

export const RenameSubjectResponseSchema = z.object({
  success: z.boolean(),
  subject: SubjectSchema,
  message: z.string(),
})
export type RenameSubjectResponse = z.infer<typeof RenameSubjectResponseSchema>

export const GetTopSubjectsResponseSchema = z.object({
  results: z.array(SubjectSchema),
  metadata: z.object({
    limit: z.number(),
    offset: z.number(),
  }),
})
export type GetTopSubjectsResponse = z.infer<
  typeof GetTopSubjectsResponseSchema
>

export const SimplePairSchema = z.object({
  id: z.string(),
  firestorePairId: z.string().optional(),
  title: z.string().optional(),
  description: z.string().optional(),
  timestampFormatted: z.string().optional(),
})

export const SubjectWithPairsSchema = SubjectSchema.extend({
  recentPairs: z.array(SimplePairSchema),
})

export const GetTopSubjectsWithPairsResponseSchema = z.object({
  results: z.array(SubjectWithPairsSchema),
  metadata: z.object({
    limit: z.number(),
    pairsPerSubject: z.number(),
  }),
})
export type GetTopSubjectsWithPairsResponse = z.infer<
  typeof GetTopSubjectsWithPairsResponseSchema
>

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

export async function searchPairs({
  userID,
  query,
  topK = 5,
}: {
  userID: string
  query: string
  topK?: number
}): Promise<Result<PairSearchResult>> {
  try {
    const url = new URL(routes.kgPairsSearch(userID))
    url.searchParams.set("query", query)
    url.searchParams.set("topK", String(topK))

    const response = await fetchWithDittoHeaders(() => url.toString(), {
      method: "GET",
      headers: { Accept: "application/json" },
    })

    if (response.status === 401) {
      return { err: "User not logged in" }
    }

    if (response.ok) {
      const rawData: unknown = await response.json()
      const validatedData = PairSearchResultSchema.safeParse(rawData)
      if (!validatedData.success) {
        return {
          err: `searchPairs: Invalid response data: ${validatedData.error.flatten()}`,
        }
      }
      return { ok: validatedData.data }
    } else {
      return { err: `Unable to search pairs. Error: ${response.status}` }
    }
  } catch (error) {
    return { err: `Unable to search pairs. Error: ${error}` }
  }
}

export async function getSubjectPairs({
  userID,
  subjectID,
  query,
  topK = 5,
}: {
  userID: string
  subjectID: string
  query: string
  topK?: number
}): Promise<Result<PairSearchResult>> {
  try {
    const url = new URL(routes.kgSubjectPairs(userID, subjectID))
    url.searchParams.set("query", query)
    url.searchParams.set("topK", String(topK))

    const response = await fetchWithDittoHeaders(() => url.toString(), {
      method: "GET",
      headers: { Accept: "application/json" },
    })

    if (response.status === 401) {
      return { err: "User not logged in" }
    }

    if (response.ok) {
      const rawData: unknown = await response.json()
      const validatedData = PairSearchResultSchema.safeParse(rawData)
      if (!validatedData.success) {
        const errorMessage = formatValidationError(
          validatedData.error.flatten()
        )
        return {
          err: `Unable to load subject pairs. Server response error: ${errorMessage}`,
        }
      }
      return { ok: validatedData.data }
    } else {
      return { err: `Unable to get subject pairs. Error: ${response.status}` }
    }
  } catch (error) {
    return { err: `Unable to get subject pairs. Error: ${error}` }
  }
}

export async function getTopSubjectsWithPairs({
  userID,
  limit = 10,
  pairsPerSubject = 3,
}: {
  userID: string
  limit?: number
  pairsPerSubject?: number
}): Promise<Result<GetTopSubjectsWithPairsResponse>> {
  try {
    const url = new URL(routes.kgTopSubjectsWithPairs(userID))
    url.searchParams.set("limit", String(limit))
    url.searchParams.set("pairsPerSubject", String(pairsPerSubject))

    const response = await fetchWithDittoHeaders(() => url.toString(), {
      method: "GET",
      headers: { Accept: "application/json" },
    })

    if (response.status === 401) {
      return { err: "User not logged in" }
    }

    if (response.ok) {
      const rawData: unknown = await response.json()
      const validatedResponse =
        GetTopSubjectsWithPairsResponseSchema.safeParse(rawData)
      if (!validatedResponse.success) {
        return {
          err: `getTopSubjectsWithPairs: Invalid response data: ${validatedResponse.error.flatten()}`,
        }
      }
      return { ok: validatedResponse.data }
    } else {
      return {
        err: `Unable to get top subjects with pairs. Error: ${response.status}`,
      }
    }
  } catch (error) {
    return { err: `Unable to get top subjects with pairs. Error: ${error}` }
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

export async function getSubjectPairsRecent({
  userID,
  subjectID,
  limit = 5,
  offset = 0,
}: {
  userID: string
  subjectID: string
  limit?: number
  offset?: number
}): Promise<Result<PairRecentResult>> {
  try {
    const url = new URL(routes.kgSubjectPairsRecent(userID, subjectID))
    url.searchParams.set("limit", String(limit))
    url.searchParams.set("offset", String(offset))

    const response = await fetchWithDittoHeaders(() => url.toString(), {
      method: "GET",
      headers: { Accept: "application/json" },
    })

    if (response.status === 401) {
      return { err: "User not logged in" }
    }

    if (response.ok) {
      const rawData: unknown = await response.json()
      const validatedData = PairRecentResultSchema.safeParse(rawData)
      if (!validatedData.success) {
        return {
          err: `getSubjectPairsRecent: Invalid response data: ${JSON.stringify(validatedData.error.flatten())}`,
        }
      }
      return { ok: validatedData.data }
    } else {
      return {
        err: `Unable to get recent subject pairs. Error: ${response.status}`,
      }
    }
  } catch (error) {
    return { err: `Unable to get recent subject pairs. Error: ${error}` }
  }
}

export async function renameSubject({
  userID,
  subjectId,
  newSubjectText,
}: {
  userID: string
  subjectId: string
  newSubjectText: string
}): Promise<Result<RenameSubjectResponse>> {
  // Sanitize the input text
  const sanitizedText = sanitizeSubjectText(newSubjectText)

  // Validate the sanitized text
  if (!isValidSubjectText(sanitizedText)) {
    return {
      err: "Invalid subject text: must be between 1 and 200 characters after sanitization",
    }
  }

  try {
    const response = await fetchWithDittoHeaders(
      () => routes.kgRenameSubject(userID, subjectId),
      {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          newSubjectText: sanitizedText,
        }),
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
          err: `renameSubject: Invalid response data: ${validatedResponse.error.flatten()}`,
        }
      }
      return { ok: validatedResponse.data }
    } else {
      return {
        err: `Unable to rename subject. Error: ${response.status}`,
      }
    }
  } catch (error) {
    return { err: `Unable to rename subject. Error: ${error}` }
  }
}

export async function updateSubjectDescription({
  userID,
  subjectId,
  newDescription,
}: {
  userID: string
  subjectId: string
  newDescription: string
}): Promise<Result<RenameSubjectResponse>> {
  // Sanitize the input text (descriptions can be longer, so we'll allow up to 1000 chars)
  const sanitizedDescription = newDescription
    .trim()
    .slice(0, 1000) // Limit to 1000 characters
    .replace(/[<>]/g, "") // Remove potential HTML/XML tags
    .replace(/[\x00-\x1F\x7F]/g, "") // Remove control characters

  try {
    const response = await fetchWithDittoHeaders(
      () => routes.kgUpdateSubjectDescription(userID, subjectId),
      {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          newDescription: sanitizedDescription,
        }),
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
          err: `updateSubjectDescription: Invalid response data: ${validatedResponse.error.flatten()}`,
        }
      }
      return { ok: validatedResponse.data }
    } else {
      return {
        err: `Unable to update subject description. Error: ${response.status}`,
      }
    }
  } catch (error) {
    return { err: `Unable to update subject description. Error: ${error}` }
  }
}

export const PairSubjectSchema = z.object({
  id: z.string(),
  subjectText: z.string(),
  description: z.string().optional(),
  pairCount: z.number(),
  isKeySubject: z.boolean(),
})
export type PairSubject = z.infer<typeof PairSubjectSchema>

export const ComprehensivePairDetailsSchema = z
  .object({
    id: z.string(),
    firestorePairId: z.string().optional(),
    title: z.string().nullable().optional(),
    description: z.string().nullable().optional(),
    timestamp: z.string().nullable(),
    timestampFormatted: z.string(),
    subjects: z.array(PairSubjectSchema),
  })
  .transform((data) => ({
    ...data,
    title: data.title ?? "Memory Pair",
    description: data.description ?? "",
  }))
export type ComprehensivePairDetails = z.infer<
  typeof ComprehensivePairDetailsSchema
>

export const ComprehensivePairDetailsResponseSchema = z.record(
  z.string(),
  ComprehensivePairDetailsSchema
)
export type ComprehensivePairDetailsResponse = z.infer<
  typeof ComprehensivePairDetailsResponseSchema
>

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
