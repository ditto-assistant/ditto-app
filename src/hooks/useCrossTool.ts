import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  type Brief,
  CROSS_TOOL_PATH,
  type CrossTool,
  type CrossToolClientEvent,
  type CrossToolIntent,
  CrossToolSchema,
  deleteCrossToolBrief,
  type LeavingTool,
  putCrossToolBrief,
  putCrossToolPlan,
  recordCrossToolEvent,
  type SetupTool,
} from "@/api/crossTool"
import { useAuth } from "@/hooks/useAuth"
import { track } from "@/lib/analytics"
import { queryData } from "@/lib/queryData"
import { useDittoQuery } from "@/lib/useDittoQuery"

export const crossToolBaseKey = ["onboarding-cross-tool"] as const

/**
 * The cross-tool setup state. `poll` turns on a short refetch while the person
 * is setting a tool up in another tab: connections and retrievals happen
 * outside the app, so the server is the only place to see them.
 */
export function useCrossTool(
  options: { enabled?: () => boolean; poll?: () => boolean } = {}
) {
  const query = useDittoQuery({
    queryKey: crossToolBaseKey[0],
    url: CROSS_TOOL_PATH,
    schema: CrossToolSchema,
    staleTime: 0,
    retry: 1,
    enabled: options.enabled,
    refetchInterval: () => (options.poll?.() ? 3_000 : false),
    refetchOnWindowFocus: true,
  })
  return {
    query,
    /** Undefined until the first answer; never suspends. */
    state: (): CrossTool | undefined => queryData(query),
  }
}

/** Writes return the whole state, so the cache takes the server's answer. */
export function useCrossToolMutations() {
  const client = useQueryClient()
  const { user } = useAuth()
  const key = () => [...crossToolBaseKey, user()?.uid ?? ""]
  const settle = (state: CrossTool) => client.setQueryData(key(), state)

  const plan = useMutation(() => ({
    mutationFn: (input: { tools: SetupTool[]; leaving?: LeavingTool | "" }) =>
      putCrossToolPlan(input),
    onSuccess: settle,
  }))
  const saveBrief = useMutation(() => ({
    mutationFn: (brief: Brief) => putCrossToolBrief(brief),
    onSuccess: settle,
  }))
  const deleteBrief = useMutation(() => ({
    mutationFn: () => deleteCrossToolBrief(),
    onSuccess: settle,
  }))
  return { plan, saveBrief, deleteBrief }
}

/**
 * Report an event only the app can see, to the account's onboarding events
 * and to aggregate analytics. Never throws: losing a funnel event must not
 * block setup. Props are ids and codes only.
 */
export function reportCrossToolEvent(
  intent: CrossToolIntent,
  event: CrossToolClientEvent
) {
  const props = "props" in event ? (event.props ?? {}) : {}
  track("cross_tool", { action: event.event, intent, ...props })
  void recordCrossToolEvent(event).catch(() => undefined)
}
