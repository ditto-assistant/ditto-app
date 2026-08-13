import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { Accessor } from "solid-js"
import { toast } from "sonner-solid"
import {
  AgentAccount,
  AgentAccountListResponseSchema,
  AgentThreadsResponseSchema,
  claimAgentAccount,
  pauseAgentAccount,
  resumeAgentAccount,
  revokeAgentAccount,
  setAgentThreads,
  updateAgentAccount,
  UpdateAgentInput,
} from "@/api/agentAccounts"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { Result } from "@/types/common"

const AGENTS_QUERY_KEY = "agentAccounts"

export function getAgentDisplayName(
  agent: Pick<AgentAccount, "agentCaller" | "agentUserID">
): string {
  return agent.agentCaller?.trim() || agent.agentUserID || "Agent"
}

export function useClaimAgentAccount() {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async (claimToken: string) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await claimAgentAccount(claimToken)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to claim agent account")
      }
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [AGENTS_QUERY_KEY] })
      toast.success(t(msg("Agent account claimed")))
      // The claimed agent surfaces as an external session thread.
      queryClient.invalidateQueries({ queryKey: ["sessions"] })
    },
    onError: (error: Error) => {
      toast.error(error.message || t(msg("Failed to claim agent account")))
    },
  }))
}

export function useAgentAccountsList() {
  return useDittoQuery({
    queryKey: AGENTS_QUERY_KEY,
    url: "/api/v5/agents",
    schema: AgentAccountListResponseSchema,
    staleTime: 60 * 1000,
  })
}

function useAgentLifecycleMutation(
  action: (agentId: string) => Promise<Result<AgentAccount>>,
  options: { successMessage: string; failureMessage: string }
) {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async (agentId: string) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await action(agentId)
      if (result.err || !result.ok) {
        throw result.err ?? new Error(options.failureMessage)
      }
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [AGENTS_QUERY_KEY] })
      toast.success(t(options.successMessage))
    },
    onError: (error: Error) => {
      toast.error(error.message || t(options.failureMessage))
    },
  }))
}

export function usePauseAgentAccount() {
  return useAgentLifecycleMutation(pauseAgentAccount, {
    successMessage: msg("Agent paused"),
    failureMessage: msg("Failed to pause agent"),
  })
}

export function useResumeAgentAccount() {
  return useAgentLifecycleMutation(resumeAgentAccount, {
    successMessage: msg("Agent resumed"),
    failureMessage: msg("Failed to resume agent"),
  })
}

export function useRevokeAgentAccount() {
  return useAgentLifecycleMutation(revokeAgentAccount, {
    successMessage: msg("Agent revoked"),
    failureMessage: msg("Failed to revoke agent"),
  })
}

export interface UpdateAgentVariables {
  id: string
  input: UpdateAgentInput
}

export function useUpdateAgentAccount() {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async ({ id, input }: UpdateAgentVariables) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await updateAgentAccount(id, input)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to update agent")
      }
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [AGENTS_QUERY_KEY] })
    },
    onError: (error: Error) => {
      toast.error(error.message || t(msg("Failed to update agent")))
    },
  }))
}

const AGENT_THREADS_QUERY_KEY = "agentThreads"

export function useAgentThreads(agentId: Accessor<string | null | undefined>) {
  return useDittoQuery({
    queryKey: () => ["agentThreads", agentId()],
    url: () => `/api/v5/agents/${agentId()}/threads`,
    schema: AgentThreadsResponseSchema,
    enabled: () => !!agentId(),
  })
}

export interface SetAgentThreadsVariables {
  id: string
  threadIds: string[]
}

export function useSetAgentThreads() {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async ({ id, threadIds }: SetAgentThreadsVariables) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await setAgentThreads(id, threadIds)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to update readable threads")
      }
      return result.ok
    },
    onSuccess: (_data, variables) => {
      // Only invalidate the per-agent threads query — NOT the agents list.
      // Invalidating AGENTS_QUERY_KEY refetches the list, which hands <For> fresh
      // AgentAccount objects; since <For> keys by reference, every row (incl. the
      // open ReadableThreadsPicker) is disposed and recreated, collapsing the
      // popover mid-selection. The picker's label is driven by this threads query,
      // so the list doesn't need to refetch here. (Backend couples read_scope to
      // the allow-list; the list's readScope field refreshes on its next load.)
      queryClient.invalidateQueries({
        queryKey: [AGENT_THREADS_QUERY_KEY, variables.id],
      })
      toast.success(t(msg("Readable threads updated")))
    },
    onError: (error: Error) => {
      toast.error(error.message || t(msg("Failed to update readable threads")))
    },
  }))
}
