import { z } from "zod"
import { Result } from "@/types/common"
import { ErrorPaymentRequired } from "@/types/errors"

export const API_ERRORS = {
  UNAUTHORIZED: "User not logged in",
  UNKNOWN: "Unknown error occurred",
  INVALID_RESPONSE: "Invalid response from server",
} as const

export function checkAuthError<T>(response: Response): Result<T> | null {
  if (response.status === 401) return { err: API_ERRORS.UNAUTHORIZED }
  return null
}

export function checkAuthErrorAsError(response: Response): Error | null {
  if (response.status === 401) return new Error(API_ERRORS.UNAUTHORIZED)
  return null
}

export function checkPaymentError(response: Response): Error | null {
  if (response.status === 402) return ErrorPaymentRequired
  return null
}

export async function buildErrorResponse(
  response: Response,
  action: string
): Promise<Error> {
  const errorText = await response.text()
  return new Error(
    `Failed to ${action}: HTTP ${response.status} - ${errorText}`
  )
}

export function validateResponse<T>(
  schema: z.ZodType<T>,
  data: unknown,
  context?: string
): T | Error {
  const result = schema.safeParse(data)
  if (!result.success) {
    console.error(
      `Validation error${context ? ` (${context})` : ""}:`,
      result.error
    )
    return new Error(API_ERRORS.INVALID_RESPONSE)
  }
  return result.data
}

export function handleCatchError(error: unknown, context: string): Error {
  console.error(`Error ${context}:`, error)
  return error instanceof Error ? error : new Error(API_ERRORS.UNKNOWN)
}
