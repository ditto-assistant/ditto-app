import { z } from "zod"
import { User, UserSchema } from "@/api/getUser"
import { BASE_URL } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { Result } from "@/types/common"

// Define the request schema for updating user name
export const UpdateUserNameRequestSchema = z.object({
  firstName: z.string().min(1, "First name is required"),
  lastName: z.string().min(1, "Last name is required"),
})

export type UpdateUserNameRequest = z.infer<typeof UpdateUserNameRequestSchema>

export async function updateUserName(
  nameData: UpdateUserNameRequest
): Promise<Result<User>> {
  try {
    const response = await fetchWithDittoHeaders(
      (userID) => `${BASE_URL}/api/v2/users/${userID}/name`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(nameData),
      }
    )

    if (response.status === 401) {
      return { err: "User not logged in" }
    }

    if (response.ok) {
      const rawData: unknown = await response.json()
      const result = UserSchema.safeParse(rawData)
      if (result.success) {
        return { ok: result.data }
      } else {
        console.error("Zod validation error:", result.error.flatten())
        return {
          err: `Invalid user data received from API. Error: ${result.error.message}`,
        }
      }
    } else {
      const errorText = await response.text()
      return {
        err: `Unable to update user name. Error: ${response.status} - ${errorText}`,
      }
    }
  } catch (error) {
    console.error("Fetch error:", error)
    return { err: `Unable to update user name. Error: ${error}` }
  }
}
