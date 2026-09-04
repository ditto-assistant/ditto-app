import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { type Accessor } from "solid-js"
import { toast } from "sonner-solid"
import {
  type AgentConnection,
  AgentConnectionsResponseSchema,
  AgentSessionsResponseSchema,
  type ChatAgent,
  ChatAgentsResponseSchema,
  ChatAgentThreadsResponseSchema,
  createAgentConnection,
  type CreateAgentConnectionInput,
  type CreateAgentThreadInput,
  createChatAgent,
  type CreateChatAgentInput,
  createChatAgentThread,
  revokeAgentConnection,
  updateAgentConnection,
  type UpdateAgentConnectionInput,
  updateChatAgent,
  type UpdateChatAgentInput,
} from "@/api/chatAgents"
import {
  type OAuthGrant,
  OAuthGrantsResponseSchema,
  revokeOAuthGrant,
  updateOAuthGrant,
  type UpdateOAuthGrantInput,
} from "@/api/oauth"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { msg, useT } from "@/i18n"
import { useDittoQuery } from "@/lib/useDittoQuery"

export const CHAT_AGENTS_QUERY_KEY = "chatAgents"
export const CHAT_AGENT_THREADS_QUERY_KEY = "chatAgentThreads"
export const CHAT_AGENT_SESSIONS_QUERY_KEY = "chatAgentSessions"
export const AGENT_CONNECTIONS_QUERY_KEY = "agentConnections"
export const OAUTH_GRANTS_QUERY_KEY = "oauthGrants"

function agentsUrl(kgID: string | undefined): string {
  const params = new URLSearchParams()
  if (kgID) params.set("kg", kgID)
  const qs = params.toString()
  return `/api/v5/chat-agents${qs ? `?${qs}` : ""}`
}

/**
 * The active graph's agents. Disabled until the graph scope resolves, so a
 * cold read never suspends the sidebar (guard `.data` behind isPending).
 */
export function useChatAgents(options: { enabled?: Accessor<boolean> } = {}) {
  const activeKgID = useActiveGraphKgID()
  return useDittoQuery({
    queryKey: () => [CHAT_AGENTS_QUERY_KEY, activeKgID() ?? ""],
    url: () => agentsUrl(activeKgID()),
    schema: ChatAgentsResponseSchema,
    enabled: () =>
      activeKgID() !== undefined &&
      (options.enabled ? options.enabled() : true),
    staleTime: 60 * 1000,
    retry: false,
  })
}

export function useChatAgentThreads(agentId: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => [CHAT_AGENT_THREADS_QUERY_KEY, agentId()],
    url: () =>
      `/api/v5/chat-agents/${encodeURIComponent(agentId())}/threads?status=active`,
    schema: ChatAgentThreadsResponseSchema,
    enabled: () => agentId().length > 0,
    staleTime: 30 * 1000,
  })
}

export function useChatAgentSessions(agentId: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => [CHAT_AGENT_SESSIONS_QUERY_KEY, agentId()],
    url: () => `/api/v5/chat-agents/${encodeURIComponent(agentId())}/sessions`,
    schema: AgentSessionsResponseSchema,
    enabled: () => agentId().length > 0,
    staleTime: 15 * 1000,
  })
}

export function useAgentConnections(agentId: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => [AGENT_CONNECTIONS_QUERY_KEY, agentId()],
    url: () =>
      `/api/v5/chat-agents/${encodeURIComponent(agentId())}/connections`,
    schema: AgentConnectionsResponseSchema,
    enabled: () => agentId().length > 0,
    staleTime: 30 * 1000,
  })
}

export function useOAuthGrants() {
  return useDittoQuery({
    queryKey: OAUTH_GRANTS_QUERY_KEY,
    url: "/api/v2/oauth/grants",
    schema: OAuthGrantsResponseSchema,
    staleTime: 60 * 1000,
    retry: false,
  })
}

function unwrap<T>(
  result: { ok?: T; err?: Error | null },
  fallback: string
): T {
  if (result.err || result.ok === undefined) {
    throw result.err ?? new Error(fallback)
  }
  return result.ok
}

export function useCreateChatAgent() {
  const t = useT()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: CreateChatAgentInput): Promise<ChatAgent> =>
      unwrap(await createChatAgent(input), "Failed to create agent"),
    onSuccess: (agent) => {
      queryClient.invalidateQueries({ queryKey: [CHAT_AGENTS_QUERY_KEY] })
      queryClient.invalidateQueries({ queryKey: ["sessions"] })
      toast.success(t(msg("Agent {{name}} created"), { name: agent.name }))
    },
    onError: (error: Error) => {
      toast.error(error.message || t(msg("Failed to create agent")))
    },
  }))
}

export function useUpdateChatAgent() {
  const t = useT()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (vars: {
      agentId: string
      input: UpdateChatAgentInput
    }) =>
      unwrap(
        await updateChatAgent(vars.agentId, vars.input),
        "Failed to update agent"
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [CHAT_AGENTS_QUERY_KEY] })
      queryClient.invalidateQueries({ queryKey: ["sessions"] })
    },
    onError: (error: Error) => {
      toast.error(error.message || t(msg("Failed to update agent")))
    },
  }))
}

/** Creates a normal thread under an agent; used lazily on first message send. */
export function useCreateChatAgentThread() {
  const t = useT()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (vars: {
      agentId: string
      input?: CreateAgentThreadInput
    }) =>
      unwrap(
        await createChatAgentThread(vars.agentId, vars.input),
        "Failed to create thread"
      ),
    onSuccess: (_thread, vars) => {
      queryClient.invalidateQueries({
        queryKey: [CHAT_AGENT_THREADS_QUERY_KEY, vars.agentId],
      })
      queryClient.invalidateQueries({ queryKey: [CHAT_AGENTS_QUERY_KEY] })
      queryClient.invalidateQueries({ queryKey: ["sessions"] })
    },
    onError: (error: Error) => {
      toast.error(error.message || t(msg("Failed to create thread")))
    },
  }))
}

export function useCreateAgentConnection() {
  const t = useT()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (vars: {
      agentId: string
      input: CreateAgentConnectionInput
    }): Promise<AgentConnection> =>
      unwrap(
        await createAgentConnection(vars.agentId, vars.input),
        "Failed to create connection"
      ),
    onSuccess: (_conn, vars) => {
      queryClient.invalidateQueries({
        queryKey: [AGENT_CONNECTIONS_QUERY_KEY, vars.agentId],
      })
      queryClient.invalidateQueries({ queryKey: [CHAT_AGENTS_QUERY_KEY] })
      queryClient.invalidateQueries({ queryKey: ["mcpKeys"] })
      toast.success(t(msg("Connection added")))
    },
    onError: (error: Error) => {
      toast.error(error.message || t(msg("Failed to create connection")))
    },
  }))
}

export function useUpdateAgentConnection() {
  const t = useT()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (vars: {
      agentId: string
      connectionId: string
      input: UpdateAgentConnectionInput
    }) =>
      unwrap(
        await updateAgentConnection(
          vars.agentId,
          vars.connectionId,
          vars.input
        ),
        "Failed to update connection"
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [AGENT_CONNECTIONS_QUERY_KEY] })
      queryClient.invalidateQueries({ queryKey: [CHAT_AGENTS_QUERY_KEY] })
      toast.success(t(msg("Connection updated")))
    },
    onError: (error: Error) => {
      toast.error(error.message || t(msg("Failed to update connection")))
    },
  }))
}

export function useRevokeAgentConnection() {
  const t = useT()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (vars: { agentId: string; connectionId: string }) =>
      unwrap(
        await revokeAgentConnection(vars.agentId, vars.connectionId),
        "Failed to revoke connection"
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [AGENT_CONNECTIONS_QUERY_KEY] })
      queryClient.invalidateQueries({ queryKey: [CHAT_AGENTS_QUERY_KEY] })
      queryClient.invalidateQueries({ queryKey: ["mcpKeys"] })
      queryClient.invalidateQueries({ queryKey: [OAUTH_GRANTS_QUERY_KEY] })
      toast.success(t(msg("Connection revoked")))
    },
    onError: (error: Error) => {
      toast.error(error.message || t(msg("Failed to revoke connection")))
    },
  }))
}

export function useUpdateOAuthGrant() {
  const t = useT()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (vars: {
      grantId: string
      input: UpdateOAuthGrantInput
    }): Promise<OAuthGrant> =>
      unwrap(
        await updateOAuthGrant(vars.grantId, vars.input),
        "Failed to update connection"
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [OAUTH_GRANTS_QUERY_KEY] })
      queryClient.invalidateQueries({ queryKey: [CHAT_AGENTS_QUERY_KEY] })
      toast.success(t(msg("Connection updated")))
    },
    onError: (error: Error) => {
      toast.error(error.message || t(msg("Failed to update connection")))
    },
  }))
}

export function useRevokeOAuthGrant() {
  const t = useT()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (grantId: string) =>
      unwrap(await revokeOAuthGrant(grantId), "Failed to revoke connection"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [OAUTH_GRANTS_QUERY_KEY] })
      queryClient.invalidateQueries({ queryKey: [CHAT_AGENTS_QUERY_KEY] })
      toast.success(t(msg("Connection revoked")))
    },
    onError: (error: Error) => {
      toast.error(error.message || t(msg("Failed to revoke connection")))
    },
  }))
}
