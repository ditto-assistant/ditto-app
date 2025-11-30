import { z } from "zod"
import { BASE_URL } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"

// Response schemas
export const UserDraftResponseSchema = z.object({
  prompt: z.string(),
  image: z.string().optional(),
})
export type UserDraftResponse = z.infer<typeof UserDraftResponseSchema>

// Request schemas
export const UserDraftRequestSchema = z.object({
  prompt: z.string(),
  image: z.string().optional(),
})
export type UserDraftRequest = z.infer<typeof UserDraftRequestSchema>

/**
 * Save a prompt draft for the user
 */
export async function savePromptDraft(
  userID: string,
  prompt: string
): Promise<void | Error> {
  try {
    const response = await fetchWithDittoHeaders(
      () => `${BASE_URL}/api/v3/users/${userID}/drafts`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt }),
      }
    )

    if (response.status === 401) {
      return new Error("User not logged in")
    }

    if (!response.ok) {
      const errorText = await response.text()
      return new Error(
        `Failed to save draft: HTTP ${response.status} - ${errorText}`
      )
    }

    return
  } catch (error) {
    console.error("Error saving draft:", error)
    return error instanceof Error ? error : new Error("Unknown error occurred")
  }
}

/**
 * Get the user's saved prompt draft
 */
export async function getPromptDraft(
  userID: string
): Promise<UserDraftResponse | Error> {
  try {
    const response = await fetchWithDittoHeaders(
      () => `${BASE_URL}/api/v3/users/${userID}/drafts`,
      { method: "GET" }
    )

    if (response.status === 401) {
      return new Error("User not logged in")
    }

    if (!response.ok) {
      const errorText = await response.text()
      return new Error(
        `Failed to get draft: HTTP ${response.status} - ${errorText}`
      )
    }

    const data = await response.json()
    const validatedData = UserDraftResponseSchema.safeParse(data)
    if (!validatedData.success) {
      console.error("Validation error:", validatedData.error)
      return new Error("Invalid response from server")
    }

    return validatedData.data
  } catch (error) {
    console.error("Error getting draft:", error)
    return error instanceof Error ? error : new Error("Unknown error occurred")
  }
}
