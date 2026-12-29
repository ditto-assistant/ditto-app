import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  type Accessor,
  createEffect,
  createMemo,
  onCleanup,
  snapshot,
} from "solid-js"
import {
  type AgentParticipant,
  AgentParticipantsResponseSchema,
  agentParticipantsUrl,
  AgentSharesResponseSchema,
  agentSharesUrl,
  beginSharedAgentsLoading,
  createAgentShare,
  deleteAgentShare,
  setSharedAgentsRegistry,
  SharedAgentsListResponseSchema,
  type SharedAgentSummary,
  sharedAgentsWithMeUrl,
} from "@/api/agentShares"
import { FLAG_SHARED_AGENTS } from "@/api/features"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { queryData } from "@/lib/queryData"
import { withCachedQueryData } from "@/lib/untrackedQueryData"
import { useDittoQuery } from "@/lib/useDittoQuery"

export const SHARED_AGENTS_QUERY_KEY = "sharedAgentsWithMe"
export const AGENT_SHARES_QUERY_KEY = "agentShares"
export const AGENT_PARTICIPANTS_QUERY_KEY = "agentParticipants"

export function useSharedAgentsWithMe() {
  const { user } = useAuth()
  const sharedFlag = useFeature(FLAG_SHARED_AGENTS)
  const uid = createMemo(() => user()?.uid ?? "")
  const enabled = createMemo(() => !!uid() && sharedFlag())

  const query = useDittoQuery({
    queryKey: () => [SHARED_AGENTS_QUERY_KEY, uid()],
    url: () => sharedAgentsWithMeUrl(),
    schema: SharedAgentsListResponseSchema,
    enabled,
    staleTime: 15_000,
    // An open chat learns of a change its owner makes, such as whose AI
    // account answers. Only while there is something to ask about.
    refetchInterval: (q) => (q.state.data?.agents.length ? 60_000 : false),
    retry: false,
  })

  const agents = createMemo<SharedAgentSummary[]>(() => {
    if (!enabled()) return []
    const data = queryData(query)
    if (!data?.agents?.length) return []
    return snapshot(data.agents) as SharedAgentSummary[]
  })

  let releaseLoading: (() => void) | null = null
  const releasePendingLoad = () => {
    if (!releaseLoading) return
    const release = releaseLoading
    releaseLoading = null
    release()
  }
  onCleanup(releasePendingLoad)

  createEffect(
    () => ({
      active: enabled(),
      pending: query.isPending,
      status: query.status,
      list: agents(),
    }),
    ({ active, pending, status, list }) => {
      if (!active) {
        setSharedAgentsRegistry([])
        releasePendingLoad()
        return
      }
      if (pending) {
        setSharedAgentsRegistry([])
        if (!releaseLoading) {
          releaseLoading = beginSharedAgentsLoading()
        }
        return
      }
      if (status === "error") {
        // A failed refetch keeps the agents already loaded; a first load
        // that fails has none.
        setSharedAgentsRegistry(list)
        releasePendingLoad()
        return
      }
      setSharedAgentsRegistry(list)
      releasePendingLoad()
    }
  )

  return {
    query,
    agents,
    isLoading: () => query.isPending,
  }
}

export function useAgentShares(
  agentId: Accessor<string>,
  enabled?: Accessor<boolean>
) {
  const sharedFlag = useFeature(FLAG_SHARED_AGENTS)
  const queryEnabled = createMemo(() => {
    const id = agentId()
    if (!id || id === "main") return false
    if (!sharedFlag()) return false
    return enabled ? enabled() : true
  })

  return useDittoQuery({
    queryKey: () => [AGENT_SHARES_QUERY_KEY, agentId()],
    url: () => agentSharesUrl(agentId()),
    schema: AgentSharesResponseSchema,
    enabled: queryEnabled,
    staleTime: 15_000,
    retry: false,
  })
}

export function useAgentParticipants(
  agentId: Accessor<string>,
  ownerUid: Accessor<string>,
  enabled?: Accessor<boolean>
) {
  const { user } = useAuth()
  const sharedFlag = useFeature(FLAG_SHARED_AGENTS)
  const queryEnabled = createMemo(() => {
    const id = agentId()
    if (!id || id === "main") return false
    if (!sharedFlag()) return false
    return enabled ? enabled() : true
  })

  const rawQuery = useDittoQuery({
    queryKey: () => [AGENT_PARTICIPANTS_QUERY_KEY, agentId(), ownerUid()],
    url: () => agentParticipantsUrl(agentId(), ownerUid() || undefined),
    schema: AgentParticipantsResponseSchema,
    enabled: queryEnabled,
    staleTime: 30_000,
    retry: false,
  })
  // ChatFeed mounts this above the Settings/chat Switch via useSenderTagResolver
  // and reads participants() inside `<Loading fallback={<ConversationSkeleton />}>`.
  // Serve `.data` synchronously from the QueryClient cache so a window-focus
  // refetch (for example returning from Settings > Apps) never suspends the feed.
  const query = withCachedQueryData(rawQuery, () => [
    AGENT_PARTICIPANTS_QUERY_KEY,
    agentId(),
    ownerUid(),
    user()?.uid,
  ])

  const participants = createMemo<AgentParticipant[]>(() => {
    if (!queryEnabled()) return []
    const data = queryData(query)
    if (!data?.participants?.length) return []
    return snapshot(data.participants) as AgentParticipant[]
  })

  return { query, participants }
}

export function useShareAgentMutation() {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (vars: { agentId: string; target: string }) => {
      return createAgentShare(vars.agentId, vars.target)
    },
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({
        queryKey: [AGENT_SHARES_QUERY_KEY, vars.agentId],
      })
      void queryClient.invalidateQueries({
        queryKey: [AGENT_PARTICIPANTS_QUERY_KEY, vars.agentId],
      })
    },
  }))
}

export function useUnshareAgentMutation() {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (vars: { agentId: string; shareId: string }) => {
      return deleteAgentShare(vars.agentId, vars.shareId)
    },
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({
        queryKey: [AGENT_SHARES_QUERY_KEY, vars.agentId],
      })
      void queryClient.invalidateQueries({
        queryKey: [AGENT_PARTICIPANTS_QUERY_KEY, vars.agentId],
      })
    },
  }))
}
