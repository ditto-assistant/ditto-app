import { BASE_URL } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import {
  MemoryPreferences,
  PreferredModels,
  ToolPreferences,
  User,
  UserSchema,
} from "./getUser"

// Special error for payment required
export const ErrorPaymentRequired = new Error("Payment required")

// Type definitions for preference updates
export type UserPreferencesUpdate = {
  preferredModels?: Partial<PreferredModels>
  theme?: "light" | "dark" | "system"
  tools?: Partial<ToolPreferences>
  memory?: Partial<MemoryPreferences>
}

/**
 * Updates user preferences on the server
 * @param userID The user ID to update preferences for
 * @param preferences The preferences to update
 * @returns Either User object on success or Error on failure
 */
export async function updateUserPreferences(
  userID: string,
  preferences: UserPreferencesUpdate
): Promise<User | Error> {
  try {
    const response = await fetchWithDittoHeaders(
      () => `${BASE_URL}/api/v2/users/${userID}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(preferences),
      }
    )

    if (response.status === 401) {
      return new Error("User not logged in")
    }

    // Handle special error cases
    if (response.status === 402) {
      return ErrorPaymentRequired
    }

    if (!response.ok) {
      const errorText = await response.text()
      return new Error(
        `Failed to update preferences: HTTP ${response.status} - ${errorText}`
      )
    }

    // Parse and validate response
    const data = await response.json()

    // Validate response with Zod
    const validatedData = UserSchema.safeParse(data)
    if (!validatedData.success) {
      console.error("Validation error:", validatedData.error)
      return new Error("Invalid response from server")
    }

    return validatedData.data
  } catch (error) {
    console.error("Error updating user preferences:", error)
    return error instanceof Error ? error : new Error("Unknown error occurred")
  }
}
