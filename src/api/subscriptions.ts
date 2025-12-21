import { BASE_URL } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { Result } from "@/types/common"

export interface SubscriptionPrice {
  lookupKey: string
  amount: number
  currency: string
  interval: "month" | "year"
}

export interface SubscriptionTier {
  name: string
  description: string
  features: string[]
  prices: SubscriptionPrice[]
  mostPopular: boolean
  planTier: number
}

export interface SubscriptionResponse {
  tiers: SubscriptionTier[]
}

export async function getSubscriptionTiers(): Promise<
  Result<SubscriptionResponse>
> {
  try {
    const response = await fetchWithDittoHeaders(
      () => `${BASE_URL}/api/v2/subscriptions`,
      {
        method: "GET",
        headers: { "Content-Type": "application/json" },
      }
    )

    if (response.status === 401) {
      return { err: "User not logged in" }
    }

    if (response.ok) {
      const data: SubscriptionResponse = await response.json()
      return { ok: data }
    } else {
      return {
        err: `Unable to fetch subscription tiers. Error: ${response.status}`,
      }
    }
  } catch (error) {
    console.error(error)
    return { err: `Unable to fetch subscription tiers. Error: ${error}` }
  }
}
