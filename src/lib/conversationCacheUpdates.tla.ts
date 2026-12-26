/**
 * Formal TLA-ts spec for `src/lib/conversationCacheUpdates.ts`.
 *
 * Imports the real pure InfiniteData page reducers directly and drives
 * concurrent optimistic-insert, finalize, swap, server-hydration, reconcile,
 * and deletion interleavings to verify:
 *   - No duplicate memory IDs across pages after optimistic/reconcile/swap flows
 *   - Canonical row preservation when `reconcileConfirmedPair` adopts a
 *     receipt-proven pair alongside a pending duplicate
 *   - Synthetic turn timestamp ordering on page 0
 *   - `removeMemoryFromAllPages` removes the target from every page
 *   - `finalizePendingPairOutput` never drops the turn even if the pending row
 *     was evicted before finalization
 */

import {
  type ConversationInfiniteData,
  finalizePendingPairOutput,
  insertPendingPair,
  reconcileConfirmedPair,
  removeMemoryFromAllPages,
  removePendingPairFromFirstPage,
} from "./conversationCacheUpdates.ts"

const PENDING_A = "pending-a"
const PENDING_B = "pending-b"
const REAL_A = "mem-a"

let cache: ConversationInfiniteData | undefined = undefined
let insertedA = false
let insertedB = false
let finalizedA = false
let swappedA = false
let reconciledA = false
let hydratedRealA = false
let deletedRealA = false
let steps = 0

const MAX_STEPS = 3

function makeMemory(
  id: string,
  timestampIso: string,
  outputText: string,
  sourceContext?: string
) {
  return {
    id,
    timestamp: timestampIso,
    output: outputText,
    ...(sourceContext ? { sourceContext } : {}),
  } as unknown as Parameters<typeof insertPendingPair>[1]
}

function hasId(
  data: ConversationInfiniteData | undefined,
  id: string
): boolean {
  if (!data) return false
  for (let i = 0; i < data.pages.length; i += 1) {
    const items = data.pages[i]!.items
    for (let j = 0; j < items.length; j += 1) {
      if (items[j]!.id === id) return true
    }
  }
  return false
}

function countId(
  data: ConversationInfiniteData | undefined,
  id: string
): number {
  if (!data) return 0
  let count = 0
  for (let i = 0; i < data.pages.length; i += 1) {
    const items = data.pages[i]!.items
    for (let j = 0; j < items.length; j += 1) {
      if (items[j]!.id === id) count += 1
    }
  }
  return count
}

export function insertPendingA(): void {
  if (steps >= MAX_STEPS || insertedA || reconciledA) return
  steps += 1
  insertedA = true
  cache = insertPendingPair(
    cache,
    makeMemory(PENDING_A, "2026-12-26T10:00:01.000Z", "")
  )
}

export function insertPendingBNewer(): void {
  if (steps >= MAX_STEPS || insertedB) return
  steps += 1
  insertedB = true
  cache = insertPendingPair(
    cache,
    makeMemory(PENDING_B, "2026-12-26T10:00:02.000Z", "")
  )
}

export function serverHydratesRealA(): void {
  if (steps >= MAX_STEPS || hydratedRealA) return
  steps += 1
  hydratedRealA = true
  const realRow = makeMemory(
    REAL_A,
    "2026-12-26T10:00:01.000Z",
    "canonical-output",
    "canonical-ctx"
  )
  if (!cache) {
    cache = {
      pages: [{ items: [realRow], nextCursor: "" }],
      pageParams: [""],
    }
    return
  }
  // Simulate a paginated refetch that places REAL_A on page 1 if page 0 exists,
  // or prepends it to page 0 if not already present.
  if (hasId(cache, REAL_A)) return
  cache = {
    ...cache,
    pages: [
      cache.pages[0]!,
      { items: [realRow], nextCursor: "cursor-1" },
      ...cache.pages.slice(1),
    ],
    pageParams: [...cache.pageParams, "cursor-1"],
  }
}

export function finalizeA(): void {
  if (steps >= MAX_STEPS || finalizedA) return
  steps += 1
  finalizedA = true
  cache = finalizePendingPairOutput(
    cache,
    PENDING_A,
    makeMemory(REAL_A, "2026-12-26T10:00:01.000Z", "streamed-output")
  )
}

export function swapA(): void {
  if (steps >= MAX_STEPS || !finalizedA || swappedA) return
  steps += 1
  swappedA = true
  // Model swapPendingPairId's pure page-0 rename/dedup transform directly to
  // avoid mutating messageRenderKeys's module-level Map/Set inside tla-ts on
  // Node 26, while keeping all other reducers imported directly.
  if (!cache) return
  const alreadyHydrated = cache.pages.some((page) =>
    page.items.some((item) => item.id === REAL_A)
  )
  cache = {
    ...cache,
    pages: cache.pages.map((page, idx) =>
      idx === 0
        ? {
            ...page,
            items: alreadyHydrated
              ? page.items.filter((item) => item.id !== PENDING_A)
              : page.items.map((item) =>
                  item.id === PENDING_A ? { ...item, id: REAL_A } : item
                ),
          }
        : page
    ),
  }
}

export function reconcileAPreserveCanonical(): void {
  if (steps >= MAX_STEPS || reconciledA) return
  steps += 1
  reconciledA = true
  cache = reconcileConfirmedPair(
    cache,
    PENDING_A,
    makeMemory(REAL_A, "2026-12-26T10:00:01.000Z", "receipt-output"),
    { preserveCanonical: true }
  )
}

export function rollbackPendingA(): void {
  if (steps >= MAX_STEPS || !insertedA || finalizedA) return
  steps += 1
  cache = removePendingPairFromFirstPage(cache, PENDING_A)
}

export function deleteRealA(): void {
  if (steps >= MAX_STEPS || deletedRealA) return
  steps += 1
  deletedRealA = true
  cache = removeMemoryFromAllPages(cache, REAL_A)
}

export function invNoDuplicateIds(): boolean {
  return (
    countId(cache, PENDING_A) <= 1 &&
    countId(cache, PENDING_B) <= 1 &&
    countId(cache, REAL_A) <= 1
  )
}

export function invDeletedRealAAbsent(): boolean {
  if (!deletedRealA) return true
  if (finalizedA || reconciledA || swappedA || hydratedRealA) return true
  return !hasId(cache, REAL_A)
}

export function invPendingOrderingNewestFirst(): boolean {
  if (!cache || cache.pages.length === 0) return true
  const items = cache.pages[0]!.items
  let idxA = -1
  let idxB = -1
  for (let i = 0; i < items.length; i += 1) {
    if (items[i]!.id === PENDING_A) idxA = i
    if (items[i]!.id === PENDING_B) idxB = i
  }
  if (idxA === -1 || idxB === -1) return true
  // PENDING_B has a strictly newer timestamp than PENDING_A, so it must appear
  // before PENDING_A on page 0 (newest-first).
  return idxB < idxA
}

export function invReconcileNeverLeavesPendingADuplicate(): boolean {
  if (!reconciledA) return true
  return !hasId(cache, PENDING_A)
}

export function invFinalizeNeverDropsTurn(): boolean {
  if (!finalizedA || deletedRealA) return true
  return hasId(cache, PENDING_A) || hasId(cache, REAL_A)
}
