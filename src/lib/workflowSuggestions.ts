import type { QueryClient } from "@tanstack/solid-query"
import { createStore, reconcile } from "solid-js"
import type {
  WorkflowSuggestion,
  WorkflowSuggestionEvent,
  WorkflowSuggestionStatus,
} from "@/api/workflowSuggestions"
import { isAskUserQuestionTool } from "@/lib/askUserQuestion"
import { isClientPlaceholderPairId } from "@/lib/memory-utils"
import type { Memory } from "@/types/memory"

/** The saved chat turn a workflow is drafted from. */
export interface SaveAsWorkflowSource {
  sessionId: string
  pairId: string
  /**
   * The turn carries a "save this as a workflow?" offer that hasn't been
   * accepted. Saving from it answers the offer, but only once the workflow is
   * actually created (never on opening the draft).
   */
  suggested?: boolean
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
 *
 * An offer only starts asking under the thread's latest turn. The judge
 * decides a few seconds after the reply, so the offer can land after the
 * person has already sent another message (`newerTurnPending`: a turn is
 * streaming below it, or a newer row exists). A chip appearing then would
 * push the newer reply down, so a late offer stays quiet: nothing is added
 * under its turn, which keeps its Details-row "Save as workflow" exactly
 * where it was, and no layout moves. An offer that was already asking when
 * the next message was sent keeps asking (`wasAsked`): taking it away would
 * move the page too.
 */
export function newestOpenSuggestionPairId(
  rows: readonly Pick<Memory, "id" | "metadata" | "authorUID">[],
  viewer: { sessionId?: string; actorUID?: string },
  opts: { newerTurnPending?: boolean } = {}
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
    if (!suggestion) continue
    if (suggestion.status !== "open") return undefined
    const latest = i === rows.length - 1 && !opts.newerTurnPending
    return latest || asked[row.id] ? row.id : undefined
  }
  return undefined
}

/**
 * The Details-row "Save as workflow" source. A turn with an offer keeps its
 * save action where the offer is, under the reply (the chip, then a small
 * "Save as workflow" once answered), so the Details row at the top of a long
 * reply does not show a second one. A turn whose offer stays quiet (it
 * arrived late, or an older one) keeps the Details-row action; saving from it
 * still answers the offer once the workflow is created.
 */
export function detailsRowSaveSource(
  source: SaveAsWorkflowSource | undefined,
  offer: WorkflowSuggestionOffer | undefined,
  metadata?: Memory["metadata"],
  output?: Memory["output"]
): SaveAsWorkflowSource | undefined {
  if (offer || !source) return undefined
  const quiet = workflowSuggestionFor(source.pairId, metadata)
  if (quiet && quiet.status !== "accepted")
    return { ...source, suggested: true }
  // With the turn's parts in hand, a turn that did nothing to repeat ("hi", a
  // question answered from memory, a turn that made or showed a workflow)
  // gets no save action. The chat's menu still drafts from the whole chat.
  if (output && !turnDidRepeatableWork(output)) return undefined
  return source
}

// Tools that manage workflows, look up what Ditto can do, or only explain or
// ask: calling one is not work a workflow would repeat.
const NOT_REPEATABLE_TOOLS = new Set([
  "import_skill",
  "create_workflow",
  "update_workflow",
  "run_workflow",
  "manage_workflow",
  "show_workflow",
  "list_workflows",
  "get_workflow",
  "list_workflow_runs",
  "get_workflow_run",
  "list_workflow_templates",
  "use_workflow_template",
  "discover_capabilities",
  "search_tools",
  "list_schedules",
  "ask_user",
])

/**
 * Whether a turn did something a workflow could do again: it called at least
 * one tool that is not about workflows themselves.
 */
export function turnDidRepeatableWork(output: Memory["output"]): boolean {
  // Code Mode emits code:<parent call id>:<sequence> for each inner
  // result. A trusted import excludes its own run_code call only.
  const imports = new Set<string>()
  for (const part of output ?? []) {
    const result = part.toolCallResponse
    if (result?.originToolName !== "import_skill") continue
    const parent = /^code:(.+):[1-9]\d*$/.exec(result.id)?.[1]
    if (parent) imports.add(parent)
  }
  return (output ?? []).some((part) => {
    const call = part.toolCall
    if (!call?.name) return false
    if (call.name === "run_code" && imports.has(call.id)) return false
    // A question to the person is recorded under either name, by where the
    // turn ran: `ask_user` in chat, the harness's own in a coding session.
    return (
      !NOT_REPEATABLE_TOOLS.has(call.name) && !isAskUserQuestionTool(call.name)
    )
  })
}

// Offers that have asked on this device, by pair id: once a chip is on
// screen it stays until it is answered or a newer one replaces it.
const [asked, setAsked] = createStore<Record<string, true>>({})

/** The chip for this pair is on screen. */
export function markWorkflowSuggestionAsked(pairId: string): void {
  if (!asked[pairId])
    setAsked((state) => {
      state[pairId] = true
    })
}

// Chips already reported seen, so a remount (a thread switch, a refetch)
// never reports one twice.
const seenReported = new Set<string>()

/** True the first time a pair's chip is reported seen; false after. */
export function claimWorkflowSuggestionSeen(pairId: string): boolean {
  if (seenReported.has(pairId)) return false
  seenReported.add(pairId)
  return true
}

/** The report didn't reach the server: let a later sighting try again. */
export function releaseWorkflowSuggestionSeen(pairId: string): void {
  seenReported.delete(pairId)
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
  const fromHistory = metadata?.workflowSuggestion
  // Only the server writes "open", and an answer is final: history that has
  // moved past a recorded "open" (answered on another device) wins.
  const answeredElsewhere =
    recorded?.status === "open" &&
    !!fromHistory &&
    fromHistory.status !== "open"
  if (recorded && !answeredElsewhere) return recorded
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
  setSuggestions((state) => {
    state[pairId] = suggestion
  })
  rememberAnswer(pairId, suggestion.status)
  queryClient?.setQueriesData<unknown>(
    { queryKey: ["conversations"] },
    (data: unknown) => patchConversationPages(data, pairId, suggestion)
  )
}

/** Forget every recorded suggestion (sign-out, tests). */
export function clearWorkflowSuggestions(): void {
  setSuggestions(reconcile({}))
  setAsked(reconcile({}))
  seenReported.clear()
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
