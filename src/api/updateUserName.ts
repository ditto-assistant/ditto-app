import { z } from "zod"
import { User, UserSchema } from "@/api/getUser"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

// Define the request schema for updating user name
const UpdateUserNameRequestSchema = z.object({
  firstName: z.string().min(1, "First name is required"),
  lastName: z.string().min(1, "Last name is required"),
})

type UpdateUserNameRequest = z.infer<typeof UpdateUserNameRequestSchema>

export interface UpdateUserNameOptions {
  /** Drop the request if the active account no longer matches its captured scope. */
  expectedUserID?: string
}

export function updateUserName(
  nameData: UpdateUserNameRequest,
  options?: UpdateUserNameOptions
): Promise<Result<User>> {
  return fetchDittoAPI((userId) => `/api/v2/users/${userId}/name`, UserSchema, {
    method: "PATCH",
    body: nameData,
    ...(options?.expectedUserID
      ? { expectedUserID: options.expectedUserID }
      : {}),
  })
}
