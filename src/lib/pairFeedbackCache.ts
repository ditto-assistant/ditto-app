import type { QueryClient } from "@tanstack/solid-query"
import type { FeedbackType } from "@/api/pairFeedback"
import { updateCachedTurn } from "@/lib/cachedChatTurn"

/**
 * Put a rating the server has just stored on its turn in every cached chat
 * feed, without downloading them again.
 *
 * `null` means the rating was removed. Each save replaces the stored comment,
 * so a rating without one clears it.
 */
export function applyPairFeedback(
  queryClient: QueryClient,
  uid: string,
  pairId: string,
  feedback: { type: FeedbackType; comment?: string } | null
): void {
  updateCachedTurn(queryClient, uid, pairId, (turn) => ({
    ...turn,
    feedbackType: feedback?.type,
    feedbackComment: feedback?.comment || undefined,
  }))
}
