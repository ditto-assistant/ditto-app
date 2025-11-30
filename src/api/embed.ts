import { Result } from "@/types/common"
import { routes } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"

// Embeds text into vector space.
export async function embed(request: {
  userID: string
  text: string
  model: string
}): Promise<Result<number[]>> {
  try {
    const response = await fetchWithDittoHeaders(routes.embed, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
    })

    if (response.status === 401) {
      return { err: "User not logged in" }
    }

    if (response.ok) {
      const data = await response.json()
      return { ok: data }
    } else {
      return {
        err: `Unable to create embedding. Error: ${response.status}`,
      }
    }
  } catch (error) {
    console.error(error)
    return { err: `Unable to create embedding. Error: ${error}` }
  }
}
