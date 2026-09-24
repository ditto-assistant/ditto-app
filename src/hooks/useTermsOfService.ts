import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { z } from "zod"
import { useAuth } from "@/hooks/useAuth"
import { friendRequestsQueryKey } from "@/hooks/useFriends"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { Result } from "@/types/common"

// Define the Terms of Service schema
const TermsOfServiceSchema = z.object({
  id: z.number(),
  content: z.string(),
  version: z.string(),
  published_at: z.string(),
})

// Define the TOS acceptance status schema
const TOSAcceptanceStatusSchema = z.object({
  has_accepted: z.boolean(),
  tos_version: z.string().optional(),
  accepted_at: z.string().optional(),
})

// Define the accept TOS response schema
const AcceptTOSResponseSchema = z.object({
  success: z.boolean(),
})

// Types from the schemas
type TermsOfService = z.infer<typeof TermsOfServiceSchema>
type TOSAcceptanceStatus = z.infer<typeof TOSAcceptanceStatusSchema>

const TOS_ACCEPTANCE_STORAGE_PREFIX = "ditto:tos-accepted"

function getTOSAcceptanceStorageKey(userId: string, tosVersion: string) {
  return `${TOS_ACCEPTANCE_STORAGE_PREFIX}:${userId}:${tosVersion}`
}

export function rememberAcceptedTOS(userId: string, tosVersion: string) {
  try {
    localStorage.setItem(getTOSAcceptanceStorageKey(userId, tosVersion), "true")
  } catch {
    // localStorage can be unavailable in restricted browser contexts.
  }
}

export function hasLocallyAcceptedTOS(userId: string, tosVersion: string) {
  try {
    return (
      localStorage.getItem(getTOSAcceptanceStorageKey(userId, tosVersion)) ===
      "true"
    )
  } catch {
    return false
  }
}

export function hasAcceptedCurrentTOS(
  status: TOSAcceptanceStatus | null,
  tos: TermsOfService | null,
  userId: string | undefined
) {
  if (!status?.has_accepted || !tos) return false
  if (status.tos_version === tos.version) return true

  // Some status responses only report that the user has accepted, not the
  // accepted version. Native restarts are more likely to lose the optimistic
  // query cache, so fall back to the version recorded after a successful
  // server-side accept on this device.
  return (
    !status.tos_version &&
    !!userId &&
    hasLocallyAcceptedTOS(userId, tos.version)
  )
}

/**
 * Accepts the Terms of Service for a user
 * @param userId - The user ID accepting the TOS
 * @param tosId - The ID of the Terms of Service being accepted
 * @param ageAcknowledged - Whether the user confirmed the required age
 * @returns Result indicating success or error
 */
function acceptTermsOfService(
  userId: string,
  tosId: number,
  ageAcknowledged: boolean
): Promise<Result<{ success: boolean }>> {
  return fetchDittoAPI(
    `/api/v2/terms-of-service/accept`,
    AcceptTOSResponseSchema,
    {
      method: "POST",
      body: { userID: userId, tosID: tosId, ageAcknowledged },
    }
  )
}

interface UseTermsOfServiceResult {
  tos: TermsOfService | null
  status: TOSAcceptanceStatus | null
  tosLoading: boolean
  statusLoading: boolean
  error: string | null
  acceptTOS: (tosId: number, ageAcknowledged: boolean) => Promise<boolean>
}

/**
 * Hook to fetch and manage the Terms of Service from the API
 * @param version - Optional version to fetch a specific TOS version
 * @returns Result containing tos data, loading state, error, and management functions
 */
export function useTermsOfService(version?: string): UseTermsOfServiceResult {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  const tosQuery = useDittoQuery({
    queryKey: ["termsOfService", version],
    url: version
      ? `/api/v2/terms-of-service/${version}`
      : `/api/v2/terms-of-service`,
    schema: TermsOfServiceSchema,
    requiresAuth: false,
    staleTime: version ? 24 * 60 * 60 * 1000 : 0,
    gcTime: 24 * 60 * 60 * 1000,
    refetchOnMount: version ? false : "always",
    cache: version ? undefined : "no-store",
  })

  const statusQuery = useDittoQuery({
    queryKey: ["tosStatus"],
    url: (userId) => `/api/v2/users/${userId}/tos-status`,
    schema: TOSAcceptanceStatusSchema,
    refetchOnWindowFocus: false,
    refetchOnMount: "always",
    staleTime: 0,
  })

  // Mutation to accept the Terms of Service
  const acceptMutation = useMutation(() => ({
    mutationFn: async ({
      uid,
      tosId,
      ageAcknowledged,
    }: {
      uid: string
      tosId: number
      ageAcknowledged: boolean
    }) => {
      const result = await acceptTermsOfService(uid, tosId, ageAcknowledged)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to accept Terms of Service")
      }
      return result.ok.success
    },
    onSuccess: (success, variables) => {
      if (!success) return
      const userId = variables.uid
      const tosVersion = tosQuery.data?.version
      if (tosVersion) {
        rememberAcceptedTOS(userId, tosVersion)
      }

      // Directly set the TOS status as accepted instead of refetching
      // This avoids race conditions where the refetch returns stale data
      queryClient.setQueryData<TOSAcceptanceStatus>(
        ["tosStatus", userId],
        (oldData) => ({
          has_accepted: true,
          tos_version: tosVersion ?? oldData?.tos_version,
          accepted_at: new Date().toISOString(),
        })
      )
      // Verified onboarding attaches email-addressed invitations to this
      // account. Refresh a Friends screen that loaded before acceptance.
      queryClient.invalidateQueries({ queryKey: friendRequestsQueryKey })
    },
  }))

  // Helper function to accept TOS
  const handleAcceptTOS = async (
    tosId: number,
    ageAcknowledged: boolean
  ): Promise<boolean> => {
    const userId = user()?.uid
    if (!userId || !ageAcknowledged) return false

    try {
      return await acceptMutation.mutateAsync({
        uid: userId,
        tosId,
        ageAcknowledged,
      })
    } catch (error) {
      console.error(`Error accepting TOS: ${error}`)
      return false
    }
  }

  // Return object with getters to maintain SolidJS reactivity.
  // Guard with isPending, not just isLoading: a persist-rehydrated / re-keyed
  // query is status:"pending" + fetchStatus:"idle" (isLoading false) with .data
  // still undefined, so reading .data here would suspend. These getters are read
  // in render scope on the always-mounted home path (HomeScreen's
  // blockUsernamePrompt() and OnboardingConsentDialog's tosContent()), so an
  // idle-pending read would suspend the app-wide AppSkeleton boundary and remount
  // the whole shell (incl. the chat composer). Return the same null the empty
  // case already yields. See #1845.
  return {
    get tos() {
      return tosQuery.isPending ? null : tosQuery.data || null
    },
    get status() {
      return statusQuery.isPending ? null : statusQuery.data || null
    },
    get tosLoading() {
      return tosQuery.isPending
    },
    get statusLoading() {
      return statusQuery.isPending
    },
    get error() {
      return tosQuery.error?.message || statusQuery.error?.message || null
    },
    acceptTOS: handleAcceptTOS,
  }
}
