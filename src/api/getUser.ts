import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"
import { UserSchema } from "./userSchema"
import type {
  Billing,
  EnterKeyBehavior,
  MemoryPreferences,
  PreferredModels,
  ToolPreferences,
  User,
} from "./userSchema"

export { UserSchema }
export type {
  Billing,
  EnterKeyBehavior,
  MemoryPreferences,
  PreferredModels,
  ToolPreferences,
  User,
}

export function getUser(): Promise<Result<User>> {
  return fetchDittoAPI((userId) => `/api/v2/users/${userId}`, UserSchema)
}
