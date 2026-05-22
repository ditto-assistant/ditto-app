import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import {
  createMCPKey,
  MCPAPIKeyListResponseSchema,
  revokeMCPKey,
  verifyDeviceCode,
} from "@/api/mcpKeys"
import { useAuth } from "@/hooks/useAuth"
import { useDittoQuery } from "@/lib/useDittoQuery"

export interface RevokeMCPKeyInput {
  id: number
  name?: string
}

export function getMCPKeyDisplayName(name?: string): string {
  return name?.trim() || "Unnamed key"
}

export function useMCPKeysList() {
  return useDittoQuery({
    queryKey: "mcpKeys",
    url: "/api/v2/mcp/keys",
    schema: MCPAPIKeyListResponseSchema,
    staleTime: 60 * 1000,
  })
}

export function useCreateMCPKey() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async (name?: string) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await createMCPKey(name)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to create API key")
      }
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["mcpKeys"] })
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to create API key")
    },
  }))
}

export function useRevokeMCPKey() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async ({ id }: RevokeMCPKeyInput) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await revokeMCPKey(id)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to revoke API key")
      }
      return result.ok
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ["mcpKeys"] })
      toast.success(`${getMCPKeyDisplayName(variables.name)} revoked`)
    },
    onError: (error: Error, variables) => {
      const keyName = getMCPKeyDisplayName(variables.name)
      toast.error(error.message || `Failed to revoke ${keyName}`)
    },
  }))
}

export function useVerifyDeviceCode() {
  return useMutation(() => ({
    mutationFn: async (userCode: string) => {
      const result = await verifyDeviceCode(userCode)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to verify device code")
      }
      return result.ok
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to verify device code")
    },
  }))
}
