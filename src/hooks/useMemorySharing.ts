import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import {
  approveMemorySharing,
  createMemorySharing,
  CreateMemorySharingRequest,
  declineMemorySharing,
  MemorySharingListResponseSchema,
  MemorySharingResponse,
  revokeMemorySharing,
  updateMemorySharingScope,
  UpdateMemorySharingScope,
} from "@/api/memorySharing"
import { useAuth } from "@/hooks/useAuth"
import { useDittoQuery } from "@/lib/useDittoQuery"

export function useMemorySharingList() {
  return useDittoQuery({
    queryKey: "memorySharing",
    url: (userId) => `/api/v4/users/${userId}/memory-sharing`,
    schema: MemorySharingListResponseSchema,
    fallback: [] as MemorySharingResponse[],
    staleTime: 60 * 1000,
  })
}

export function useRequestMemoryShare() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async (request: CreateMemorySharingRequest) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await createMemorySharing(user()!.uid, request)
      if (result.err || !result.ok) {
        throw new Error(
          result.err?.message ?? "Failed to request memory sharing"
        )
      }
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["memorySharing"] })
      toast.success("Memory sharing request sent")
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to request memory sharing")
    },
  }))
}

export function useApproveMemoryShare() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async (id: string) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await approveMemorySharing(user()!.uid, id)
      if (result.err || !result.ok) {
        throw new Error(
          result.err?.message ?? "Failed to approve memory sharing"
        )
      }
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["memorySharing"] })
      toast.success("Memory sharing approved")
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to approve memory sharing")
    },
  }))
}

export function useDeclineMemoryShare() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async (id: string) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await declineMemorySharing(user()!.uid, id)
      if (result.err || !result.ok) {
        throw new Error(
          result.err?.message ?? "Failed to decline memory sharing"
        )
      }
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["memorySharing"] })
      toast.success("Memory sharing declined")
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to decline memory sharing")
    },
  }))
}

export function useRevokeMemoryShare() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async (id: string) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await revokeMemorySharing(user()!.uid, id)
      if (result.err || !result.ok) {
        throw new Error(
          result.err?.message ?? "Failed to revoke memory sharing"
        )
      }
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["memorySharing"] })
      toast.success("Memory sharing revoked")
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to revoke memory sharing")
    },
  }))
}

export function useUpdateMemoryShareScope() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async ({
      id,
      request,
    }: {
      id: string
      request: UpdateMemorySharingScope
    }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await updateMemorySharingScope(user()!.uid, id, request)
      if (result.err || !result.ok) {
        throw new Error(
          result.err?.message ?? "Failed to update memory sharing scope"
        )
      }
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["memorySharing"] })
      toast.success("Memory sharing scope updated")
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to update memory sharing scope")
    },
  }))
}
