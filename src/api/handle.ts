import { z } from "zod"
import { msg, type TranslateFn } from "@/i18n"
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

// The backend's handle rule (usernameRegex in backend pkg/api/v4/username.go):
// 3-20 ASCII letters, digits or underscores. Every handle input reads these, so
// the field's maxlength, the inline message and the check agree with the server.
export const HANDLE_MIN_LENGTH = 3
export const HANDLE_MAX_LENGTH = 20
// Leave room for @ and one excess character so an overlong paste still fails validation.
export const HANDLE_INPUT_MAX_LENGTH = HANDLE_MAX_LENGTH + 2
const HANDLE_CHARACTERS = /^[a-zA-Z0-9_]*$/
export const handlePattern = new RegExp(
  `^[a-zA-Z0-9_]{${HANDLE_MIN_LENGTH},${HANDLE_MAX_LENGTH}}$`
)

const identity: TranslateFn = (key, params) =>
  params
    ? key.replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
        name in params ? String(params[name]) : match
      )
    : key

/**
 * What a handle input holds once the "@" a person types out of habit is gone.
 * The field already shows the @, and a leading one must not count against the
 * 20-character cap.
 */
export function handleFromInput(value: string) {
  return value.replace(/^\s*@/, "")
}

/**
 * Why `handle` would be refused, in the app's words, or "" when the backend
 * would accept its format. Reserved and taken handles are the server's call
 * and arrive as username_* refusal codes (handleRefusalMessage).
 */
export function validateDittoHandle(handle: string, t: TranslateFn = identity) {
  const trimmed = handle.trim()
  if (!trimmed) return t(msg("Choose a handle first"))
  if (!HANDLE_CHARACTERS.test(trimmed)) {
    return t(msg("Use only letters, numbers, or underscores."))
  }
  if (trimmed.length < HANDLE_MIN_LENGTH) {
    return t(msg("Use at least {{min}} characters."), {
      min: HANDLE_MIN_LENGTH,
    })
  }
  if (trimmed.length > HANDLE_MAX_LENGTH) {
    return t(msg("Use {{max}} characters or fewer."), {
      max: HANDLE_MAX_LENGTH,
    })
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
