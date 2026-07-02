import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { Accessor } from "solid-js"
import { toast } from "sonner-solid"
import {
  AgentAccount,
  AgentAccountListResponseSchema,
  AgentThreadsResponseSchema,
  claimAgentAccount,
  moveThread,
  pauseAgentAccount,
  resumeAgentAccount,
  revokeAgentAccount,
  setAgentThreads,
  updateAgentAccount,
  UpdateAgentInput,
} from "@/api/agentAccounts"
import { useAuth } from "@/hooks/useAuth"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { Result } from "@/types/common"

const AGENTS_QUERY_KEY = "agentAccounts"

export function getAgentDisplayName(
  agent: Pick<AgentAccount, "agentCaller" | "agentUserID">
): string {
  return agent.agentCaller?.trim() || agent.agentUserID || "Agent"
}

export function useClaimAgentAccount() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async (
      input: string | { claimToken: string; graph?: string }
    ) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const { claimToken, graph } =
        typeof input === "string"
          ? { claimToken: input, graph: undefined }
          : input
      const result = await claimAgentAccount(claimToken, graph)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to claim agent account")
      }
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [AGENTS_QUERY_KEY] })
      toast.success("Agent account claimed")
      // The claimed agent surfaces as an external session thread.
      queryClient.invalidateQueries({ queryKey: ["sessions"] })
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to claim agent account")
    },
  }))
}

// useMoveThread moves a conversation thread's memories into a dedicated graph the
// caller owns, re-routing its agent to write there. Invalidates sessions + the
// Memories surfaces so the moved thread shows under the destination graph.
export function useMoveThread() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return useMutation(() => ({
    mutationFn: async (input: { sessionId: string; targetAppID: string }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await moveThread(input.sessionId, input.targetAppID)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to move thread")
      }
      return result.ok
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["sessions"] })
      queryClient.invalidateQueries({ queryKey: ["top-subjects"] })
      queryClient.invalidateQueries({ queryKey: ["atlas-status"] })
      toast.success(`Moved ${res.movingPairs} memories into the graph`)
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to move thread")
    },
  }))
}

export function useAgentAccountsList() {
  return useDittoQuery({
    queryKey: AGENTS_QUERY_KEY,
    url: "/api/v5/agents",
    schema: AgentAccountListResponseSchema,
    staleTime: 60 * 1000,
    fallback: { agents: [] },
  })
}

function useAgentLifecycleMutation(
  action: (agentId: string) => Promise<Result<AgentAccount>>,
  options: { successMessage: string; failureMessage: string }
) {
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
      toast.success(options.successMessage)
    },
    onError: (error: Error) => {
      toast.error(error.message || options.failureMessage)
    },
  }))
}

export function usePauseAgentAccount() {
  return useAgentLifecycleMutation(pauseAgentAccount, {
    successMessage: "Agent paused",
    failureMessage: "Failed to pause agent",
  })
}

export function useResumeAgentAccount() {
  return useAgentLifecycleMutation(resumeAgentAccount, {
    successMessage: "Agent resumed",
    failureMessage: "Failed to resume agent",
  })
}

export function useRevokeAgentAccount() {
  return useAgentLifecycleMutation(revokeAgentAccount, {
    successMessage: "Agent revoked",
    failureMessage: "Failed to revoke agent",
  })
}

export interface UpdateAgentVariables {
  id: string
  input: UpdateAgentInput
}

export function useUpdateAgentAccount() {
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
      toast.error(error.message || "Failed to update agent")
    },
  }))
}

const AGENT_THREADS_QUERY_KEY = "agentThreads"

export function useAgentThreads(agentId: Accessor<string | null | undefined>) {
  return useDittoQuery({
    queryKey: ["agentThreads", agentId()],
    url: `/api/v5/agents/${agentId()}/threads`,
    schema: AgentThreadsResponseSchema,
    enabled: () => !!agentId(),
    fallback: { threadIds: [] },
  })
}

export interface SetAgentThreadsVariables {
  id: string
  threadIds: string[]
}

export function useSetAgentThreads() {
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
      toast.success("Readable threads updated")
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to update readable threads")
    },
  }))
}
