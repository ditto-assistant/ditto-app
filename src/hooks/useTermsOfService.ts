import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  acceptTermsOfService,
  TermsOfService,
  TermsOfServiceSchema,
  TOSAcceptanceStatus,
  TOSAcceptanceStatusSchema,
} from "@/api/tos"
import { useAuth } from "@/hooks/useAuth"
import { useDittoQuery } from "@/lib/useDittoQuery"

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
    staleTime: 24 * 60 * 60 * 1000, // 24 hours - TOS documents are immutable
    gcTime: 24 * 60 * 60 * 1000,
  })

  const statusQuery = useDittoQuery({
    queryKey: ["tosStatus"],
    url: (userId) => `/api/v2/users/${userId}/tos-status`,
    schema: TOSAcceptanceStatusSchema,
    refetchOnWindowFocus: false,
    staleTime: 5 * 60 * 1000, // 5 minutes
  })

  // Mutation to accept the Terms of Service
  const acceptMutation = useMutation(() => ({
    mutationFn: async ({ uid, tosId }: { uid: string; tosId: number }) => {
      const result = await acceptTermsOfService(uid, tosId)
      if (result.err || !result.ok) {
        throw new Error(result.err ?? "Failed to accept Terms of Service")
      }
      return result.ok.success
    },
    onSuccess: (success) => {
      if (!success) return
      const userId = user()?.uid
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
    const userId = user()?.uid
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
