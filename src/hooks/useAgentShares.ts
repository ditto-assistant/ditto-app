import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  type Accessor,
  createEffect,
  createMemo,
  onCleanup,
  snapshot,
  untrack,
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
  forgetOwnThreads,
  ownThreadConfirmations,
  setSharedAgentsRegistry,
  SHARED_AGENTS_WAIT_MS,
  SharedAgentsListResponseSchema,
  type SharedAgentSummary,
  sharedAgentsWithMeUrl,
} from "@/api/agentShares"
import { FLAG_SHARED_AGENTS } from "@/api/features"
import { useAuth } from "@/hooks/useAuth"
import { useFeature, useFeatures, useFeaturesAnswer } from "@/hooks/useFeatures"
import { deepData, latestQueryData, queryData } from "@/lib/queryData"
import { withCachedQueryData } from "@/lib/untrackedQueryData"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { hasErrorStatus } from "@/types/errors"

export const SHARED_AGENTS_QUERY_KEY = "sharedAgentsWithMe"
export const AGENT_SHARES_QUERY_KEY = "agentShares"
export const AGENT_PARTICIPANTS_QUERY_KEY = "agentParticipants"

const SHARED_AGENTS_POLL_MS = 60_000
const SHARED_AGENTS_RETRY_MS = 15_000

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
    // added later. Only while there is something to ask about. After an error
    // that can pass, a 401 included, it asks again sooner (useDittoQuery stops
    // at a permanent one).
    refetchInterval: options.poll
      ? (q) => {
          if (q.state.status === "error") return SHARED_AGENTS_RETRY_MS
          return q.state.data?.agents.length ? SHARED_AGENTS_POLL_MS : false
        }
      : false,
    retry: false,
  })

  const agents = createMemo<SharedAgentSummary[]>(() => {
    if (!enabled()) return []
    // A failed refetch keeps the agents already loaded; a 403 doesn't.
    if (query.isError && hasErrorStatus(query.error, 403)) return []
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
 * When the list on show was asked for, per account, as
 * `ownThreadConfirmations()`. 0 for one that didn't come from a request here,
 * such as a saved one.
 */
function useSharedAgentsAskedAt(): (uid: string) => number {
  const asked = new Map<unknown, number>()
  const answered = new Map<unknown, number>()
  onCleanup(
    useQueryClient()
      .getQueryCache()
      .subscribe((event) => {
        const [key, uid] = event.query.queryKey
        if (key !== SHARED_AGENTS_QUERY_KEY || event.type !== "updated") return
        if (event.action.type === "fetch")
          asked.set(uid, ownThreadConfirmations())
        else if (event.action.type === "success")
          answered.set(uid, asked.get(uid) ?? 0)
      })
  )
  return (uid) => answered.get(uid) ?? 0
}

/**
 * Loads the shared agents into the registry chats read. Mounted once, above the
 * thread provider: a phone has no sidebar while its drawer is closed.
 */
export function SharedAgentsSync(): null {
  const { user } = useAuth()
  const features = useFeatures()
  const featuresAnswer = useFeaturesAnswer()
  const askedAt = useSharedAgentsAskedAt()
  const shared = useSharedAgentsWithMe({ poll: true })

  // A wait lasts until the list (or its flag) is there, has failed, or took too
  // long. After that last case the account waits again only once it was answered.
  let heldFor: string | undefined
  let gaveUpOn: string | undefined
  let release: (() => void) | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const settle = () => {
    clearTimeout(timer)
    const held = release
    release = heldFor = undefined
    held?.()
  }
  const wait = (uid: string) => {
    if (heldFor === uid || gaveUpOn === uid) return
    settle()
    heldFor = uid
    release = beginSharedAgentsLoading()
    timer = setTimeout(() => {
      gaveUpOn = uid
      settle()
    }, SHARED_AGENTS_WAIT_MS)
  }
  const first = untrack(() => user()?.uid)
  if (first) wait(first)
  onCleanup(settle)

  createEffect(
    () => {
      const on = shared.enabled()
      const source = on ? shared.query : features
      // "Off" from the last visit isn't an answer yet.
      const pending = on ? source.isPending : featuresAnswer() === "waiting"
      return {
        uid: user()?.uid,
        pending,
        // Offline no request runs, so nothing is on its way.
        waiting: pending && source.fetchStatus !== "paused",
        list: shared.agents(),
      }
    },
    ({ uid, pending, waiting, list }, previous) => {
      if (previous && previous.uid !== uid) forgetOwnThreads()
      if (!pending || (previous && previous.uid !== uid)) gaveUpOn = undefined
      setSharedAgentsRegistry(pending ? [] : list, askedAt(uid ?? ""))
      if (uid && waiting) return wait(uid)
      settle()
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
