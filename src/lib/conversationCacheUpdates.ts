/**
 * Pure InfiniteData page reducers for the conversation feed cache.
 *
 * These functions encode the exact optimistic-pair cache mutations that
 * useConversationHistory performs via queryClient.setQueryData. They are kept
 * side-effect free (no Solid, no query client, no scroll) so the scroll-critical
 * optimistic → finalize dance can be reasoned about and unit-tested in
 * isolation. The hook keeps ownership of the scroll anchoring / RAF timing; only
 * the page transforms live here.
 *
 * INVARIANT: the optimistic (pending) pair always lives on page 0 — it was just
 * prepended by insertPendingPair — so the first-page-only transforms below match
 * the single place it can be.
 */

import type { InfiniteData } from "@tanstack/solid-query"
import type { ContentV2 } from "@/api/getMemories"
import type { Memory } from "@/api/memories"

export interface ConversationPage {
  items: Memory[]
  nextCursor: string
}

export type ConversationInfiniteData = InfiniteData<ConversationPage>

/**
 * Prepend a freshly-created pending pair to page 0 (creating the first page if
 * the cache is empty). Mirrors addOptimisticMessage's setQueryData updater.
 */
export function insertPendingPair(
  oldData: ConversationInfiniteData | undefined,
  pendingMessage: Memory
): ConversationInfiniteData {
  if (!oldData) {
    return {
      pages: [{ items: [pendingMessage], nextCursor: "" }],
      pageParams: [""],
    }
  }

  if (oldData.pages.length === 0) {
    return {
      ...oldData,
      pages: [{ items: [pendingMessage], nextCursor: "" }],
    }
  }

  return {
    ...oldData,
    pages: [
      {
        ...oldData.pages[0],
        items: [pendingMessage, ...oldData.pages[0].items],
      },
      ...oldData.pages.slice(1),
    ],
  }
}

/**
 * Remove the pending pair from page 0 (rollback / stop / error). First-page
 * only, matching rollbackOptimisticMessage.
 */
export function removePendingPairFromFirstPage(
  oldData: ConversationInfiniteData | undefined,
  pendingId: string
): ConversationInfiniteData | undefined {
  if (!oldData) return oldData
  return {
    ...oldData,
    pages: oldData.pages.map((page, idx) => {
      if (idx === 0) {
        return {
          ...page,
          items: page.items.filter((item) => item.id !== pendingId),
        }
      }
      return page
    }),
  }
}

/**
 * Remove a memory by id from every page (optimistic deletion). Matches the
 * onMemoryUpdated deletion handler which scans all pages.
 */
export function removeMemoryFromAllPages(
  oldData: ConversationInfiniteData | undefined,
  memoryId: string
): ConversationInfiniteData | undefined {
  if (!oldData) return oldData
  return {
    ...oldData,
    pages: oldData.pages.map((page) => ({
      ...page,
      items: page.items.filter((item) => item.id !== memoryId),
    })),
  }
}

/**
 * Re-map the input array of the pending pair on page 0 (Android moderation
 * safety flagging). Matches flagOptimisticInputForAndroidModeration.
 */
export function mapPendingPairInput(
  oldData: ConversationInfiniteData | undefined,
  pendingId: string,
  mapInput: (input: ContentV2[]) => ContentV2[]
): ConversationInfiniteData | undefined {
  if (!oldData) return oldData
  return {
    ...oldData,
    pages: oldData.pages.map((page, idx) => {
      if (idx !== 0) return page
      return {
        ...page,
        items: page.items.map((item) =>
          item.id === pendingId
            ? { ...item, input: mapInput(item.input ?? []) }
            : item
        ),
      }
    }),
  }
}

/**
 * Finalize phase 1: write the streamed output into the pending pair IN PLACE,
 * KEEPING the temp id so <For> does not destroy/recreate the DOM row (which
 * would clamp scrollTop). If the pending pair is somehow gone, prepend the
 * finalized message so the turn is not lost. Mirrors finalizeOptimisticMessageNow.
 */
export function finalizePendingPairOutput(
  oldData: ConversationInfiniteData | undefined,
  pendingId: string,
  finalizedMessage: Memory
): ConversationInfiniteData {
  if (!oldData) {
    return {
      pages: [{ items: [finalizedMessage], nextCursor: "" }],
      pageParams: [""],
    }
  }

  let foundPending = false

  const nextData: ConversationInfiniteData = {
    ...oldData,
    pages: oldData.pages.map((page, idx) => {
      if (idx === 0) {
        return {
          ...page,
          items: page.items.map((item) => {
            if (item.id === pendingId) {
              foundPending = true
              return {
                ...item,
                output: finalizedMessage.output,
              }
            }
            return item
          }),
        }
      }
      return page
    }),
  }

  if (foundPending) return nextData

  return {
    ...nextData,
    pages: [
      {
        ...nextData.pages[0],
        items: [finalizedMessage, ...(nextData.pages[0]?.items ?? [])],
      },
      ...nextData.pages.slice(1),
    ],
  }
}

/** Adopt one receipt-proven pair without sharing another view's pages/cursors. */
export function reconcileConfirmedPair(
  oldData: ConversationInfiniteData | undefined,
  pendingId: string,
  confirmed: Memory,
  options: {
    preserveCanonical?: boolean
    canonicalBody?: Pick<Memory, "output">
  } = {}
): ConversationInfiniteData {
  if (!oldData) return insertPendingPair(undefined, confirmed)
  // A retired stream snapshot stops receiving content when its successor
  // takes over. An already hydrated canonical row is therefore authoritative,
  // even when its pending duplicate appears earlier on a different page.
  const canonicalRows = oldData.pages
    .flatMap((page) => page.items)
    .filter((item) => item.id === confirmed.id)
  const canonical = options.preserveCanonical ? canonicalRows[0] : undefined
  const canonicalContext = canonicalRows.find(
    (item) => item.sourceContext
  )?.sourceContext
  let adopted = false
  const pages = oldData.pages.map((page) => ({
    ...page,
    items: page.items.flatMap((item) => {
      if (item.id !== pendingId && item.id !== confirmed.id) return [item]
      if (adopted) return []
      adopted = true
      if (canonical)
        return [
          options.canonicalBody
            ? { ...canonical, ...options.canonicalBody }
            : canonical,
        ]
      return [
        {
          ...item,
          ...confirmed,
          // Preserve provenance from an exact canonical ID, including when a
          // pending duplicate comes first. Pending-only context is not proof.
          timestamp: item.timestamp,
          sourceContext:
            canonicalContext || confirmed.sourceContext || item.sourceContext,
          metadata:
            item.metadata || confirmed.metadata
              ? { ...item.metadata, ...confirmed.metadata }
              : undefined,
        },
      ]
    }),
  }))
  return adopted ? { ...oldData, pages } : insertPendingPair(oldData, confirmed)
}

/**
 * Finalize phase 2: swap the temp id to the real pair id on page 0, after the
 * DOM has settled. Content is unchanged so height is stable. Mirrors the
 * deferred RAF updater in finalizeOptimisticMessageNow.
 */
export function swapPendingPairId(
  oldData: ConversationInfiniteData | undefined,
  pendingId: string,
  finalizedPairId: string
): ConversationInfiniteData | undefined {
  if (!oldData) return oldData
  return {
    ...oldData,
    pages: oldData.pages.map((page, idx) => {
      if (idx === 0) {
        return {
          ...page,
          items: page.items.map((item) =>
            item.id === pendingId ? { ...item, id: finalizedPairId } : item
          ),
        }
      }
      return page
    }),
  }
}
