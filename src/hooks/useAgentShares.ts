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
  setSharedAgentsSettling,
  SharedAgentsListResponseSchema,
  type SharedAgentSummary,
  sharedAgentsWithMeUrl,
} from "@/api/agentShares"
import { FLAG_SHARED_AGENTS } from "@/api/features"
import { useAuth } from "@/hooks/useAuth"
import { useFeature, useFeatures } from "@/hooks/useFeatures"
import { deepData, latestQueryData, queryData } from "@/lib/queryData"
import { withCachedQueryData } from "@/lib/untrackedQueryData"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { hasErrorStatus } from "@/types/errors"

export const SHARED_AGENTS_QUERY_KEY = "sharedAgentsWithMe"
export const AGENT_SHARES_QUERY_KEY = "agentShares"
export const AGENT_PARTICIPANTS_QUERY_KEY = "agentParticipants"

/** How long other chats wait for a slow list before they load without it. */
export const SHARED_AGENTS_WAIT_MS = 3_000
const SHARED_AGENTS_POLL_MS = 60_000
const SHARED_AGENTS_RETRY_MS = 15_000

const accessRefused = (error: unknown): boolean =>
  hasErrorStatus(error, 401) || hasErrorStatus(error, 403)

/** The agents shared with this account. `SharedAgentsSync` keeps them fresh. */
export function useSharedAgentsWithMe(options: { poll?: boolean } = {}) {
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
    // An open chat learns of a change its owner makes, such as an AI account
    // added later. Only while there is something to ask about.
    refetchInterval: options.poll
      ? (q) => {
          if (q.state.status === "error")
            return accessRefused(q.state.error) ? false : SHARED_AGENTS_RETRY_MS
          return q.state.data?.agents.length ? SHARED_AGENTS_POLL_MS : false
        }
      : false,
    retry: false,
  })

  const agents = createMemo<SharedAgentSummary[]>(() => {
    if (!enabled()) return []
    // A failed refetch keeps the agents already loaded; a refused one doesn't.
    if (query.isError && accessRefused(query.error)) return []
    // Deep: a refetch can change one field of an agent and keep the rest. The
    // last answer stands while it runs, so a poll holds nothing else.
    const list = deepData(latestQueryData(query)?.agents)
    if (!list?.length) return []
    return snapshot(list) as SharedAgentSummary[]
  })

  return {
    query,
    agents,
    enabled,
    isLoading: () => query.isPending,
  }
}

/**
 * Loads the shared agents into the registry chats read. Mounted once, above the
 * thread provider: a phone has no sidebar while its drawer is closed, and a
 * reloaded chat needs the answer before its thread is looked up.
 */
export function SharedAgentsSync(): null {
  const { user } = useAuth()
  const features = useFeatures()
  const shared = useSharedAgentsWithMe({ poll: true })

  let releaseLoading: (() => void) | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let waited = false
  const release = () => {
    clearTimeout(timer)
    timer = undefined
    const held = releaseLoading
    releaseLoading = null
    held?.()
    setSharedAgentsSettling(false)
  }
  const wait = () => {
    if (waited || timer !== undefined) return
    setSharedAgentsSettling(true)
    timer = setTimeout(() => {
      waited = true
      release()
    }, SHARED_AGENTS_WAIT_MS)
  }
  wait()
  onCleanup(release)

  createEffect(
    () => ({
      uid: user()?.uid,
      active: shared.enabled(),
      flagsPending: features.isPending,
      pending: shared.query.isPending,
      list: shared.agents(),
    }),
    ({ uid, active, flagsPending, pending, list }, previous) => {
      if (previous && previous.uid !== uid) waited = false
      if (!uid) {
        setSharedAgentsRegistry([])
        return
      }
      if (!active) {
        setSharedAgentsRegistry([])
        if (flagsPending) wait()
        else release()
        return
      }
      if (pending) {
        setSharedAgentsRegistry([])
        wait()
        if (!waited && !releaseLoading)
          releaseLoading = beginSharedAgentsLoading()
        return
      }
      setSharedAgentsRegistry(list)
      release()
    }
  )
  return null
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
