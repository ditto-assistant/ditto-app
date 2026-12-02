import type { Accessor } from "solid-js"
import { toolApprovalPath, ToolApprovalSchema } from "@/api/chatToolApprovals"
import { useAuth } from "@/hooks/useAuth"
import { isCardHydrated, toolApprovalCardKey } from "@/lib/chatCardState"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { hasErrorStatus } from "@/types/errors"

export const toolApprovalQueryKey = (approvalId: string) =>
  ["tool-approval", approvalId] as const

/**
 * The live queue row for one held tool call. Every card showing the same id
 * shares this cache entry, so a decision made on one card, another device or
 * the console reaches all of them.
 *
 * State changes arrive in realtime over the chat WebSocket (`chat.card.updated`)
 * and on history load / reconnect (`cardStates` in conversation history); this
 * hook never polls GET endpoints.
 */
export function useToolApproval(approvalId: Accessor<string>) {
  const { user } = useAuth()
  return useDittoQuery({
    queryKey: () => toolApprovalQueryKey(approvalId()),
    url: () => toolApprovalPath(approvalId()),
    schema: ToolApprovalSchema,
    enabled: () =>
      !isCardHydrated(user()?.uid, toolApprovalCardKey(approvalId())),
    // When hydrated via history/WS (`enabled: false`), no per-card GET is made.
    // For unhydrated fallback mounts (older backends), revalidate once on mount
    // without polling (`refetchInterval` is removed).
    staleTime: 0,
    refetchOnWindowFocus: false,
    // 404 means this viewer cannot decide the row (or it does not exist), and
    // any other failure gets a "Try again" button on the card.
    retry: false,
  })
}

export const isToolApprovalUnavailable = (error: unknown) =>
  hasErrorStatus(error, 404)
