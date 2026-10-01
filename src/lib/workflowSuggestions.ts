import type { QueryClient } from "@tanstack/solid-query"
import { createStore, reconcile } from "solid-js/store"
import type {
  WorkflowSuggestion,
  WorkflowSuggestionEvent,
  WorkflowSuggestionStatus,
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

/**
 * The suggestion to render under a turn, if it is the viewer's own. Only the
 * newest open offer in a thread asks (`newestOpenPairId`, from
 * newestOpenSuggestionPairId): an older one left unanswered renders nothing,
 * and nothing is recorded for it.
 */
export function workflowSuggestionOffer(
  source: SaveAsWorkflowSource | undefined,
  metadata: Memory["metadata"] | undefined,
  newestOpenPairId: string | undefined
): WorkflowSuggestionOffer | undefined {
  if (!source) return
  const suggestion = workflowSuggestionFor(source.pairId, metadata)
  if (!suggestion) return
  if (suggestion.status === "open" && source.pairId !== newestOpenPairId) return
  return { source, suggestion }
}

/**
 * The pair whose open offer may ask: the newest of the viewer's turns (rows
 * are oldest-first) that has an offer, while that offer is still open. Once it
 * is answered no older offer starts asking in its place.
 */
export function newestOpenSuggestionPairId(
  rows: readonly Pick<Memory, "id" | "metadata" | "authorUID">[],
  viewer: { sessionId?: string; actorUID?: string }
): string | undefined {
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]
    const source = saveAsWorkflowSourceFor({
      sessionId: viewer.sessionId,
      pairId: row.id,
      actorUID: viewer.actorUID,
      authorUID: row.authorUID,
    })
    const suggestion = source && workflowSuggestionFor(row.id, row.metadata)
    if (suggestion) return suggestion.status === "open" ? row.id : undefined
  }
  return undefined
}

/**
 * The Details-row "Save as workflow" source. A turn with an offer keeps its
 * save action where the offer is, under the reply (the chip, then a small
 * "Save as workflow" once answered), so the Details row at the top of a long
 * reply does not show a second one.
 */
export function detailsRowSaveSource(
  source: SaveAsWorkflowSource | undefined,
  offer: WorkflowSuggestionOffer | undefined
): SaveAsWorkflowSource | undefined {
  return offer ? undefined : source
}

/**
 * The latest known workflow suggestion per chat pair, from the live
 * `workflow.suggestion` event or a status change this device made.
 *
 * The frame arrives a few seconds after the turn, on the user stream, keyed
 * by pair id, possibly before (or racing) the feed refetch that brings the
 * finished pair into the conversations cache, so the cache alone can't carry
 * it. Reads fall back to the pair's own `metadata.workflowSuggestion` from
 * history.
 */
const [suggestions, setSuggestions] = createStore<
  Record<string, WorkflowSuggestion>
>({})

export function workflowSuggestionFor(
  pairId: string,
  metadata?: Memory["metadata"]
): WorkflowSuggestion | undefined {
  const recorded = suggestions[pairId]
  if (recorded) return recorded
  const fromHistory = metadata?.workflowSuggestion
  // Answered on this tab before a reload the persisted cache had not caught
  // up with (it saves on a throttle): keep the answer, not the stale "open".
  const answered = fromHistory && answeredThisTab()[pairId]
  return answered ? { ...fromHistory, status: answered } : fromHistory
}

// Answers this tab recorded, by pair id, in sessionStorage: it survives a
// reload and is read before the persisted query cache (which saves on a
// throttle, so a reload right after "Not now" could restore the open offer).
const ANSWERED_KEY = "ditto.workflowSuggestionAnswers"
type Answered = Record<string, Exclude<WorkflowSuggestionStatus, "open">>
let answeredCache: Answered | undefined

function answeredThisTab(): Answered {
  if (answeredCache) return answeredCache
  try {
    const raw = sessionStorage.getItem(ANSWERED_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : {}
    answeredCache =
      parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Answered)
        : {}
  } catch {
    answeredCache = {}
  }
  return answeredCache
}

function rememberAnswer(pairId: string, status: WorkflowSuggestionStatus) {
  if (status === "open") return
  answeredCache = { ...answeredThisTab(), [pairId]: status }
  try {
    sessionStorage.setItem(ANSWERED_KEY, JSON.stringify(answeredCache))
  } catch {
    // Storage unavailable (private mode, quota): the in-memory record and
    // the cache write-through still cover this session.
  }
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
  rememberAnswer(pairId, suggestion.status)
  queryClient?.setQueriesData<unknown>(
    { queryKey: ["conversations"] },
    (data: unknown) => patchConversationPages(data, pairId, suggestion)
  )
}

/** Forget every recorded suggestion (sign-out, tests). */
export function clearWorkflowSuggestions(): void {
  setSuggestions(reconcile({}))
  answeredCache = {}
  try {
    sessionStorage.removeItem(ANSWERED_KEY)
  } catch {
    // Nothing stored, or storage unavailable.
  }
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
