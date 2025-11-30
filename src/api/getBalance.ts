import { routes } from "@/firebaseConfig"
import { Result } from "@/types/common"
import { z } from "zod"
import { fetchWithDittoHeaders } from "@/lib/fetch"

const BalanceSchema = z.object({
  balance: z.number(),
  planTier: z.number(),
  subscriptionStatus: z.string(),
  currentPeriodEnd: z.coerce.date().optional(),
})

export type Balance = z.infer<typeof BalanceSchema>

// Retrieves the user's balance.
export async function getBalance(): Promise<Result<Balance>> {
  try {
    const response = await fetchWithDittoHeaders(
      (userID) => routes.balance(userID),
      {
        method: "GET",
        headers: { Accept: "application/json" },
      }
    )

    if (response.status === 401) {
      return { err: "getBalance: User not logged in" }
    }

    if (response.ok) {
      const rawData: unknown = await response.json()
      const result = BalanceSchema.safeParse(rawData)

      if (result.success) {
        return { ok: result.data }
      } else {
        console.error("Zod validation error:", result.error.flatten())
        return {
          err: `getBalance: Invalid balance data received. Error: ${result.error.message}`,
        }
      }
    } else {
      return { err: `getBalance: Unable to get balance: ${response.status}` }
    }
  } catch (error) {
    console.error("Fetch error:", error)
    return { err: `getBalance: Network error: ${error}` }
  }
}
