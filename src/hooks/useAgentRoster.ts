import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createStore } from "solid-js"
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

const AGENT_ROSTER_QUERY_KEY = "agentRoster"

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
    retry: 1,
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
// lands (or if it fails), without writing a partial state into the query.
const [updatedCards, setUpdatedCards] = createStore<
  Record<string, AgentRosterCard>
>({})

/** The newest card an update result carried for rosterId, if any. */
export function latestUpdatedCard(
  rosterId: string
): AgentRosterCard | undefined {
  return updatedCards[rosterId]
}

/**
 * Takes a roster change from an `update_agent_roster` result: the card in the
 * chat redraws with the newer text at once, and the roster's server state is
 * read again (the change may also have created agents). An older revision than
 * the newest one seen is ignored, so replaying the chat never draws an earlier
 * team over a later one.
 */
export function useAdoptRosterUpdate() {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  return async (update: AgentRosterUpdate) => {
    const uid = user()?.uid
    if (!uid) return
    const rosterId = update.card.rosterId
    const queryKey = [AGENT_ROSTER_QUERY_KEY, rosterId, uid]
    const known = Math.max(
      updatedCards[rosterId]?.revision ?? 0,
      queryClient.getQueryData<AgentRosterState>(queryKey)?.card?.revision ?? 0
    )
    const newer = (update.card.revision ?? 1) > known
    if (newer) {
      setUpdatedCards((draft) => {
        draft[rosterId] = update.card
      })
    }
    if (newer || update.created.length > 0) {
      void queryClient.invalidateQueries({ queryKey })
      if (update.created.length > 0) {
        void queryClient.invalidateQueries({
          queryKey: [CHAT_AGENTS_QUERY_KEY],
        })
        void queryClient.invalidateQueries({ queryKey: ["sessions"] })
      }
    }
  }
}
