import { createMutation, useQueryClient } from "@tanstack/solid-query"
import { createMemo } from "solid-js"
import { z } from "zod"
import {
  type SearchHistoryEntry,
  SearchHistoryListSchema,
} from "@/api/searchHistory"
import { FLAG_GEN_UI } from "@/api/features"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useFeature } from "@/hooks/useFeatures"

/** How many entries the sidebar asks for. */
const SEARCH_HISTORY_PAGE_SIZE = 30

/**
 * The `?graph=` suffix for a request in one scope. "" is the main KG and is
 * sent as no param at all, matching every other graph-scoped call in the app.
 */
function graphParam(kgID: string, separator: "?" | "&"): string {
  return kgID ? `${separator}graph=${encodeURIComponent(kgID)}` : ""
}

/**
 * Query key for the caller's history in ONE graph.
 *
 * Function form, not a plain array: the active graph can change while this hook
 * stays mounted (the sidebar switcher writes `?graph=`), and a captured array
 * would leave one graph's list rendering under another's key — the
 * `no-static-accessor-query-key` class of bug.
 */
export function searchHistoryQueryKey(kgID: string): readonly unknown[] {
  return ["search-history", kgID]
}

/**
 * The caller's prior Search-pane searches in the active graph, newest first.
 *
 * Gated on `gen_ui`, the same flag that gates the cards these entries store.
 * `useFeature` fails closed, so while flags are unresolved the query stays
 * disabled and the pane renders exactly as it does today.
 */
export function useSearchHistory() {
  const activeKgID = useActiveGraphKgID()
  const genUIEnabled = useFeature(FLAG_GEN_UI)
  // undefined means the active graph alias has NOT resolved yet (the
  // accessible-graphs query is cold, or the alias is invalid). Collapsing that
  // to "" would fetch the MAIN KG's history and render it under a company
  // graph's heading for a beat, so the query stays disabled until the scope is
  // authoritative.
  const scopeReady = () => activeKgID() !== undefined
  const kgID = () => activeKgID() ?? ""
  const query = useDittoQuery({
    queryKey: () => searchHistoryQueryKey(kgID()),
    url: () =>
      `/api/v5/search-history?limit=${SEARCH_HISTORY_PAGE_SIZE}` +
      graphParam(kgID(), "&"),
    schema: SearchHistoryListSchema,
    enabled: () => genUIEnabled() && scopeReady(),
    staleTime: 30 * 1000,
  })

  /**
   * Guarded at the SOURCE, not at each call site.
   *
   * A derived accessor that reads `.data` suspends wherever a consumer calls
   * it during render, inheriting that consumer's boundary — and this one is
   * read from the always-mounted sidebar, whose nearest boundary is the
   * app-wide `AppSkeleton`. An unguarded read there detaches `#main-content`
   * and loses scroll + focus across every surface. `isSuccess` (not
   * `isLoading`, which is false for an idle-pending rehydrated query) is what
   * makes this safe.
   */
  const entries = createMemo<SearchHistoryEntry[]>(() =>
    query.isSuccess
      ? (query.data?.items ?? []).filter(isDisplayableSearchHistoryEntry)
      : []
  )

  return { query, entries, genUIEnabled }
}

/**
 * Rows a broken build wrote with the follow-up CONTEXT stored as the query
 * ("Earlier in this search session: …"). They render as walls of text in the
 * recents chips and, restored, dump that wall into the composer. Filtered on
 * read so every consumer — the sidebar, the empty-state chips — is clean
 * without a data migration; the poisoned rows age out under the retention cap.
 */
export function isDisplayableSearchHistoryEntry(entry: {
  query: string
}): boolean {
  return !entry.query.includes("in this search session:")
}

const OkSchema = z.object({}).passthrough()

/** Delete one entry, then refresh the list for the graph it belonged to. */
export function useDeleteSearchHistoryEntry() {
  const queryClient = useQueryClient()
  const activeKgID = useActiveGraphKgID()
  const kgID = () => activeKgID() ?? ""
  return createMutation(() => ({
    mutationFn: async (id: string) => {
      // Captured once, at fire time: reading kgID() again in onSuccess would
      // resolve AFTER the await, and a user who switched graphs mid-flight
      // would invalidate the NEW graph's list instead of the one the entry
      // was deleted from.
      const scope = kgID()
      await fetchDittoAPIOrThrow(
        `/api/v5/search-history/${encodeURIComponent(id)}` +
          graphParam(scope, "?"),
        OkSchema,
        { method: "DELETE" }
      )
      return scope
    },
    onSuccess: (scope) => {
      void queryClient.invalidateQueries({
        queryKey: searchHistoryQueryKey(scope),
      })
    },
  }))
}

/**
 * Clear every entry in the ACTIVE graph. Scoped deliberately: a user clearing
 * history inside a company graph does not expect their personal searches to go
 * with it, and the backend enforces the same scoping.
 */
export function useClearSearchHistory() {
  const queryClient = useQueryClient()
  const activeKgID = useActiveGraphKgID()
  const kgID = () => activeKgID() ?? ""
  return createMutation(() => ({
    mutationFn: async () => {
      // Same fire-time capture as the single-entry delete above.
      const scope = kgID()
      await fetchDittoAPIOrThrow(
        `/api/v5/search-history` + graphParam(scope, "?"),
        OkSchema,
        { method: "DELETE" }
      )
      return scope
    },
    onSuccess: (scope) => {
      void queryClient.invalidateQueries({
        queryKey: searchHistoryQueryKey(scope),
      })
    },
  }))
}
