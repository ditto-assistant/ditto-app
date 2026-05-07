import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { Result } from "@/types/common"
import { UserSchema } from "./userSchema"
import type { User } from "./userSchema"

export function getUser(): Promise<Result<User>> {
  return fetchDittoAPI((userId) => `/api/v2/users/${userId}`, UserSchema)
}
