import { z } from "zod"
import { BASE_URL } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"

// Response schema for the v2 presign endpoint
export const PresignURLV2ResponseSchema = z.object({
  presignedURL: z.string(),
  expiration: z.string().transform((str) => new Date(str)),
})

export type PresignURLV2Response = z.infer<typeof PresignURLV2ResponseSchema>

/**
 * Presigns a URL using the v2 endpoint with filepath validation
 */
export async function presignURLV2(
  filePath: string
): Promise<PresignURLV2Response | Error> {
  try {
    const response = await fetchWithDittoHeaders(
      (userID) => `${BASE_URL}/api/v2/users/${userID}/presign-url`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filePath }),
      }
    )

    if (response.status === 401) {
      return new Error("User not logged in")
    }

    if (!response.ok) {
      const errorText = await response.text()
      return new Error(
        `Failed to presign URL: HTTP ${response.status} - ${errorText}`
      )
    }

    const data = await response.json()
    const validatedData = PresignURLV2ResponseSchema.safeParse(data)
    if (!validatedData.success) {
      console.error("Validation error:", validatedData.error)
      return new Error("Invalid response from server")
    }

    return validatedData.data
  } catch (error) {
    console.error("Error presigning URL:", error)
    return error instanceof Error ? error : new Error("Unknown error occurred")
  }
}
