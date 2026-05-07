import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { UserSchema } from "./userSchema"

interface UpdateUserBillingRequest {
  overageEnabled?: boolean
}

export function updateUserBilling(request: UpdateUserBillingRequest) {
  return fetchDittoAPIOrThrow(
    (userId) => `/api/v2/users/${userId}/billing`,
    UserSchema,
    {
      method: "PATCH",
      body: request,
    }
  )
}
