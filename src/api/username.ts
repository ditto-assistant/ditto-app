import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

export const UsernameAvailableSchema = z.object({
  available: z.boolean(),
  username: z.string(),
})

export const UsernameResponseSchema = z.object({
  username: z.string(),
})

export type UsernameAvailable = z.infer<typeof UsernameAvailableSchema>
export type UsernameResponse = z.infer<typeof UsernameResponseSchema>

export const usernamePattern = /^[a-zA-Z0-9_]{3,20}$/

export function validateDittoUsername(username: string) {
  const trimmed = username.trim()
  if (!trimmed) return "Choose a username first"
  if (!usernamePattern.test(trimmed)) {
    return "Use 3-20 letters, numbers, or underscores"
  }
  return ""
}

export function checkUsernameAvailability(username: string) {
  return fetchDittoAPIOrThrow(
    `/api/v4/username/${encodeURIComponent(username.trim())}/available`,
    UsernameAvailableSchema
  )
}

export function setDittoUsername(username: string) {
  return fetchDittoAPIOrThrow(
    (userId) => `/api/v4/users/${encodeURIComponent(userId)}/username`,
    UsernameResponseSchema,
    {
      method: "PUT",
      body: { username: username.trim() },
    }
  )
}
