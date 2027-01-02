import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import { toast } from "@/lib/toast"
import {
  createMCPKey,
  type CreateMCPKeyInput,
  getDeviceCodeContext,
  MCPAPIKeyListResponseSchema,
  revokeMCPKey,
  verifyDeviceCode,
  type VerifyDeviceCodeOptions,
} from "@/api/mcpKeys"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { ChatAppChoicesResponseSchema } from "@/api/mcpChatApps"

export interface RevokeMCPKeyInput {
  id: number
  name?: string
}

export function getMCPKeyDisplayName(name?: string): string {
  return name?.trim() || msg("Unnamed key")
}

export function useMCPKeysList() {
  return useDittoQuery({
    queryKey: "mcpKeys",
    url: "/api/v2/mcp/keys",
    schema: MCPAPIKeyListResponseSchema,
    staleTime: 60 * 1000,
  })
}

/**
 * The signed-in person's chat apps with current bindings, for picking which
 * ones an MCP connection may read (DITTO-2804). An older backend has no such
 * route, which reads as "not enabled".
 */
export function useChatAppChoices(enabled: Accessor<boolean> = () => true) {
  return useDittoQuery({
    queryKey: "mcpChatChoices",
    url: "/api/v2/mcp/chat-connections",
    schema: ChatAppChoicesResponseSchema,
    enabled,
    staleTime: 0,
    retry: false,
    fallback: { enabled: false, connections: [] },
  })
}

export function useCreateMCPKey() {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async (input?: string | CreateMCPKeyInput) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await createMCPKey(input)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to create API key")
      }
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["mcpKeys"] })
    },
    onError: (error: Error) => {
      toast.error(error.message || t(msg("Failed to create API key")))
    },
  }))
}

export function useRevokeMCPKey() {
  const t = useT()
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
      toast.success(
        t(msg("{{name}} revoked"), {
          name: t(getMCPKeyDisplayName(variables.name)),
        })
      )
    },
    onError: (error: Error, variables) => {
      const keyName = t(getMCPKeyDisplayName(variables.name))
      toast.error(
        error.message || t(msg("Failed to revoke {{name}}"), { name: keyName })
      )
    },
  }))
}

export interface VerifyDeviceCodeVars extends VerifyDeviceCodeOptions {
  userCode: string
}

/**
 * Loads what the CLI asked for when it minted a device code (intent, host).
 * Only runs once the user has typed / been handed a complete XXXX-XXXX code.
 */
export function useDeviceCodeContext(userCode: Accessor<string>) {
  const { user } = useAuth()
  return useQuery(() => ({
    queryKey: ["deviceCodeContext", user()?.uid, userCode()],
    enabled: Boolean(user()?.uid) && userCode().length === 9,
    staleTime: 30 * 1000,
    retry: false,
    queryFn: async () => {
      const result = await getDeviceCodeContext(userCode())
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to load device code")
      }
      return result.ok
    },
  }))
}

export function useVerifyDeviceCode() {
  const t = useT()
  return useMutation(() => ({
    mutationFn: async (input: string | VerifyDeviceCodeVars) => {
      const vars: VerifyDeviceCodeVars =
        typeof input === "string" ? { userCode: input } : input
      const result = await verifyDeviceCode(vars.userCode, {
        endpointId: vars.endpointId,
        setDefault: vars.setDefault,
        inboxRecovery: vars.inboxRecovery,
        confirmedIntent: vars.confirmedIntent,
      })
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to verify device code")
      }
      return result.ok
    },
    onError: (error: Error) => {
      toast.error(error.message || t(msg("Failed to verify device code")))
    },
  }))
}
