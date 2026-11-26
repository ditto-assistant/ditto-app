import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createEffect, createStore } from "solid-js"
import {
  addRosterAgent,
  type AgentRosterAgent,
  type AgentRosterCard,
  type AgentRosterState,
  AgentRosterStateSchema,
  type AgentRosterUpdate,
  dismissAgentRoster,
} from "@/api/agentRosters"
import { useAuth } from "@/hooks/useAuth"
import { CHAT_AGENTS_QUERY_KEY } from "@/hooks/useChatAgents"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { getErrorCode, hasErrorStatus } from "@/types/errors"

const AGENT_ROSTER_QUERY_KEY = "agentRoster"

/** True when the server confirmed this roster no longer exists. */
export const isAgentRosterUnavailable = (error: unknown): boolean =>
  hasErrorStatus(error, 404) || getErrorCode(error) === "agent_roster_not_found"

/**
 * A suggested team's server state: which entries already became agents and,
 * for a roster the server kept, its text. Shared by every card that shows the
 * same roster, so an add on one device or card shows as "Added" on the others
 * once they read it.
 */
export function useAgentRoster(
  rosterId: Accessor<string>,
  options: { enabled?: Accessor<boolean> } = {}
) {
  return useDittoQuery({
    queryKey: () => [AGENT_ROSTER_QUERY_KEY, rosterId()],
    url: () => `/api/v5/agent-rosters/${encodeURIComponent(rosterId())}`,
    schema: AgentRosterStateSchema,
    enabled: () => !!rosterId() && (options.enabled?.() ?? true),
    staleTime: 30 * 1000,
    retry: (failureCount, error) =>
      !isAgentRosterUnavailable(error) && failureCount < 1,
  })
}

/**
 * Writes a roster answer the server returned into the shared cache. A read
 * still in flight is cancelled first: it was asked before this answer and
 * would otherwise land on top of it, showing an added agent as addable.
 */
function useStoreRoster() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  return async (state: AgentRosterState) => {
    const uid = user()?.uid
    if (!uid) return
    const queryKey = [AGENT_ROSTER_QUERY_KEY, state.rosterId, uid]
    await queryClient.cancelQueries({ queryKey })
    queryClient.setQueryData(queryKey, AgentRosterStateSchema.parse(state))
  }
}

/**
 * Adds one roster entry as an agent. The server makes it at most once, so a
 * retry after an error, or a second tap, is always safe.
 */
export function useAddRosterAgent() {
  const queryClient = useQueryClient()
  const store = useStoreRoster()
  return useMutation(() => ({
    mutationFn: (vars: { rosterId: string; agent: AgentRosterAgent }) =>
      addRosterAgent(vars.rosterId, vars.agent),
    onSuccess: async (state) => {
      await store(state)
      void queryClient.invalidateQueries({ queryKey: [CHAT_AGENTS_QUERY_KEY] })
      void queryClient.invalidateQueries({ queryKey: ["sessions"] })
    },
  }))
}

/** "Not now": the entries stay addable; Ditto does not suggest again soon. */
export function useDismissAgentRoster() {
  const store = useStoreRoster()
  return useMutation(() => ({
    mutationFn: (rosterId: string) => dismissAgentRoster(rosterId),
    onSuccess: (state) => store(state),
  }))
}

// The newest roster text seen in an `update_agent_roster` result, by roster
// id. A card already in the chat draws from it at once, before the refetch
// lands (or if it fails), without writing a partial state into the query. Only
// the most recent rosters are kept (least recently updated evicted first): a
// long session does not hold every team it ever saw.
const RECENT_ROSTERS = 16
const [updatedCards, setUpdatedCards] = createStore<
  Record<string, AgentRosterCard>
>({})
const recentRosters: string[] = [] // least recently updated first

function rememberCard(card: AgentRosterCard): void {
  const at = recentRosters.indexOf(card.rosterId)
  if (at >= 0) recentRosters.splice(at, 1)
  recentRosters.push(card.rosterId)
  const evicted = recentRosters.splice(
    0,
    Math.max(0, recentRosters.length - RECENT_ROSTERS)
  )
  setUpdatedCards((draft) => {
    draft[card.rosterId] = card
    for (const id of evicted) delete draft[id]
  })
}

/** The newest card an update result carried for rosterId, if any. */
export function latestUpdatedCard(
  rosterId: string
): AgentRosterCard | undefined {
  return updatedCards[rosterId]
}

// Update results whose refetches already ran in this session, by account,
// roster, revision and who was created: a saved reply remounting and replaying
// its markers refetches nothing it already refreshed. Bounded like the cards.
const refreshed = new Set<string>()

function firstRefresh(key: string): boolean {
  if (refreshed.has(key)) return false
  refreshed.add(key)
  if (refreshed.size > RECENT_ROSTERS * 4) {
    const oldest = refreshed.values().next().value
    if (oldest !== undefined) refreshed.delete(oldest)
  }
  return true
}

/**
 * Takes a roster change from an `update_agent_roster` result: the card in the
 * chat redraws with the newer text at once, and the roster's server state is
 * read again (the change may also have created agents). An older revision than
 * the newest one seen is ignored, so replaying the chat never draws an earlier
 * team over a later one, and a result already refreshed is not refetched. An
 * update that arrives before the account is known draws at once and refreshes
 * as soon as it is.
 */
export function useAdoptRosterUpdate() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const waiting: AgentRosterUpdate[] = []

  const refresh = (uid: string, update: AgentRosterUpdate): void => {
    const rosterId = update.card.rosterId
    const queryKey = [AGENT_ROSTER_QUERY_KEY, rosterId, uid]
    const cached = queryClient.getQueryData<AgentRosterState>(queryKey)
    // Nothing to read again: the server state already has this revision and
    // the change created no one. The state's own revision counts too, since
    // its card is optional.
    const known =
      update.created.length === 0 &&
      Math.max(cached?.revision ?? 0, cached?.card?.revision ?? 0) >=
        (update.card.revision ?? 1)
    const key = [uid, rosterId, update.card.revision ?? 1, ...update.created]
      .map(String)
      .join("|")
    if (known || !firstRefresh(key)) return
    // Agents the change created also appear in the agent list and the chats.
    const keys = [queryKey]
    if (update.created.length > 0)
      keys.push([CHAT_AGENTS_QUERY_KEY], ["sessions"])
    // Any refetch that fails leaves the update unrefreshed, so a later replay
    // of its marker tries again.
    void Promise.all(
      keys.map((k) =>
        queryClient.invalidateQueries({ queryKey: k }, { throwOnError: true })
      )
    ).catch(() => refreshed.delete(key))
  }

  createEffect(
    () => user()?.uid,
    (uid) => {
      if (uid) for (const update of waiting.splice(0)) refresh(uid, update)
    }
  )

  return async (update: AgentRosterUpdate): Promise<void> => {
    const current = updatedCards[update.card.rosterId]
    if ((update.card.revision ?? 1) > (current?.revision ?? 0))
      rememberCard(update.card)
    const uid = user()?.uid
    if (uid) refresh(uid, update)
    else waiting.push(update)
  }
}
