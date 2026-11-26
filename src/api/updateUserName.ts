import { z } from "zod"
import { User, UserSchema } from "@/api/getUser"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

// Define the request schema for updating user name
const UpdateUserNameRequestSchema = z.object({
  firstName: z.string().min(1, "First name is required"),
  lastName: z.string().optional(),
})

type UpdateUserNameRequest = z.infer<typeof UpdateUserNameRequestSchema>

export function updateUserName(
  nameData: UpdateUserNameRequest
): Promise<Result<User>> {
  return fetchDittoAPI((userId) => `/api/v2/users/${userId}/name`, UserSchema, {
    method: "PATCH",
    body:
      nameData.lastName === undefined
        ? { firstName: nameData.firstName, lastName: "" }
        : nameData,
  })
}
