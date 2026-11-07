import { queryData } from "@/lib/queryData"
import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { z } from "zod"
import { useAuth } from "@/hooks/useAuth"
import { friendRequestsQueryKey } from "@/hooks/useFriends"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { createSignal, onCleanup } from "solid-js"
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
  /** False only for an account that has never accepted any version. */
  ever_accepted: z.boolean().optional(),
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

export interface SignupEmailChoices {
  noticeVersion: string
  onboarding: boolean
  newsletter: boolean
  productUpdates: boolean
}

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
  ageAcknowledged: boolean,
  emailChoices?: SignupEmailChoices
): Promise<Result<{ success: boolean }>> {
  return fetchDittoAPI(
    `/api/v2/terms-of-service/accept`,
    AcceptTOSResponseSchema,
    {
      method: "POST",
      body: {
        userID: userId,
        tosID: tosId,
        ageAcknowledged,
        ...(emailChoices ? { emailChoices } : {}),
      },
    }
  )
}

interface UseTermsOfServiceResult {
  tos: TermsOfService | null
  status: TOSAcceptanceStatus | null
  tosLoading: boolean
  statusLoading: boolean
  error: string | null
  acceptTOS: (
    tosId: number,
    ageAcknowledged: boolean,
    emailChoices?: SignupEmailChoices
  ) => Promise<boolean>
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
      emailChoices,
    }: {
      uid: string
      tosId: number
      ageAcknowledged: boolean
      emailChoices?: SignupEmailChoices
    }) => {
      const result = await acceptTermsOfService(
        uid,
        tosId,
        ageAcknowledged,
        emailChoices
      )
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to accept Terms of Service")
      }
      return result.ok.success
    },
    onSuccess: (success, variables) => {
      if (!success) return
      const userId = variables.uid
      const tosVersion = queryData(tosQuery)?.version
      if (tosVersion) {
        rememberAcceptedTOS(userId, tosVersion)
      }

      // Directly set the TOS status as accepted instead of refetching
      // This avoids race conditions where the refetch returns stale data
      queryClient.setQueryData<TOSAcceptanceStatus>(
        ["tosStatus", userId],
        (oldData) => ({
          has_accepted: true,
          ever_accepted: true,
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
    ageAcknowledged: boolean,
    emailChoices?: SignupEmailChoices
  ): Promise<boolean> => {
    const userId = user()?.uid
    if (!userId || !ageAcknowledged) return false

    try {
      return await acceptMutation.mutate({
        uid: userId,
        tosId,
        ageAcknowledged,
        emailChoices,
      })
    } catch (error) {
      console.error(`Error accepting TOS: ${error}`)
      return false
    }
  }

  // HomeScreen's prompt gates read these getters during rendering. Even a
  // successful cached resource read subscribes that shell to Suspense: when
  // the startup refresh settles, it detaches the focused composer and closes
  // the native keyboard. Project both resources outside render tracking while
  // keeping pending (including an account change) distinct from acceptance.
  const [cacheVersion, setCacheVersion] = createSignal(0, { ownedWrite: true })
  const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
    if (event.type === "updated" || event.type === "removed") {
      const key = event.query.queryKey
      if (key[0] === "termsOfService" || key[0] === "tosStatus")
        setCacheVersion((value) => value + 1)
    }
  })
  onCleanup(unsubscribe)
  const tos = () => {
    cacheVersion()
    return (
      queryClient.getQueryData<TermsOfService>(["termsOfService", version]) ??
      null
    )
  }
  const status = () => {
    cacheVersion()
    const uid = user()?.uid
    const currentStatus = uid
      ? (queryClient.getQueryData<TOSAcceptanceStatus>(["tosStatus", uid]) ??
        null)
      : null
    if (!currentStatus) return null
    // A persisted rejection (or old Terms document) is not evidence that the
    // account still needs consent. Revalidate both halves before opening a
    // prompt; a matching acceptance can keep the shell usable during refresh.
    if (hasAcceptedCurrentTOS(currentStatus, tos(), uid)) return currentStatus
    if (
      !statusQuery.isFetchedAfterMount ||
      (!version && !tosQuery.isFetchedAfterMount) ||
      !statusQuery.isSuccess ||
      !tosQuery.isSuccess ||
      statusQuery.isFetching ||
      tosQuery.isFetching
    )
      return null
    return currentStatus
  }

  return {
    get tos() {
      return tos()
    },
    get status() {
      return status()
    },
    get tosLoading() {
      return tosQuery.isPending
    },
    get statusLoading() {
      return (
        status() === null &&
        !statusQuery.isError &&
        !tosQuery.isError &&
        (!statusQuery.isFetchedAfterMount ||
          (!version && !tosQuery.isFetchedAfterMount))
      )
    },
    get error() {
      return tosQuery.error?.message || statusQuery.error?.message || null
    },
    acceptTOS: handleAcceptTOS,
  }
}
