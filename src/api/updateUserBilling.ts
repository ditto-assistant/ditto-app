import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { UserSchema } from "./userSchema"

export interface UpdateUserBillingRequest {
  autoTopupEnabled?: boolean
  autoTopupAmountCents?: number
  autoTopupThresholdCents?: number
  autoTopupMonthlyBudgetCents?: number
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
