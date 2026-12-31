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
import { rememberMessageRenderKey } from "./messageRenderKeys"
import type { ContentV2 } from "@/api/getMemories"
import type { Memory } from "@/api/memories"

export interface ConversationPage {
  items: Memory[]
  nextCursor: string
}

export type ConversationInfiniteData = InfiniteData<ConversationPage>

/** Place only the missing row; existing selected-view order stays authoritative. */
export function knownMemoryInsertionIndex(
  items: readonly Pick<Memory, "id">[],
  identities: readonly string[],
  sourceOrder: readonly string[],
  newerIDs: ReadonlySet<string>
): number {
  const indices = new Map(items.map((item, index) => [item.id, index]))
  const sourceIndex = sourceOrder.findIndex((id) => identities.includes(id))
  if (sourceIndex >= 0) {
    for (let index = sourceIndex - 1; index >= 0; index--) {
      const preceding = indices.get(sourceOrder[index])
      if (preceding !== undefined) return preceding + 1
    }
    for (let index = sourceIndex + 1; index < sourceOrder.length; index++) {
      const following = indices.get(sourceOrder[index])
      if (following !== undefined) return following
    }
  }
  // A successor may have completed in the other projection, so it need not
  // appear in the old owner's cache. These are exact locally observed IDs.
  let afterNewer = 0
  for (const [id, index] of indices)
    if (newerIDs.has(id)) afterNewer = Math.max(afterNewer, index + 1)
  return afterNewer
}

const isSyntheticTurnId = (id: string) =>
  id.startsWith("sending-") ||
  id.startsWith("remote-") ||
  id.startsWith("pending-")

const finiteTimestampMs = (
  value: Date | string | undefined
): number | undefined => {
  const ms = value instanceof Date ? value.getTime() : Date.parse(value ?? "")
  return Number.isFinite(ms) ? ms : undefined
}

/**
 * Find where to insert a row on page 0 (newest-first) without jumping it ahead
 * of already-queued synthetic rows whose send timestamp is strictly newer.
 */
function pendingInsertionIndex(
  items: readonly Memory[],
  incoming: Memory
): number {
  const incomingMs = finiteTimestampMs(incoming.timestamp)
  if (incomingMs === undefined) return 0
  let index = 0
  while (index < items.length && isSyntheticTurnId(items[index]!.id)) {
    const existingMs = finiteTimestampMs(items[index]!.timestamp)
    if (existingMs !== undefined && existingMs > incomingMs) {
      index += 1
      continue
    }
    break
  }
  return index
}

/**
 * Where a command row that only this device holds goes among the feed's rows
 * (newest first), or -1 while its place is on a page that is not loaded yet.
 *
 * `followedBy` names the turn known to have come after the row. It is what
 * keeps a stopped turn, which the server never saves, above the turns sent
 * after it: a saved pair carries the server's clock and the row this device's,
 * so their timestamps decide only when that turn is not on screen.
 */
export function commandRowIndex(
  items: readonly Pick<Memory, "id" | "timestamp">[],
  row: Pick<Memory, "timestamp">,
  followedBy: readonly string[] | undefined,
  hasEarlierRows: boolean
): number {
  const rowMs = finiteTimestampMs(row.timestamp)
  if (followedBy?.length) {
    const next = items.findIndex((item) => followedBy.includes(item.id))
    if (next >= 0) return next + 1
  }
  if (rowMs === undefined) return 0
  let index = 0
  while (index < items.length) {
    const item = items[index]!
    // Without a known successor, never pass a saved pair: clock skew can date
    // an earlier pair after a turn that is still waiting for its reply.
    if (!followedBy?.length && !isSyntheticTurnId(item.id)) break
    const itemMs = finiteTimestampMs(item.timestamp)
    if (itemMs === undefined || itemMs <= rowMs) break
    index += 1
  }
  if (followedBy?.length && index === items.length && hasEarlierRows) return -1
  return index
}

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

  const firstItems = oldData.pages[0].items
  const index = pendingInsertionIndex(firstItems, pendingMessage)
  return {
    ...oldData,
    pages: [
      {
        ...oldData.pages[0],
        items: [
          ...firstItems.slice(0, index),
          pendingMessage,
          ...firstItems.slice(index),
        ],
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

  // TLA-ts counterexample (serverHydratesRealA -> finalizeA): if the canonical
  // row is already hydrated in any page while the pending row is absent, do not
  // prepend a duplicate row with the same id.
  const alreadyHydrated = nextData.pages.some((page) =>
    page.items.some((item) => item.id === finalizedMessage.id)
  )
  if (alreadyHydrated) return nextData

  const firstItems = nextData.pages[0]?.items ?? []
  const index = pendingInsertionIndex(firstItems, finalizedMessage)
  return {
    ...nextData,
    pages: [
      {
        ...nextData.pages[0],
        items: [
          ...firstItems.slice(0, index),
          finalizedMessage,
          ...firstItems.slice(index),
        ],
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
    insertion?: {
      sourceOrder: readonly string[]
      newerIDs: ReadonlySet<string>
    }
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
      if (canonical) {
        const preserved =
          canonical.sourceContext || !canonicalContext
            ? canonical
            : { ...canonical, sourceContext: canonicalContext }
        return [
          options.canonicalBody
            ? { ...preserved, ...options.canonicalBody }
            : preserved,
        ]
      }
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
  if (adopted) return { ...oldData, pages }
  if (!options.insertion || oldData.pages.length === 0)
    return insertPendingPair(oldData, confirmed)
  let offset = knownMemoryInsertionIndex(
    oldData.pages.flatMap((page) => page.items),
    [pendingId, confirmed.id],
    options.insertion.sourceOrder,
    options.insertion.newerIDs
  )
  let inserted = false
  return {
    ...oldData,
    pages: oldData.pages.map((page) => {
      if (inserted) return page
      if (offset <= page.items.length) {
        inserted = true
        return {
          ...page,
          items: [
            ...page.items.slice(0, offset),
            confirmed,
            ...page.items.slice(offset),
          ],
        }
      }
      offset -= page.items.length
      return page
    }),
  }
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
  // The row keeps its first key, so the finished turn is not rebuilt.
  rememberMessageRenderKey(finalizedPairId, pendingId)
  // TLA-ts counterexample (insertPendingA -> serverHydratesRealA -> finalizeA -> swapA):
  // if the real id is already hydrated in any page, drop the pending duplicate
  // on page 0 instead of renaming it and creating two rows with finalizedPairId.
  const alreadyHydrated = oldData.pages.some((page) =>
    page.items.some((item) => item.id === finalizedPairId)
  )
  return {
    ...oldData,
    pages: oldData.pages.map((page, idx) => {
      if (idx === 0) {
        return {
          ...page,
          items: alreadyHydrated
            ? page.items.filter((item) => item.id !== pendingId)
            : page.items.map((item) =>
                item.id === pendingId ? { ...item, id: finalizedPairId } : item
              ),
        }
      }
      return page
    }),
  }
}
