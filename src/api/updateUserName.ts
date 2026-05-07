import { z } from "zod"
import { UserSchema } from "@/api/userSchema"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import type { User } from "@/api/userSchema"
import type { Result } from "@/types/common"

// Define the request schema for updating user name
const UpdateUserNameRequestSchema = z.object({
  firstName: z.string().min(1, "First name is required"),
  lastName: z.string().min(1, "Last name is required"),
})

type UpdateUserNameRequest = z.infer<typeof UpdateUserNameRequestSchema>

export function updateUserName(
  nameData: UpdateUserNameRequest
): Promise<Result<User>> {
  return fetchDittoAPI((userId) => `/api/v2/users/${userId}/name`, UserSchema, {
    method: "PATCH",
    body: nameData,
  })
}
