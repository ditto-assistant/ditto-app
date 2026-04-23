import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { UserSchema } from "./userSchema"
import type {
  EnterKeyBehavior,
  MemoryPreferences,
  PreferredModels,
  ToolPreferences,
} from "./userSchema"

// Type definitions for preference updates
export type UserPreferencesUpdate = {
  preferredModels?: Partial<PreferredModels>
  theme?: "light" | "dark" | "system"
  tools?: Partial<ToolPreferences>
  memory?: Partial<MemoryPreferences>
  enterKeyBehavior?: EnterKeyBehavior
  reasoningEffort?: ReasoningEffort
  onboardingDismissed?: boolean
}

export type ReasoningEffort =
  | ""
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"

/**
 * Updates user preferences on the server
 * @param preferences The preferences to update
 * @returns Result<User> - caller can check for "HTTP 402" in error for payment required
 */
export function updateUserPreferences(preferences: UserPreferencesUpdate) {
  return fetchDittoAPIOrThrow(
    (userId) => `/api/v2/users/${userId}`,
    UserSchema,
    {
      method: "PATCH",
      body: preferences,
    }
  )
}
