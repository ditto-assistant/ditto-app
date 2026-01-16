import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

// Define the Terms of Service schema
export const TermsOfServiceSchema = z.object({
  id: z.number(),
  content: z.string(),
  version: z.string(),
  published_at: z.string(),
})

// Define the TOS acceptance status schema
export const TOSAcceptanceStatusSchema = z.object({
  has_accepted: z.boolean(),
  tos_version: z.string().optional(),
  accepted_at: z.string().optional(),
})

// Define the accept TOS response schema
const AcceptTOSResponseSchema = z.object({
  success: z.boolean(),
})

// Export types from the schemas
export type TermsOfService = z.infer<typeof TermsOfServiceSchema>
export type TOSAcceptanceStatus = z.infer<typeof TOSAcceptanceStatusSchema>

/**
 * Fetches the Terms of Service from the API
 * @param version - Optional specific version to fetch
 * @returns Result containing TermsOfService or error
 */
export function fetchTermsOfService(version?: string) {
  const url = version
    ? `/api/v2/terms-of-service/${version}`
    : `/api/v2/terms-of-service`
  return fetchDittoAPI(url, TermsOfServiceSchema)
}

/**
 * Checks if the user has accepted the latest Terms of Service
 * @param userId - The user ID to check
 * @returns Result containing TOSAcceptanceStatus or error
 */
export function checkTOSAcceptanceStatus(
  userId: string
): Promise<Result<TOSAcceptanceStatus>> {
  return fetchDittoAPI(
    `/api/v2/users/${userId}/tos-status`,
    TOSAcceptanceStatusSchema
  )
}

/**
 * Accepts the Terms of Service for a user
 * @param userId - The user ID accepting the TOS
 * @param tosId - The ID of the Terms of Service being accepted
 * @returns Result indicating success or error
 */
export function acceptTermsOfService(
  userId: string,
  tosId: number
): Promise<Result<{ success: boolean }>> {
  return fetchDittoAPI(
    `/api/v2/terms-of-service/accept`,
    AcceptTOSResponseSchema,
    {
      method: "POST",
      body: { userID: userId, tosID: tosId },
    }
  )
}
