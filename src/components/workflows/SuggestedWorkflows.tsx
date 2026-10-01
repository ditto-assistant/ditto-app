import { Loader2 } from "@/components/v2/V2AppIcons"
import { ChevronDown } from "lucide-solid"
import {
  type Accessor,
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  on,
  onCleanup,
  Show,
} from "solid-js"
import {
  draftWorkflowFromRecommendation,
  type RecommendationOccurrence,
  setWorkflowRecommendationStatus,
  type WorkflowRecommendation,
} from "@/api/workflowRecommendations"
import { pendingDraftFromSynthesis } from "@/components/chat-message/useSaveAsWorkflow"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { useWorkflowRecommendations } from "@/hooks/useWorkflowRecommendations"
import { msg, T, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import {
  cadenceLine,
  evidenceLine,
  shortDate,
} from "@/lib/workflowRecommendations"
import type { PendingWorkflowDraft } from "./workflowDraft"

/** Shown before "Show more". */
export const SUGGESTIONS_SHOWN = 3
/** How long "Not interested" can be taken back before it is sent. */
export const UNDO_MS = 6_000
/** How long a suggestion opened from the starter prompt stays marked. */
const MARK_MS = 2_400

export interface SuggestedWorkflowsProps {
  /**
   * Open the review editor on a drafted workflow, exactly as "Save as
   * workflow" does. Returns once the editor is open.
   */
  onDraft: (pending: PendingWorkflowDraft) => void
  /** Open one of the chats a suggestion came from. */
  onOpenChat: (sessionId: string) => void
  /** A suggestion to bring into view (the chat home's starter prompt). */
  focusId?: Accessor<string | null>
  /** Called once the focused suggestion has been shown. */
  onFocused?: () => void
}

/**
 * "Suggested for you" above the Workflows list: tasks the person keeps asking
 * for, each with why and the evidence (the chats it came from). Pull, not
 * push: it is only ever here, it renders nothing at all when there is
 * nothing to suggest (or while loading), and answering one never moves the
 * page.
 *
 * Create drafts the workflow from the suggestion and opens the same review
 * editor as "Save as workflow"; the suggestion is marked accepted only once
 * the editor is open. "Not interested" hides it in place with a one-line
 * receipt and Undo; the answer is sent when the Undo window closes (or the
 * page is left), so Undo never needs a round trip.
 */
export const SuggestedWorkflows: Component<SuggestedWorkflowsProps> = (
  props
) => {
  const t = useT()
  const { user } = useAuth()
  const recs = useWorkflowRecommendations()

  // "Not interested", waiting out its Undo window: id → timer.
  const [hidden, setHidden] = createSignal<ReadonlyMap<string, number>>(
    new Map()
  )
  const [expanded, setExpanded] = createSignal(false)
  const [drafting, setDrafting] = createSignal<string | null>(null)
  let disposed = false

  const visible = createMemo(() => recs.recommendations())
  const shown = createMemo(() =>
    expanded() ? visible() : visible().slice(0, SUGGESTIONS_SHOWN)
  )
  const more = () => visible().length - SUGGESTIONS_SHOWN

  const operation = () => t(msg("Couldn't draft this workflow"))
  const where = () => t(msg("Workflows › Suggested for you"))

  const answer = (uid: string, id: string, status: "accepted" | "muted") => {
    recs.forget(id)
    void setWorkflowRecommendationStatus(uid, id, status).then((res) => {
      if (!res.err) return
      // Not recorded: it will come back on the next load, which is honest.
      console.warn("[workflow-recommendations] status not recorded", res.err)
      recs.refresh()
    })
  }

  const create = async (rec: WorkflowRecommendation) => {
    const uid = user()?.uid
    if (!uid || drafting()) return
    setDrafting(rec.id)
    try {
      const res = await draftWorkflowFromRecommendation(uid, rec.id)
      // Left the page or switched accounts while drafting: leave it open.
      if (disposed || user()?.uid !== uid) return
      if (res.err) {
        notifyError(res.err, t, { operation: operation(), where: where() })
        return
      }
      if (!res.ok.steps.length) {
        notifyError(new Error("recommendation draft: empty draft"), t, {
          operation: operation(),
          where: where(),
        })
        return
      }
      props.onDraft(
        pendingDraftFromSynthesis(res.ok, rec.title, rec.suggestedSchedule)
      )
      answer(uid, rec.id, "accepted")
    } catch (err) {
      if (!disposed)
        notifyError(err, t, { operation: operation(), where: where() })
    } finally {
      if (!disposed) setDrafting(null)
    }
  }

  const commitDismiss = (uid: string, id: string) => {
    const timers = new Map(hidden())
    timers.delete(id)
    setHidden(timers)
    // "Not interested" promises it won't come back: muted, which the backend
    // never reopens (dismissed would let it return).
    answer(uid, id, "muted")
  }

  const notInterested = (rec: WorkflowRecommendation) => {
    const uid = user()?.uid
    if (!uid || hidden().has(rec.id)) return
    const timer = window.setTimeout(() => commitDismiss(uid, rec.id), UNDO_MS)
    setHidden(new Map(hidden()).set(rec.id, timer))
  }

  const undo = (id: string) => {
    const timer = hidden().get(id)
    if (timer === undefined) return
    window.clearTimeout(timer)
    const timers = new Map(hidden())
    timers.delete(id)
    setHidden(timers)
  }

  // Leaving the page ends the Undo window: send what was decided.
  onCleanup(() => {
    disposed = true
    const uid = user()?.uid
    for (const [id, timer] of hidden()) {
      window.clearTimeout(timer)
      if (uid) void setWorkflowRecommendationStatus(uid, id, "muted")
      recs.forget(id)
    }
  })

  // The chat home's starter prompt asked for one suggestion: reveal it (past
  // "Show more" if need be), move focus to it, and mark it for a moment so
  // the eye lands on it. The page may still be settling in (a surface change
  // moves focus), so wait for the row to be connected before focusing.
  const rows = new Map<string, HTMLElement>()
  const [marked, setMarked] = createSignal<string | null>(null)
  let markTimer: number | undefined
  const reveal = (id: string, tries = 0) => {
    const row = rows.get(id)
    if (!row?.isConnected) {
      if (tries < 30) requestAnimationFrame(() => reveal(id, tries + 1))
      return
    }
    row.scrollIntoView?.({ block: "center" })
    row.focus({ preventScroll: true })
    setMarked(id)
    window.clearTimeout(markTimer)
    markTimer = window.setTimeout(() => setMarked(null), MARK_MS)
    props.onFocused?.()
  }
  onCleanup(() => window.clearTimeout(markTimer))
  createEffect(
    on(
      () => [props.focusId?.(), visible()] as const,
      ([id, list]) => {
        if (!id) return
        const index = list.findIndex((r) => r.id === id)
        if (index < 0) {
          // Answered elsewhere, or not loaded yet: wait for the list.
          if (recs.loaded()) props.onFocused?.()
          return
        }
        if (index >= SUGGESTIONS_SHOWN) setExpanded(true)
        // Two frames: past this render and the surface's own focus moves.
        requestAnimationFrame(() => requestAnimationFrame(() => reveal(id)))
      }
    )
  )

  return (
    <Show when={visible().length > 0}>
      <section
        class="workflow-suggestions"
        aria-labelledby="workflow-suggestions-title"
      >
        <h2 id="workflow-suggestions-title" class="workflow-suggestions-title">
          <T>Suggested for you</T>
        </h2>
        <ul class="workflow-suggestions-list">
          <For each={shown()}>
            {(rec) => (
              <li
                ref={(el) => {
                  rows.set(rec.id, el)
                  onCleanup(() => rows.delete(rec.id))
                }}
                tabIndex={-1}
                class="workflow-suggestion"
                classList={{ "is-marked": marked() === rec.id }}
                data-recommendation-id={rec.id}
              >
                <Show
                  when={!hidden().has(rec.id)}
                  fallback={
                    <p class="workflow-suggestion-receipt" role="status">
                      <span>
                        <T>Got it. Ditto won't suggest this again.</T>
                      </span>
                      <button
                        type="button"
                        class="workflow-suggestion-link"
                        onClick={() => undo(rec.id)}
                      >
                        <T>Undo</T>
                      </button>
                    </p>
                  }
                >
                  <Suggestion
                    rec={rec}
                    drafting={drafting() === rec.id}
                    busy={drafting() !== null}
                    onCreate={() => void create(rec)}
                    onNotInterested={() => notInterested(rec)}
                    onOpenChat={props.onOpenChat}
                  />
                </Show>
              </li>
            )}
          </For>
        </ul>
        <Show when={more() > 0}>
          <button
            type="button"
            class="workflow-suggestion-link workflow-suggestions-more"
            aria-expanded={expanded()}
            onClick={() => setExpanded(!expanded())}
          >
            <Show when={expanded()} fallback={<T>Show more</T>}>
              <T>Show fewer</T>
            </Show>
          </button>
        </Show>
      </section>
    </Show>
  )
}

const Suggestion: Component<{
  rec: WorkflowRecommendation
  drafting: boolean
  busy: boolean
  onCreate: () => void
  onNotInterested: () => void
  onOpenChat: (sessionId: string) => void
}> = (props) => {
  const t = useT()
  const [open, setOpen] = createSignal(false)
  const evidence = () => evidenceLine(props.rec.occurrences, t)
  const rhythm = () => cadenceLine(props.rec, t)
  const chatsId = () => `workflow-suggestion-chats-${props.rec.id}`

  return (
    <div class="workflow-suggestion-body">
      <div class="workflow-suggestion-text">
        <h3
          id={`workflow-suggestion-${props.rec.id}`}
          class="workflow-suggestion-name"
        >
          {props.rec.title}
        </h3>
        <Show when={props.rec.why || props.rec.summary}>
          <p class="workflow-suggestion-why" title={props.rec.why}>
            {props.rec.why || props.rec.summary}
          </p>
        </Show>
        <p class="workflow-suggestion-meta">
          <Show when={evidence()}>
            <span>{evidence()}</span>
          </Show>
          <Show when={rhythm()}>
            <span>{rhythm()}</span>
          </Show>
          <Show when={props.rec.occurrences.length > 0}>
            <button
              type="button"
              class="workflow-suggestion-link"
              aria-expanded={open()}
              aria-controls={chatsId()}
              onClick={() => setOpen(!open())}
            >
              <T>See chats</T>
              <ChevronDown
                size={13}
                aria-hidden="true"
                class="workflow-suggestion-chevron"
                classList={{ "is-open": open() }}
              />
            </button>
          </Show>
        </p>
        <Show when={open()}>
          <ul id={chatsId()} class="workflow-suggestion-chats">
            <For each={props.rec.occurrences}>
              {(occurrence) => (
                <Occurrence
                  occurrence={occurrence}
                  onOpenChat={props.onOpenChat}
                />
              )}
            </For>
          </ul>
        </Show>
      </div>
      <div class="workflow-suggestion-actions">
        <Button
          size="sm"
          variant="ghost"
          class="workflow-suggestion-dismiss"
          disabled={props.drafting}
          onClick={() => props.onNotInterested()}
        >
          <T>Not interested</T>
        </Button>
        <Button
          size="sm"
          variant="outline"
          class="dark:border-border"
          disabled={props.busy}
          aria-busy={props.drafting}
          onClick={() => props.onCreate()}
        >
          <Show when={props.drafting} fallback={<T>Create</T>}>
            <Loader2
              size={14}
              class="animate-spin motion-reduce:animate-none"
              aria-hidden="true"
            />
            <T>Drafting…</T>
          </Show>
        </Button>
      </div>
    </div>
  )
}

const Occurrence: Component<{
  occurrence: RecommendationOccurrence
  onOpenChat: (sessionId: string) => void
}> = (props) => {
  const t = useT()
  const title = () => props.occurrence.title || t(msg("Untitled chat"))
  const kind = () =>
    props.occurrence.sourceKind === "imported"
      ? t(msg("Imported"))
      : props.occurrence.sourceKind === "document"
        ? t(msg("Document"))
        : ""
  const line = () => (
    <>
      <time dateTime={props.occurrence.at}>
        {shortDate(props.occurrence.at)}
      </time>
      <span class="workflow-suggestion-chat-title">{title()}</span>
      <Show when={kind()}>
        <span class="workflow-suggestion-chat-kind">{kind()}</span>
      </Show>
    </>
  )
  return (
    <li>
      <Show
        when={props.occurrence.sessionId}
        fallback={<span class="workflow-suggestion-chat">{line()}</span>}
      >
        {(sessionId) => (
          <button
            type="button"
            class="workflow-suggestion-chat"
            onClick={() => props.onOpenChat(sessionId())}
          >
            {line()}
          </button>
        )}
      </Show>
    </li>
  )
}
