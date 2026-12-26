import { useMutation, useQueryClient } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import { toast } from "@/lib/toast"
import { notifyError } from "@/lib/errors"
import {
  createMCPServer,
  CreateMCPServerRequest,
  deleteMCPServer,
  disconnectMCPServerOAuth,
  type MCPServer,
  MCPServerListResponseSchema,
  MCPServerToolsResponseSchema,
  refreshMCPServerTools,
  type RefreshMCPServerToolsResponse,
  updateMCPServer,
  UpdateMCPServerRequest,
} from "@/api/mcpServers"
import { useAuth } from "@/hooks/useAuth"
import { startMCPServerOAuthWithRelay } from "@/lib/mcpOAuthLoopback"
import { msg, useT } from "@/i18n"
import { withCachedQueryData } from "@/lib/untrackedQueryData"
import { useDittoQuery } from "@/lib/useDittoQuery"

const EMPTY_MCP_SERVERS = { servers: [] as MCPServer[] }

export interface UseMCPServersListOptions {
  refetchOnMount?: boolean | "always"
  refetchOnWindowFocus?: boolean | "always"
}

export function useMCPServersList(
  enabled: boolean | Accessor<boolean> = true,
  options: UseMCPServersListOptions = {}
) {
  const { user } = useAuth()
  const query = useDittoQuery({
    queryKey: "mcpServers",
    url: "/api/v2/mcp/servers",
    schema: MCPServerListResponseSchema,
    // Keep lazy mention discovery from suspending the app-wide boundary while
    // the query transitions from disabled to fetching.
    placeholderData: EMPTY_MCP_SERVERS,
    staleTime: 60 * 1000,
    refetchOnMount: options.refetchOnMount,
    refetchOnWindowFocus: options.refetchOnWindowFocus,
    enabled,
  })
  return withCachedQueryData(query, () => ["mcpServers", user()?.uid], {
    placeholderData: () => EMPTY_MCP_SERVERS,
  })
}

export function useMCPServerTools(
  id: string,
  enabled: boolean | Accessor<boolean> = true
) {
  return useDittoQuery({
    queryKey: ["mcpServerTools", id],
    url: `/api/v2/mcp/servers/${id}/tools`,
    schema: MCPServerToolsResponseSchema,
    staleTime: 5 * 60 * 1000,
    enabled,
  })
}

/**
 * `silent` leaves the success copy to the caller: a branded connector says
 * "Leadpoet connected", never "MCP server created".
 */
type MutationCopy = { silent?: boolean }

export function useCreateMCPServer(copy: MutationCopy = {}) {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async (request: CreateMCPServerRequest) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await createMCPServer(request)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to create MCP server")
      }
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["mcpServers"] })
      queryClient.invalidateQueries({ queryKey: ["agent-tools"] })
      if (!copy.silent) toast.success(t(msg("MCP server created")))
    },
    onError: (error: Error) => {
      notifyError(error, t, {
        operation: t(msg("Failed to create MCP server")),
      })
    },
  }))
}

export function useUpdateMCPServer(copy: MutationCopy = {}) {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async ({
      id,
      request,
    }: {
      id: string
      request: UpdateMCPServerRequest
    }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await updateMCPServer(id, request)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to update MCP server")
      }
      return result.ok
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ["mcpServers"] })
      queryClient.invalidateQueries({ queryKey: ["mcpServer", variables.id] })
      queryClient.invalidateQueries({ queryKey: ["agent-tools"] })
      if (!copy.silent) toast.success(t(msg("MCP server updated")))
    },
    onError: (error: Error) => {
      notifyError(error, t, {
        operation: t(msg("Failed to update MCP server")),
      })
    },
  }))
}

export function useStartMCPServerOAuth() {
  const t = useT()
  const { user } = useAuth()

  return useMutation(() => ({
    mutationFn: async (id: string) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await startMCPServerOAuthWithRelay(id)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to start OAuth flow")
      }
      return result.ok
    },
    onError: (error: Error) => {
      notifyError(error, t, {
        operation: t(msg("Couldn't start the {{name}} connection."), {
          name: t(msg("MCP server")),
        }),
      })
    },
  }))
}

export function useDisconnectMCPServerOAuth() {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async (id: string) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await disconnectMCPServerOAuth(id)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to disconnect OAuth")
      }
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["mcpServers"] })
      queryClient.invalidateQueries({ queryKey: ["agent-tools"] })
      toast.success("MCP server disconnected")
    },
    // The copy comes from the error's code and carries its reference; the
    // raw "HTTP 500: ..." text never reaches the person (DITTO-2816).
    onError: (error: Error, id: string) => {
      notifyError(error, t, {
        operation: t(msg("Couldn't disconnect {{name}}"), {
          name: t(msg("MCP server")),
        }),
        where: "Settings › Custom tools (MCP)",
        id: `mcp-oauth-disconnect:${id}`,
      })
    },
  }))
}

export function useDeleteMCPServer(copy: MutationCopy = {}) {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async (id: string) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await deleteMCPServer(id)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to delete MCP server")
      }
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["mcpServers"] })
      queryClient.invalidateQueries({ queryKey: ["agent-tools"] })
      if (!copy.silent) toast.success(t(msg("MCP server deleted")))
    },
    onError: (error: Error) => {
      notifyError(error, t, {
        operation: t(msg("Failed to delete MCP server")),
      })
    },
  }))
}

export function formatMCPToolsRefreshSummary(
  data: Pick<
    RefreshMCPServerToolsResponse,
    "added" | "updated" | "removed" | "total"
  >,
  t: ReturnType<typeof useT>
): string {
  const parts: string[] = []
  if (data.added.length > 0) {
    parts.push(t(msg("+{{count}} added"), { count: data.added.length }))
  }
  if (data.updated.length > 0) {
    parts.push(t(msg("{{count}} updated"), { count: data.updated.length }))
  }
  if (data.removed.length > 0) {
    parts.push(t(msg("-{{count}} removed"), { count: data.removed.length }))
  }
  if (parts.length === 0) {
    return t(msg("Tools up to date ({{count}} total)"), {
      count: data.total,
    })
  }
  return t(msg("Tools refreshed: {{changes}} ({{count}} total)"), {
    changes: parts.join(", "),
    count: data.total,
  })
}

export function useRefreshMCPServerTools() {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async ({
      id,
    }: {
      id: string
      name?: string
    }): Promise<RefreshMCPServerToolsResponse> => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await refreshMCPServerTools(id)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to refresh MCP server tools")
      }
      return result.ok
    },
    onSuccess: (data, variables) => {
      const uid = user()?.uid
      if (uid) {
        queryClient.setQueryData(["mcpServerTools", variables.id, uid], {
          tools: data.tools,
        })
      }
      const invalidation = queryClient.invalidateQueries({
        queryKey: ["mcpServers"],
      })
      void queryClient.invalidateQueries({ queryKey: ["agent-tools"] })
      toast.success(formatMCPToolsRefreshSummary(data, t))
      return invalidation
    },
    onError: (error: Error, variables) => {
      queryClient.invalidateQueries({ queryKey: ["mcpServers"] })
      notifyError(error, t, {
        operation: t(msg("Couldn't refresh tools for {{name}}"), {
          name: variables.name || t(msg("MCP server")),
        }),
        where: "Settings › Custom tools (MCP)",
        id: `mcp-tools-refresh:${variables.id}`,
      })
    },
  }))
}
