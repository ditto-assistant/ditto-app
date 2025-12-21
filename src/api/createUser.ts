import { z } from "zod"
import { BASE_URL } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { Result } from "@/types/common"

// Define the request schema for creating a user
export const CreateUserRequestSchema = z.object({
  userID: z.string(),
  email: z.string().email(),
  firstName: z.string(),
  lastName: z.string(),
})

export type CreateUserRequest = z.infer<typeof CreateUserRequestSchema>

export async function createUser(
  userData: CreateUserRequest
): Promise<Result<void>> {
  try {
    const response = await fetchWithDittoHeaders(`${BASE_URL}/api/v2/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(userData),
    })

    if (response.status === 401) {
      return { err: "User not logged in" }
    }

    if (response.ok) {
      return { ok: undefined }
    } else {
      const errorText = await response.text()
      return {
        err: `Unable to create user. Error: ${response.status} - ${errorText}`,
      }
    }
  } catch (error) {
    console.error("Fetch error:", error)
    return { err: `Unable to create user. Error: ${error}` }
  }
}
