import { z } from "zod"
import { BASE_URL } from "@/firebaseConfig"
import { getToken } from "@/api/auth"

const WhatsNewPreferencesSchema = z.object({
  dismissedVersions: z.array(z.string()),
})

export type WhatsNewPreferences = z.infer<typeof WhatsNewPreferencesSchema>

export async function getWhatsNewDismissedVersions(
  userID: string
): Promise<string[] | Error> {
  const tok = await getToken()
  if (tok.err) {
    return new Error(`Unable to get token: ${tok.err}`)
  }
  if (!tok.ok) {
    return new Error("No token")
  }

  try {
    const response = await fetch(
      `${BASE_URL}/api/v3/users/${userID}/app-preferences/whats-new`,
      {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tok.ok.token}`,
        },
      }
    )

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
  const tok = await getToken()
  if (tok.err) {
    return new Error(`Unable to get token: ${tok.err}`)
  }
  if (!tok.ok) {
    return new Error("No token")
  }

  try {
    const response = await fetch(
      `${BASE_URL}/api/v3/users/${userID}/app-preferences/whats-new`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tok.ok.token}`,
        },
        body: JSON.stringify({ dismissedVersions }),
      }
    )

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
