import { Result } from "@/types/common"
import { BASE_URL } from "@/firebaseConfig"
import { getToken } from "@/api/auth"
import { Memory } from "@/api/getMemories"

export async function fetchSingleMemory(
  userID: string,
  pairID: string
): Promise<Result<Memory>> {
  try {
    const tok = await getToken()
    if (tok.err) {
      console.error(tok.err)
      return { err: "Unable to get token" }
    }
    if (!tok.ok) {
      return { err: "No token" }
    }

    const response = await fetch(
      `${BASE_URL}/api/v2/users/${userID}/conversations/${pairID}`,
      {
        headers: {
          Authorization: `Bearer ${tok.ok.token}`,
        },
      }
    )

    if (!response.ok) {
      // Try to read error message from response body
      let errorMessage = `Unable to retrieve memory. Error: ${response.status}`
      try {
        const errorText = await response.text()
        if (errorText) {
          errorMessage = errorText.trim()
        }
      } catch {
        // If we can't read the body, use the default message
      }
      return { err: errorMessage }
    }

    const data = (await response.json()) as Memory
    return { ok: data }
  } catch (error) {
    console.error(error)
    return { err: `Unable to retrieve memory. Error: ${error}` }
  }
}
