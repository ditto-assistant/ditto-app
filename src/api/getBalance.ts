import { getToken } from "@/api/auth"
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
  const tok = await getToken()
  if (tok.err) {
    console.error(tok.err)
    return { err: `getBalance: Unable to get auth token: ${tok.err}` }
  }
  if (!tok.ok) {
    return { err: "getBalance: No token" }
  }

  try {
    const response = await fetchWithDittoHeaders(
      routes.balance(tok.ok.userID),
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${tok.ok?.token}`,
          Accept: "application/json",
        },
      }
    )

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

const AirdropResponseSchema = z.object({
  success: z.boolean(),
  dropAmount: z.number().optional(),
})

export async function triggerAirdrop(): Promise<Result<number>> {
  const tok = await getToken()
  if (tok.err || !tok.ok) {
    return { err: "No token" }
  }

  try {
    const response = await fetchWithDittoHeaders(
      routes.airdrop(tok.ok.userID),
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tok.ok?.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email: tok.ok.email }),
      }
    )

    if (response.ok) {
      const data = await response.json()
      const result = AirdropResponseSchema.safeParse(data)
      if (result.success && result.data.dropAmount !== undefined) {
        return { ok: result.data.dropAmount }
      }
      return { ok: 0 }
    }
    return { err: `Airdrop failed: ${response.status}` }
  } catch (error) {
    return { err: `Airdrop error: ${error}` }
  }
}
