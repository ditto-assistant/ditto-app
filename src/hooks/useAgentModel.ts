import { useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createMemo, flush } from "solid-js"
import {
  type AgentModel,
  AgentModelSchema,
  agentModelUrl,
  saveAgentModel,
} from "@/api/agentModel"
import { CHAT_AGENTS_QUERY_KEY } from "@/hooks/useChatAgents"
import { useAuth } from "@/hooks/useAuth"
import { withCachedQueryData } from "@/lib/untrackedQueryData"
import { useDittoQuery } from "@/lib/useDittoQuery"

export const AGENT_MODEL_QUERY_KEY = "agentModel"

/** The chat whose agent's model is meant. */
export interface AgentModelTarget {
  threadId: string
  /** The space the chat is in ("" = main memory). */
  kgId: string
}

/**
 * The model the agent of a chat runs on, for the composer. It shares its cache
 * with Edit agent's Model row, so a change in either shows in both.
 *
 * Reads never suspend: the composer must not unmount while this loads.
 */
export function useAgentModel(target: Accessor<AgentModelTarget | null>) {
  const { user } = useAuth()
  const baseKey = () => [
    AGENT_MODEL_QUERY_KEY,
    target()?.threadId ?? "",
    target()?.kgId ?? "",
  ]
  const query = useDittoQuery({
    queryKey: baseKey,
    url: () => {
      const chat = target()
      return agentModelUrl(chat?.threadId ?? "", chat?.kgId)
    },
    schema: AgentModelSchema,
    enabled: () => !!target(),
    retry: false,
    staleTime: 60_000,
  })
  const cached = withCachedQueryData<AgentModel, typeof query>(query, () => [
    ...baseKey(),
    user()?.uid,
  ])
  const view = createMemo(() => (target() ? cached.data : undefined))
  return {
    view,
    /** The agent's own model while its turns run on it, else undefined. */
    ownModel: () => {
      const current = view()
      return current?.source === "agent" ? current.model : undefined
    },
    isLoading: () => !!target() && !view() && !query.isError,
    isError: () => !!target() && !view() && query.isError,
    refetch: () => query.refetch(),
  }
}

// One save at a time, so the last of several quick picks is the one kept.
let lastSave: Promise<unknown> = Promise.resolve()
let latestSave = 0

/**
 * Saves an agent's own model ("" goes back to the account's) and shows it at
 * once. Rejects, with the old model shown again, when the save fails.
 */
export function useSaveAgentModel(target: Accessor<AgentModelTarget | null>) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return async (model: string): Promise<void> => {
    const chat = target()
    const actor = user()
    if (!chat || !actor) return
    const key = [AGENT_MODEL_QUERY_KEY, chat.threadId, chat.kgId, actor.uid]
    const before = queryClient.getQueryData<AgentModel>(key)
    if (!before) throw new Error("The agent's model has not loaded")
    const save = ++latestSave
    void queryClient.cancelQueries({ queryKey: key })
    queryClient.setQueryData<AgentModel>(key, {
      ...before,
      model: model || before.accountModel,
      agentModel: model,
      source: model ? "agent" : "account",
      agentModelUnavailable: false,
    })
    flush()
    const run = lastSave.then(() =>
      // A Main with no stored agent yet has agentId ""; its thread id works.
      saveAgentModel(before.agentId || chat.threadId, chat.kgId, model, actor)
    )
    lastSave = run.catch(() => {})
    try {
      const saved = await run
      if (save === latestSave) queryClient.setQueryData(key, saved)
    } catch (error) {
      if (save === latestSave) queryClient.setQueryData(key, before)
      throw error
    } finally {
      // After a failure among quick picks, the server says which one stands.
      if (save === latestSave) {
        void queryClient.invalidateQueries({
          queryKey: [AGENT_MODEL_QUERY_KEY],
        })
        void queryClient.invalidateQueries({
          queryKey: [CHAT_AGENTS_QUERY_KEY],
        })
      }
    }
  }
}
