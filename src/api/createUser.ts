import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"

// Define the request schema for creating a user
const CreateUserRequestSchema = z.object({
  userID: z.string(),
  email: z.email(),
  firstName: z.string(),
  lastName: z.string(),
})

export type CreateUserRequest = z.infer<typeof CreateUserRequestSchema>

export function createUser(userData: CreateUserRequest) {
  return fetchDittoAPI("/api/v2/users", z.void(), {
    method: "POST",
    body: userData,
  })
}
