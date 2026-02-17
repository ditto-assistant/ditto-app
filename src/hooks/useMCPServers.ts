import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import {
  CreateMCPServerRequest,
  createMCPServer,
  deleteMCPServer,
  getMCPServer,
  listMCPServers,
  listMCPServerTools,
  MCPServerListResponseSchema,
  MCPServerSchema,
  MCPServerToolsResponseSchema,
  UpdateMCPServerRequest,
  updateMCPServer,
} from "@/api/mcpServers"
import { useAuth } from "@/hooks/useAuth"
import { useDittoQuery } from "@/lib/useDittoQuery"

export function useMCPServersList() {
  return useDittoQuery({
    queryKey: "mcpServers",
    url: "/api/v2/mcp/servers",
    schema: MCPServerListResponseSchema,
    staleTime: 60 * 1000,
  })
}

export function useMCPServer(id: string) {
  return useDittoQuery({
    queryKey: ["mcpServer", id],
    url: `/api/v2/mcp/servers/${id}`,
    schema: MCPServerSchema,
    staleTime: 60 * 1000,
  })
}

export function useMCPServerTools(id: string) {
  return useDittoQuery({
    queryKey: ["mcpServerTools", id],
    url: `/api/v2/mcp/servers/${id}/tools`,
    schema: MCPServerToolsResponseSchema,
    staleTime: 5 * 60 * 1000,
  })
}

export function useCreateMCPServer() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async (request: CreateMCPServerRequest) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await createMCPServer(request)
      if (result.err || !result.ok) {
        throw new Error(result.err ?? "Failed to create MCP server")
      }
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["mcpServers"] })
      toast.success("MCP server created")
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to create MCP server")
    },
  }))
}

export function useUpdateMCPServer() {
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
        throw new Error(result.err ?? "Failed to update MCP server")
      }
      return result.ok
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ["mcpServers"] })
      queryClient.invalidateQueries({ queryKey: ["mcpServer", variables.id] })
      toast.success("MCP server updated")
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to update MCP server")
    },
  }))
}

export function useDeleteMCPServer() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async (id: string) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await deleteMCPServer(id)
      if (result.err || !result.ok) {
        throw new Error(result.err ?? "Failed to delete MCP server")
      }
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["mcpServers"] })
      toast.success("MCP server deleted")
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to delete MCP server")
    },
  }))
}
