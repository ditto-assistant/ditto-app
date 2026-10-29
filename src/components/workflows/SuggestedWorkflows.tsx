import { Loader2 } from "@/components/shell/AppIcons"
import {
  type Accessor,
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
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
import { useAuth } from "@/hooks/useAuth"
import { useWorkflowRecommendations } from "@/hooks/useWorkflowRecommendations"
import { msg, T, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { type RecommendationEntry, trackWorkflow } from "@/lib/workflowEvents"
import { getErrorStatus } from "@/types/errors"
import { z } from "zod"
import { toast } from "@/lib/toast"
import {
  cadenceLine,
  evidenceLine,
  shortDate,
} from "@/lib/workflowRecommendations"
import {
  ActionRow,
  PrimaryAction,
  SecondaryAction,
  sectionHeading,
  TextAction,
} from "./WorkflowActions"
import { DRAFT_TIMEOUT_MS, type PendingWorkflowDraft } from "./workflowDraft"

/** Shown before "Show more". */
export const SUGGESTIONS_SHOWN = 3
/** How long "Don't suggest this" can be taken back before it is sent. */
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
  /** The suggestion the starter prompt led to: a draft of it started there. */
  starterId?: Accessor<string | null>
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
 * Review drafts the workflow from the suggestion and opens the same review
 * editor as "Save as workflow". Opening the draft doesn't use the suggestion
 * up: it is marked accepted only when the workflow is created (the Workflows
 * page does that), so cancelling the review leaves it here. Drafting can be
 * cancelled, and has a bounded wait with a plain message. "Don't suggest
 * this" hides it in place with a one-line receipt and Undo; the answer is
 * sent when the Undo window closes (or the page is left), so Undo never needs
 * a round trip.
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
  // The draft in flight, and why it was given up on (if it was).
  let inFlight:
    | { abort: AbortController; stopped?: "cancelled" | "timeout" }
    | undefined
  const cancelDraft = () => {
    if (!inFlight || inFlight.stopped) return
    inFlight.stopped = "cancelled"
    inFlight.abort.abort()
  }

  const visible = createMemo(() => recs.recommendations())
  const shown = createMemo(() =>
    expanded() ? visible() : visible().slice(0, SUGGESTIONS_SHOWN)
  )
  const more = () => visible().length - SUGGESTIONS_SHOWN

  const operation = () => t(msg("Couldn't draft this workflow"))
  const where = () => t(msg("Workflows › Suggested for you"))

  const answer = (uid: string, id: string, status: "muted") => {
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
    const entry: RecommendationEntry =
      props.starterId?.() === rec.id ? "starter" : "recommendation"
    const attempt: NonNullable<typeof inFlight> = {
      abort: new AbortController(),
    }
    inFlight = attempt
    const timer = setTimeout(() => {
      attempt.stopped ??= "timeout"
      attempt.abort.abort()
    }, DRAFT_TIMEOUT_MS)
    // Cancel and the timeout end the wait at once, whatever the request does.
    const stopped = new Promise<"stopped">((resolve) =>
      attempt.abort.signal.addEventListener("abort", () => resolve("stopped"), {
        once: true,
      })
    )
    const gaveUp = () => {
      trackWorkflow({
        action: "draft_failed",
        entry,
        reason: attempt.stopped ?? "cancelled",
      })
      if (attempt.stopped === "timeout" && !disposed)
        toast.error(t(msg("Drafting took too long")), {
          description: t(
            msg(
              "Drafting took too long and was stopped. Nothing was saved. Try again."
            )
          ),
        })
    }
    setDrafting(rec.id)
    trackWorkflow({ action: "draft_started", entry })
    try {
      const res = await Promise.race([
        draftWorkflowFromRecommendation(uid, rec.id, {
          entry,
          signal: attempt.abort.signal,
        }),
        stopped,
      ])
      if (res === "stopped" || attempt.stopped) return gaveUp()
      // Left the page or switched accounts while drafting: leave it open.
      if (disposed || user()?.uid !== uid) return
      if (res.err) {
        trackWorkflow({ action: "draft_failed", entry, reason: "error" })
        notifyError(res.err, t, { operation: operation(), where: where() })
        return
      }
      if (!res.ok.steps.length) {
        trackWorkflow({ action: "draft_failed", entry, reason: "empty" })
        notifyError(new Error("recommendation draft: empty draft"), t, {
          operation: operation(),
          where: where(),
        })
        return
      }
      // The suggestion stays open: it is accepted when the workflow is
      // created, not when its draft is opened.
      props.onDraft(
        pendingDraftFromSynthesis(res.ok, rec.title, rec.suggestedSchedule, {
          entry,
          recommendationId: rec.id,
        })
      )
    } catch (err) {
      if (attempt.stopped) return gaveUp()
      trackWorkflow({ action: "draft_failed", entry, reason: "error" })
      if (!disposed)
        notifyError(err, t, { operation: operation(), where: where() })
    } finally {
      clearTimeout(timer)
      if (inFlight === attempt) inFlight = undefined
      if (!disposed) setDrafting(null)
    }
  }

  // Who pressed "Not interested" on each hidden suggestion.
  const hiddenBy = new Map<string, string>()
  const commitDismiss = (uid: string, id: string) => {
    const timers = new Map(hidden())
    timers.delete(id)
    setHidden(timers)
    hiddenBy.delete(id)
    // "Not interested" promises it won't come back: muted, which the backend
    // never reopens (dismissed would let it return).
    answer(uid, id, "muted")
  }

  const notInterested = (rec: WorkflowRecommendation) => {
    const uid = user()?.uid
    if (!uid || hidden().has(rec.id)) return
    const timer = window.setTimeout(() => commitDismiss(uid, rec.id), UNDO_MS)
    hiddenBy.set(rec.id, uid)
    setHidden(new Map(hidden()).set(rec.id, timer))
  }

  const undo = (id: string) => {
    const timer = hidden().get(id)
    if (timer === undefined) return
    window.clearTimeout(timer)
    const timers = new Map(hidden())
    timers.delete(id)
    setHidden(timers)
    hiddenBy.delete(id)
  }

  // Leaving the page ends the Undo window: send what was decided.
  onCleanup(() => {
    disposed = true
    cancelDraft()
    for (const [id, timer] of hidden()) {
      window.clearTimeout(timer)
      // Sent as the account that decided, which may no longer be signed in.
      const uid = hiddenBy.get(id)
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

  return (
    <Show when={visible().length > 0}>
      <section
        class="workflow-suggestions"
        aria-labelledby="workflow-suggestions-title"
      >
        <h2 id="workflow-suggestions-title" class={sectionHeading}>
          <T>Suggested for you</T>
        </h2>
        <ul class="workflow-suggestions-list">
          <For each={shown()}>
            {(rec) => {
              onCleanup(() => rows.delete(rec.id))
              return (
                <li
                  ref={(el) => {
                    rows.set(rec.id, el)
                  }}
                  tabindex={-1}
                  class={[
                    "workflow-suggestion",
                    { "is-marked": marked() === rec.id },
                  ]}
                  data-recommendation-id={rec.id}
                >
                  <Show
                    when={!hidden().has(rec.id)}
                    fallback={
                      <p class="workflow-suggestion-receipt" role="status">
                        <span>
                          <T>Won't suggest tasks like this one again.</T>
                        </span>
                        <TextAction onClick={() => undo(rec.id)}>
                          <T>Undo</T>
                        </TextAction>
                      </p>
                    }
                  >
                    <Suggestion
                      rec={rec}
                      drafting={drafting() === rec.id}
                      busy={drafting() !== null}
                      onCreate={() => void create(rec)}
                      onCancelDraft={cancelDraft}
                      onNotInterested={() => notInterested(rec)}
                      onOpenChat={props.onOpenChat}
                    />
                  </Show>
                </li>
              )
            }}
          </For>
        </ul>
        <Show when={more() > 0}>
          <ActionRow>
            <TextAction
              disclosure
              open={expanded()}
              aria-expanded={expanded() ? "true" : "false"}
              onClick={() => setExpanded(!expanded())}
            >
              <Show when={expanded()} fallback={<T>Show more</T>}>
                <T>Show fewer</T>
              </Show>
            </TextAction>
          </ActionRow>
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
  onCancelDraft: () => void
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
            <TextAction
              disclosure
              open={open()}
              aria-expanded={open() ? "true" : "false"}
              aria-controls={chatsId()}
              onClick={() => setOpen(!open())}
            >
              <Show when={open()} fallback={<T>Show chats</T>}>
                <T>Hide chats</T>
              </Show>
            </TextAction>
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
      {/* Primary first, then the way to decline. */}
      <ActionRow class="workflow-suggestion-actions">
        <PrimaryAction
          disabled={props.busy}
          aria-busy={props.drafting ? "true" : "false"}
          onClick={() => props.onCreate()}
        >
          <Show when={props.drafting} fallback={<T>Review</T>}>
            <Loader2
              size={14}
              class="animate-spin motion-reduce:animate-none"
              aria-hidden="true"
            />
            <T>Drafting…</T>
          </Show>
        </PrimaryAction>
        <Show
          when={!props.drafting}
          fallback={
            // Drafting takes a while: the way out replaces the answer.
            <SecondaryAction onClick={() => props.onCancelDraft()}>
              <T>Cancel</T>
            </SecondaryAction>
          }
        >
          <SecondaryAction
            disabled={props.busy}
            title={t(msg("Stops suggestions for tasks like this one"))}
            onClick={() => props.onNotInterested()}
          >
            <T>Don't suggest this</T>
          </SecondaryAction>
        </Show>
      </ActionRow>
    </div>
  )
}

/**
 * The chat a suggestion came from still exists: the turn it was found in can
 * still be read. Asked of the read that is scoped to the person's own turns
 * (whichever of their graphs holds it), and never from the browser's cache,
 * so a turn deleted since is seen as gone.
 */
async function chatStillExists(uid: string, pairId: string): Promise<boolean> {
  const res = await fetchDittoAPI(
    `/api/v2/users/${encodeURIComponent(uid)}/conversations/${encodeURIComponent(pairId)}`,
    z.unknown(),
    { cache: "no-store" }
  )
  // Only a clear "not found" counts as deleted; anything else opens the chat.
  return !(res.err && getErrorStatus(res.err) === 404)
}

const Occurrence: Component<{
  occurrence: RecommendationOccurrence
  onOpenChat: (sessionId: string) => void
}> = (props) => {
  const t = useT()
  const { user } = useAuth()
  // The chat was deleted since the suggestion was made: say so in place of a
  // link that would open an empty chat.
  const [deleted, setDeleted] = createSignal(false)
  const [checking, setChecking] = createSignal(false)
  const title = () => props.occurrence.title || t(msg("Untitled chat"))
  const kind = () =>
    props.occurrence.sourceKind === "imported"
      ? t(msg("Imported"))
      : props.occurrence.sourceKind === "document"
        ? t(msg("Document"))
        : ""
  const open = async (sessionId: string) => {
    const uid = user()?.uid
    const pairId = props.occurrence.pairId
    if (!uid || !pairId) return props.onOpenChat(sessionId)
    if (checking()) return
    setChecking(true)
    try {
      if (await chatStillExists(uid, pairId)) props.onOpenChat(sessionId)
      else setDeleted(true)
    } catch {
      props.onOpenChat(sessionId)
    } finally {
      setChecking(false)
    }
  }
  const line = () => (
    <>
      <time datetime={props.occurrence.at}>
        {shortDate(props.occurrence.at)}
      </time>
      <span class="workflow-suggestion-chat-title">{title()}</span>
      <Show
        when={deleted()}
        fallback={
          <Show when={kind()}>
            <span class="workflow-suggestion-chat-kind">{kind()}</span>
          </Show>
        }
      >
        <span class="workflow-suggestion-chat-kind" data-chat-deleted>
          <T>This chat was deleted</T>
        </span>
      </Show>
    </>
  )
  return (
    <li>
      <Show
        when={!deleted() && props.occurrence.sessionId}
        fallback={
          <span class="workflow-suggestion-chat" role="status">
            {line()}
          </span>
        }
      >
        {(sessionId) => (
          <button
            type="button"
            class="workflow-suggestion-chat"
            aria-busy={checking() ? "true" : "false"}
            onClick={() => void open(sessionId())}
          >
            {line()}
          </button>
        )}
      </Show>
    </li>
  )
}
