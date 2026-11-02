import { z } from "zod"
import {
  normalizeUserHandle,
  type ProfileLink,
  type User,
  UserSchema,
} from "@/api/getUser"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"
import { AuthRequiredError, ResponseValidationError } from "@/types/errors"

export interface ProfileDetailsUpdate {
  profileDescription?: string
  profileLinks?: ProfileLink[]
}

export function updateProfileDetails(
  update: ProfileDetailsUpdate
): Promise<Result<User>> {
  return fetchDittoAPI(
    (userId) => `/api/v2/users/${userId}/profile`,
    UserSchema,
    {
      method: "PATCH",
      body: update,
    }
  ).then(normalizeUserResult)
}

export function deleteProfileAvatar(): Promise<Result<User>> {
  return fetchDittoAPI(
    (userId) => `/api/v2/users/${userId}/profile/avatar`,
    UserSchema,
    {
      method: "DELETE",
    }
  ).then(normalizeUserResult)
}

export async function uploadProfileAvatar(file: File): Promise<Result<User>> {
  try {
    const formData = new FormData()
    formData.append("file", file)
    const response = await fetchWithDittoHeaders(
      (userId) => `/api/v2/users/${userId}/profile/avatar`,
      {
        method: "POST",
        body: formData,
      }
    )

    if (response.status === 401) {
      return { err: new AuthRequiredError() }
    }
    if (!response.ok) {
      const text = await response.text()
      return {
        err: new Error(
          `Failed to upload profile picture: HTTP ${response.status}${text ? ` - ${text}` : ""}`
        ),
      }
    }

    const rawData: unknown = await response.json()
    const parseResult = UserSchema.safeParse(rawData)
    if (!parseResult.success) {
      return {
        err: new ResponseValidationError(
          `Invalid response: ${parseResult.error.message}`,
          { cause: parseResult.error }
        ),
      }
    }
    return { ok: normalizeUserHandle(parseResult.data) }
  } catch (error) {
    return {
      err: error instanceof Error ? error : new Error("Unknown error occurred"),
    }
  }
}

function normalizeUserResult(result: Result<z.infer<typeof UserSchema>>) {
  if (result.err) return result
  return { ok: normalizeUserHandle(result.ok) }
}
