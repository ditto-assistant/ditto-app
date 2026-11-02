import { z } from "zod"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

const HandleAvailableBackendSchema = z.object({
  available: z.boolean(),
  username: z.string(),
})

const HandleResponseBackendSchema = z.object({
  username: z.string(),
})

export type HandleAvailable = {
  available: boolean
  handle: string
}

export type HandleResponse = {
  handle: string
}

export const handlePattern = /^[a-zA-Z0-9_]{3,20}$/

export function validateDittoHandle(handle: string) {
  const trimmed = handle.trim()
  if (!trimmed) return "Choose a handle first"
  if (!handlePattern.test(trimmed)) {
    return "Use 3-20 letters, numbers, or underscores"
  }
  return ""
}

export async function checkHandleAvailability(
  handle: string
): Promise<HandleAvailable> {
  const response = await fetchDittoAPIOrThrow(
    `/api/v4/username/${encodeURIComponent(handle.trim())}/available`,
    HandleAvailableBackendSchema
  )
  return { available: response.available, handle: response.username }
}

export async function setDittoHandle(handle: string): Promise<HandleResponse> {
  const response = await fetchDittoAPIOrThrow(
    (userId) => `/api/v4/users/${encodeURIComponent(userId)}/username`,
    HandleResponseBackendSchema,
    {
      method: "PUT",
      body: { username: handle.trim() },
    }
  )
  return { handle: response.username }
}
