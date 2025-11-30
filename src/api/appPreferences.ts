import { z } from "zod"
import { BASE_URL } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"

const WhatsNewPreferencesSchema = z.object({
  dismissedVersions: z.array(z.string()),
})

export type WhatsNewPreferences = z.infer<typeof WhatsNewPreferencesSchema>

export async function getWhatsNewDismissedVersions(
  userID: string
): Promise<string[] | Error> {
  try {
    const response = await fetchWithDittoHeaders(
      () => `${BASE_URL}/api/v3/users/${userID}/app-preferences/whats-new`,
      {
        method: "GET",
        headers: { "Content-Type": "application/json" },
      }
    )

    if (response.status === 401) {
      return new Error("User not logged in")
    }

    if (!response.ok) {
      const errorText = await response.text()
      return new Error(
        `Failed to get dismissed versions: HTTP ${response.status} - ${errorText}`
      )
    }

    const data = await response.json()

    const validatedData = WhatsNewPreferencesSchema.safeParse(data)
    if (!validatedData.success) {
      console.error("Validation error:", validatedData.error)
      return new Error("Invalid response from server")
    }

    return validatedData.data.dismissedVersions
  } catch (error) {
    console.error("Error getting dismissed versions:", error)
    return error instanceof Error ? error : new Error("Unknown error occurred")
  }
}

export async function saveWhatsNewDismissedVersions(
  userID: string,
  dismissedVersions: string[]
): Promise<void | Error> {
  try {
    const response = await fetchWithDittoHeaders(
      () => `${BASE_URL}/api/v3/users/${userID}/app-preferences/whats-new`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dismissedVersions }),
      }
    )

    if (response.status === 401) {
      return new Error("User not logged in")
    }

    if (!response.ok) {
      const errorText = await response.text()
      return new Error(
        `Failed to save dismissed versions: HTTP ${response.status} - ${errorText}`
      )
    }
  } catch (error) {
    console.error("Error saving dismissed versions:", error)
    return error instanceof Error ? error : new Error("Unknown error occurred")
  }
}
