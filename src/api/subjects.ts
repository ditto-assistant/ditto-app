import { z } from "zod"
import { routes } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { Result } from "@/types/common"

// Response schemas
export const SubjectWithCountSchema = z.object({
  id: z.string(),
  subjectText: z.string(),
  description: z.string().optional(),
  pairCount: z.number(),
})
export type SubjectWithCount = z.infer<typeof SubjectWithCountSchema>

export const SubjectsForPairsResponseSchema = z.object({
  results: z.record(z.string(), z.array(SubjectWithCountSchema)),
})
export type SubjectsForPairsResponse = z.infer<
  typeof SubjectsForPairsResponseSchema
>

export async function getSubjectsForPairs(
  userID: string,
  pairIDs: string[]
): Promise<Result<Map<string, SubjectWithCount[]>>> {
  if (pairIDs.length === 0) {
    return { ok: new Map() }
  }

  try {
    const url = new URL(routes.pairSubjects(userID))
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

    if (response.ok) {
      const rawData: unknown = await response.json()
      const validatedResponse =
        SubjectsForPairsResponseSchema.safeParse(rawData)
      if (!validatedResponse.success) {
        console.error(
          "Response validation error:",
          validatedResponse.error.flatten()
        )
        return {
          err: `Invalid response data: ${validatedResponse.error.message}`,
        }
      }

      return { ok: new Map(Object.entries(validatedResponse.data.results)) }
    } else {
      return {
        err: `Failed to get subjects for pairs. Error: ${response.status}`,
      }
    }
  } catch (error) {
    return { err: `Failed to get subjects for pairs. Error: ${error}` }
  }
}
