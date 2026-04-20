import { z } from "zod"
import { fetchDittoAPI, fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { formatTimestamp } from "@/lib/time"
import {
  Result,
  Subject,
  SubjectSchema,
  SubjectSearchResult,
  SubjectSearchResultSchema,
} from "@/types/common"

const COMPREHENSIVE_PAIR_DETAILS_MAX_IDS_PER_REQUEST = 50

/**
 * Sanitizes subject text input to prevent injection attacks
 * @param text - The subject text to sanitize
 * @returns Sanitized subject text
 */
function stripControlChars(text: string): string {
  return Array.from(text)
    .filter((char) => {
      const code = char.charCodeAt(0)
      return code > 0x1f && code !== 0x7f
    })
    .join("")
}

function sanitizeSubjectText(text: string): string {
  const sanitizedText = text
    .trim() // Remove leading/trailing whitespace
    .slice(0, 200) // Limit to 200 characters
    .replace(/[<>]/g, "") // Remove potential HTML/XML tags

  return stripControlChars(sanitizedText)
}

/**
 * Validates that sanitized subject text is not empty
 * @param text - The sanitized subject text
 * @returns true if valid, false otherwise
 */
function isValidSubjectText(text: string): boolean {
  return text.length > 0 && text.length <= 200
}

const RenameSubjectResponseSchema = z.object({
  success: z.boolean(),
  subject: SubjectSchema,
  message: z.string(),
})
type RenameSubjectResponse = z.infer<typeof RenameSubjectResponseSchema>

const GetTopSubjectsResponseSchema = z.object({
  results: z.array(SubjectSchema),
  metadata: z.object({
    limit: z.number(),
    offset: z.number(),
    totalCount: z.number().optional(),
  }),
})

export function searchSubjects({
  query,
  topK = 5,
  minSimilarity = 0.1,
}: {
  query: string
  topK?: number
  minSimilarity?: number
}): Promise<Result<SubjectSearchResult>> {
  return fetchDittoAPI((userId) => {
    const params = new URLSearchParams({
      query,
      topK: String(topK),
      minSimilarity: String(minSimilarity),
    })
    return `/api/v4/users/${userId}/kg/subjects/search?${params}`
  }, SubjectSearchResultSchema)
}

export function getTopSubjects({
  limit = 15,
  offset = 0,
}: {
  limit?: number
  offset?: number
} = {}) {
  return fetchDittoAPIOrThrow((userId) => {
    const params = new URLSearchParams({
      limit: String(limit),
      offset: String(offset),
    })
    return `/api/v4/users/${userId}/kg/subjects/top?${params}`
  }, GetTopSubjectsResponseSchema)
}

/**
 * Fetch a single subject by ID.
 * Used by subject links (ditto://subject/{id}) to resolve subject name for search.
 */
export function getSubjectById({
  subjectId,
}: {
  subjectId: string
}): Promise<Result<Subject>> {
  return fetchDittoAPI(
    (userId) => `/api/v4/users/${userId}/kg/subjects/${subjectId}`,
    SubjectSchema
  )
}

// PatchSubjectRequest represents fields that can be updated on a subject
interface PatchSubjectRequest {
  subjectText?: string
  description?: string
}

/**
 * Patch a subject's text and/or description.
 * At least one field must be provided.
 * Empty strings are not allowed for either field.
 */
export function patchSubject({
  subjectId,
  updates,
}: {
  subjectId: string
  updates: PatchSubjectRequest
}): Promise<Result<RenameSubjectResponse>> {
  // Validate that at least one field is provided
  if (updates.subjectText === undefined && updates.description === undefined) {
    return Promise.resolve({
      err: new Error(
        "At least one field (subjectText or description) is required"
      ),
    })
  }

  // Build the request body with only provided fields
  const body: PatchSubjectRequest = {}

  if (updates.subjectText !== undefined) {
    // Sanitize subject text
    const sanitizedText = sanitizeSubjectText(updates.subjectText)
    if (!isValidSubjectText(sanitizedText)) {
      return Promise.resolve({
        err: new Error(
          "Invalid subject text: must be between 1 and 200 characters after sanitization"
        ),
      })
    }
    body.subjectText = sanitizedText
  }

  if (updates.description !== undefined) {
    // Sanitize description (allow up to 1000 chars)
    const sanitizedDescription = stripControlChars(
      updates.description.trim().slice(0, 1000).replace(/[<>]/g, "")
    )

    if (sanitizedDescription === "") {
      return Promise.resolve({ err: new Error("Description cannot be empty") })
    }
    body.description = sanitizedDescription
  }

  return fetchDittoAPI(
    (userId) => `/api/v4/users/${userId}/kg/subjects/${subjectId}`,
    RenameSubjectResponseSchema,
    { method: "PATCH", body }
  )
}

const PairSubjectSchema = z.object({
  id: z.string(),
  subjectText: z.string(),
  description: z.string().optional(),
  pairCount: z.number().default(0),
  isKeySubject: z.boolean(),
})
export type PairSubject = z.infer<typeof PairSubjectSchema>

const ComprehensivePairDetailsItemSchema = z
  .object({
    id: z.string(),
    firestorePairId: z.string().optional(),
    input: z.array(z.any()).optional(),
    output: z.array(z.any()).optional(),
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
type ComprehensivePairDetailsResponse = Record<string, ComprehensivePairDetails>

function chunkPairIDs(pairIDs: string[], chunkSize: number): string[][] {
  const chunks: string[][] = []
  for (let i = 0; i < pairIDs.length; i += chunkSize) {
    chunks.push(pairIDs.slice(i, i + chunkSize))
  }
  return chunks
}

const SubjectPairsResponseSchema = z.object({
  pairIds: z.array(z.string()),
  subjectCount: z.number().optional(),
  totalPairs: z.number().optional(),
})

/**
 * Get all Firestore pair IDs linked to a subject.
 * Returns all memories (as pair IDs) associated with the given subject ID.
 */
export function getPairIdsBySubjectId(
  subjectId: string
): Promise<Result<z.infer<typeof SubjectPairsResponseSchema>>> {
  return fetchDittoAPI(
    (userId) =>
      `/api/v4/users/${userId}/kg/subjects/pairs?subjectIds=${subjectId}`,
    SubjectPairsResponseSchema
  )
}

/**
 * Get comprehensive pair details using GET request for HTTP caching.
 * Pair IDs are sorted alphabetically to ensure consistent cache keys.
 *
 * @param pairIDs - Array of pair IDs to fetch details for
 * @returns Result containing pair details keyed by pair ID
 */
export async function getComprehensivePairDetails({
  pairIDs,
}: {
  pairIDs: string[]
}): Promise<Result<ComprehensivePairDetailsResponse>> {
  if (pairIDs.length === 0) {
    return Promise.resolve({ ok: {} })
  }

  const sortedUniquePairIDs = [...new Set(pairIDs)].sort()
  const pairIDChunks = chunkPairIDs(
    sortedUniquePairIDs,
    COMPREHENSIVE_PAIR_DETAILS_MAX_IDS_PER_REQUEST
  )

  const results = await Promise.all(
    pairIDChunks.map((pairIDChunk) => {
      const pairIdsParam = pairIDChunk.join(",")
      return fetchDittoAPI(
        (userId) =>
          `/api/v4/users/${userId}/pairs/details?pairIds=${pairIdsParam}`,
        ComprehensivePairDetailsResponseSchema
      )
    })
  )

  const firstError = results.find((result) => result.err)
  if (firstError?.err) {
    return { err: firstError.err }
  }

  return {
    ok: results.reduce<Record<string, ComprehensivePairDetails>>(
      (merged, result) => ({
        ...merged,
        ...(result.ok ?? {}),
      }),
      {}
    ),
  }
}
