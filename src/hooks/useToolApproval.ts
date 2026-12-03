import type { Accessor } from "solid-js"
import { toolApprovalPath, ToolApprovalSchema } from "@/api/chatToolApprovals"
import { useAuth } from "@/hooks/useAuth"
import { hydratedCardState, toolApprovalCardKey } from "@/lib/chatCardState"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { hasErrorStatus, isTerminalPollError } from "@/types/errors"

export const toolApprovalQueryKey = (approvalId: string) =>
  ["tool-approval", approvalId] as const

const APPLYING_RECOVERY_POLL_MS = 2_000

/**
 * The live queue row for one held tool call. Every card showing the same id
 * shares this cache entry, so a decision made on one card, another device or
 * the console reaches all of them.
 *
 * State changes arrive in realtime over the chat WebSocket (`chat.card.updated`)
 * and on history load / reconnect (`cardStates` in conversation history). No
 * polling runs for pending or settled cards; only an in-flight `applying` row
 * (which may outlive a proxy timeout or lose a completion frame if the broker
 * outbound buffer fills mid-turn) performs bounded recovery polling until it
 * settles.
 */
export function useToolApproval(approvalId: Accessor<string>) {
  const { user } = useAuth()
  return useDittoQuery({
    queryKey: () => toolApprovalQueryKey(approvalId()),
    url: () => toolApprovalPath(approvalId()),
    schema: ToolApprovalSchema,
    enabled: () => {
      const hydrated = hydratedCardState(
        user()?.uid,
        toolApprovalCardKey(approvalId())
      )
      if (!hydrated) return true
      // Keep recovery enabled ONLY while an entitled viewer's row is in flight
      // (`applying`), never for pending/settled cards or non-decider status-only
      // frames (which have no `toolApproval` payload and would 404).
      return (
        hydrated.status === "applying" && hydrated.toolApproval !== undefined
      )
    },
    staleTime: 0,
    refetchInterval: (query) =>
      query.state.data?.status === "applying"
        ? APPLYING_RECOVERY_POLL_MS
        : false,
    refetchOnWindowFocus: (query) =>
      !isTerminalPollError(query.state.error) ||
      hasErrorStatus(query.state.error, 401),
    // 404 means this viewer cannot decide the row (or it does not exist), and
    // any other failure gets a "Try again" button on the card.
    retry: false,
  })
}

export const isToolApprovalUnavailable = (error: unknown) =>
  hasErrorStatus(error, 404)
