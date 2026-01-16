import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query"
import {
  acceptTermsOfService,
  checkTOSAcceptanceStatus,
  fetchTermsOfService,
  TermsOfService,
  TOSAcceptanceStatus,
} from "@/api/tos"

interface UseTermsOfServiceResult {
  tos: TermsOfService | null
  status: TOSAcceptanceStatus | null
  tosLoading: boolean
  statusLoading: boolean
  error: string | null
  acceptTOS: (tosId: number) => Promise<boolean>
}

/**
 * Hook to fetch and manage the Terms of Service from the API
 * @param userId - Optional user ID to check acceptance status
 * @param version - Optional version to fetch a specific TOS version
 * @returns Result containing tos data, loading state, error, and management functions
 */
export function useTermsOfService(
  userId?: string,
  version?: string
): UseTermsOfServiceResult {
  const queryClient = useQueryClient()

  // Query to fetch the Terms of Service
  // Don't destructure - access properties directly to maintain SolidJS reactivity
  const tosQuery = useQuery(() => ({
    queryKey: ["termsOfService", version],
    queryFn: async () => {
      const result = await fetchTermsOfService(version)
      if (result instanceof Error) {
        throw result
      }
      return result
    },
    staleTime: 24 * 60 * 60 * 1000, // 24 hours - TOS documents are immutable
    gcTime: 24 * 60 * 60 * 1000, // match staleTime to prevent early GC
  }))

  // Query to check TOS acceptance status
  // Don't destructure - access properties directly to maintain SolidJS reactivity
  const statusQuery = useQuery(() => ({
    queryKey: ["tosStatus", userId],
    queryFn: async () => {
      if (!userId) throw new Error("User ID is required to check status")

      const result = await checkTOSAcceptanceStatus(userId)
      if (result instanceof Error) {
        throw result
      }
      return result
    },
    enabled: !!userId,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  }))

  // Mutation to accept the Terms of Service
  const acceptMutation = useMutation(() => ({
    mutationFn: async ({ uid, tosId }: { uid: string; tosId: number }) => {
      const result = await acceptTermsOfService(uid, tosId)
      if (result instanceof Error) {
        throw result
      }
      return result.success
    },
    onSuccess: (success) => {
      if (!success) return
      // Directly set the TOS status as accepted instead of refetching
      // This avoids race conditions where the refetch returns stale data
      queryClient.setQueryData<TOSAcceptanceStatus>(
        ["tosStatus", userId],
        (oldData) => ({
          has_accepted: true,
          tos_version: tosQuery.data?.version ?? oldData?.tos_version,
          accepted_at: new Date().toISOString(),
        })
      )
    },
  }))

  // Helper function to accept TOS
  const handleAcceptTOS = async (tosId: number): Promise<boolean> => {
    if (!userId) return false

    try {
      return await acceptMutation.mutateAsync({ uid: userId, tosId })
    } catch (error) {
      console.error(`Error accepting TOS: ${error}`)
      return false
    }
  }

  // Return object with getters to maintain SolidJS reactivity
  return {
    get tos() {
      return tosQuery.data || null
    },
    get status() {
      return statusQuery.data || null
    },
    get tosLoading() {
      return tosQuery.isLoading
    },
    get statusLoading() {
      return statusQuery.isLoading
    },
    get error() {
      return tosQuery.error?.message || statusQuery.error?.message || null
    },
    acceptTOS: handleAcceptTOS,
  }
}
