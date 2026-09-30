import type { QueryClient } from "@tanstack/solid-query"
import { createStore, reconcile } from "solid-js/store"
import type {
  WorkflowSuggestion,
  WorkflowSuggestionEvent,
} from "@/api/workflowSuggestions"
import { isClientPlaceholderPairId } from "@/lib/memory-utils"
import type { Memory } from "@/types/memory"

/** The saved chat turn a workflow is drafted from. */
export interface SaveAsWorkflowSource {
  sessionId: string
  pairId: string
}

/**
 * The turn "Save as workflow" can draft from: a saved pair (not a pending
 * placeholder) that the signed-in person wrote, in a known conversation. The
 * backend compiles from its own copy of the thread and only suggests on the
 * author's pairs, so anything else gets neither the button nor the offer.
 */
export function saveAsWorkflowSourceFor(turn: {
  sessionId?: string
  pairId?: string
  actorUID?: string
  authorUID?: string
}): SaveAsWorkflowSource | undefined {
  const { sessionId, pairId, actorUID, authorUID } = turn
  if (!sessionId || !pairId || isClientPlaceholderPairId(pairId)) return
  if (!actorUID) return
  if (authorUID && authorUID !== actorUID) return
  return { sessionId, pairId }
}

export interface WorkflowSuggestionOffer {
  source: SaveAsWorkflowSource
  suggestion: WorkflowSuggestion
}

/** The suggestion to render under a turn, if it is the viewer's own. */
export function workflowSuggestionOffer(
  source: SaveAsWorkflowSource | undefined,
  metadata?: Memory["metadata"]
): WorkflowSuggestionOffer | undefined {
  if (!source) return
  const suggestion = workflowSuggestionFor(source.pairId, metadata)
  return suggestion ? { source, suggestion } : undefined
}

/**
 * The Details-row "Save as workflow" source. While the offer is still asking,
 * the chip owns that action; showing both would put the same button twice
 * under one reply.
 */
export function detailsRowSaveSource(
  source: SaveAsWorkflowSource | undefined,
  offer: WorkflowSuggestionOffer | undefined
): SaveAsWorkflowSource | undefined {
  return offer?.suggestion.status === "open" ? undefined : source
}

/**
 * The latest known workflow suggestion per chat pair, from the live
 * `workflow.suggestion` event or a status change this device made.
 *
 * The live event lands right after `pair.created`, often before the finished
 * turn is in the conversations cache (a remote turn stays in the streaming
 * store until its feed refetch), so the cache alone can't carry it. Reads fall
 * back to the pair's own `metadata.workflowSuggestion` from history.
 */
const [suggestions, setSuggestions] = createStore<
  Record<string, WorkflowSuggestion>
>({})

export function workflowSuggestionFor(
  pairId: string,
  metadata?: Memory["metadata"]
): WorkflowSuggestion | undefined {
  return suggestions[pairId] ?? metadata?.workflowSuggestion
}

/**
 * Record a suggestion for a pair and write it through to every cached
 * conversation page holding that pair, so a refetch-free re-render (and the
 * persisted cache on the next launch) shows the same state.
 */
export function applyWorkflowSuggestion(
  queryClient: QueryClient | undefined,
  { pairId, suggestion }: WorkflowSuggestionEvent
): void {
  setSuggestions(pairId, reconcile(suggestion))
  queryClient?.setQueriesData<unknown>(
    { queryKey: ["conversations"] },
    (data: unknown) => patchConversationPages(data, pairId, suggestion)
  )
}

/** Forget every recorded suggestion (sign-out, tests). */
export function clearWorkflowSuggestions(): void {
  setSuggestions(reconcile({}))
}

type Page = { items?: Memory[] }

function patchConversationPages(
  data: unknown,
  pairId: string,
  suggestion: WorkflowSuggestion
): unknown {
  if (!data || typeof data !== "object") return data
  const pages = (data as { pages?: unknown }).pages
  if (!Array.isArray(pages)) return data
  let changed = false
  const nextPages = pages.map((page: Page) => {
    if (!page || !Array.isArray(page.items)) return page
    let pageChanged = false
    const items = page.items.map((item) => {
      if (item?.id !== pairId) return item
      pageChanged = true
      return {
        ...item,
        metadata: { ...item.metadata, workflowSuggestion: suggestion },
      }
    })
    if (!pageChanged) return page
    changed = true
    return { ...page, items }
  })
  return changed ? { ...(data as object), pages: nextPages } : data
}
