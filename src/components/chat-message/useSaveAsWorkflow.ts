import { type Accessor, createSignal, onCleanup } from "solid-js"
import { toast } from "@/lib/toast"
import {
  createRecipe,
  type RecipeThreadSynthesis,
  synthesizeRecipeFromThread,
} from "@/api/recipes"
import {
  DRAFT_TIMEOUT_MS,
  type PendingWorkflowDraft,
  synthesisToWorkflowDraft,
  type WorkflowDraftOrigin,
} from "@/components/workflows/workflowDraft"
import {
  openWorkflowTarget,
  type WorkflowTarget,
} from "@/components/workflows/workflowNavigation"
import { useAuth } from "@/hooks/useAuth"
import { mainSurface } from "@/hooks/useHomeScreen"
import { msg, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { queryClient } from "@/lib/queryClient"
import { getErrorCode } from "@/types/errors"
import { type ChatWorkflowEntry, trackWorkflow } from "@/lib/workflowEvents"
import type { SaveAsWorkflowSource } from "@/lib/workflowSuggestions"

export type { SaveAsWorkflowSource } from "@/lib/workflowSuggestions"

/**
 * What to draft from: one turn (the Details-row button and the end-of-turn
 * offer), or the whole chat ("Make a workflow from this chat" in the chat's
 * menu), which also works for chats without tools and imported chats.
 * `entry` says which of them it was, for the draft and created events.
 */
export type SaveAsWorkflowRequest =
  | (SaveAsWorkflowSource & { entry: "chip" | "details_row" })
  | { sessionId: string; wholeChat: true }

/**
 * A compiled draft as the Workflows editor takes it: the same hand-over for
 * "Save as workflow" and a suggested workflow's Create.
 */
export function pendingDraftFromSynthesis(
  synthesis: RecipeThreadSynthesis,
  fallbackName: string,
  fallbackSchedule?: RecipeThreadSynthesis["suggestedSchedule"],
  origin?: WorkflowDraftOrigin
): PendingWorkflowDraft {
  return {
    draft: synthesisToWorkflowDraft(synthesis, fallbackName),
    source: synthesis.source,
    toolsNotInTrace: synthesis.toolsNotInTrace,
    suggestedSchedule: synthesis.suggestedSchedule ?? fallbackSchedule,
    origin,
  }
}

/** How long the "draft is ready" toast stays: long enough to notice later. */
const READY_TOAST_MS = 12_000
/**
 * How long to wait before asking again for a draft the backend says is still
 * being built. It answers before Cloudflare gives up on the request and keeps
 * building; the same request asked again picks that build up (FB-60).
 */
export const STILL_BUILDING_RETRY_MS = 15_000
const STILL_BUILDING = "workflow_still_building"
export { DRAFT_TIMEOUT_MS }

// Where the person is, for "did they move on while it drafted". A new chat
// turning into a saved one is the same place.
const currentPlace = () => {
  const surface = mainSurface()
  return surface === "new-chat" ? "chat" : surface
}

export interface SaveAsWorkflow {
  /** A draft is being compiled. */
  working: Accessor<boolean>
  /**
   * Compile the turn into a workflow draft and hand it over: the Workflows
   * draft is kept as a draft workflow and a notification links to it. The
   * editor opens on it if the person is still where they asked; if they moved
   * on, a toast offers to open it.
   * Resolves true once the draft is handed over; false when there is none
   * (failure already shown, cancelled, signed out, or already working).
   */
  save: (source: SaveAsWorkflowRequest) => Promise<boolean>
  /** Stop waiting for the draft in progress. Nothing is opened or kept. */
  cancel: () => void
}

/**
 * "Save as workflow": Ditto compiles what it just did in this chat into a
 * workflow draft and opens the Workflows editor on it, the same way "Describe
 * it" fills the editor. Nothing runs until the person presses Create there.
 * Shared by the Details-row button, the end-of-turn suggestion and the chat
 * menu.
 *
 * The controls that call this are only shown with the `workflow_from_chat`
 * flag on (they read it with useFeature); this hook holds no flag observer of
 * its own, because it is mounted once per sidebar row.
 *
 * Drafting takes a while (often 10–20 s): it can be cancelled, and gives up
 * after DRAFT_TIMEOUT_MS with a plain message. If the person leaves the chat
 * in the meantime (another surface, or another chat, which unmounts the turn)
 * the finished draft does not pull them away from what they are doing; it is
 * kept as a draft workflow and a toast offers to open it.
 */
export function useSaveAsWorkflow(): SaveAsWorkflow {
  const t = useT()
  const { user } = useAuth()
  const [working, setWorking] = createSignal(false)
  let disposed = false
  // The compile in flight, and why it was given up on (if it was).
  type DraftAttempt = {
    abort: AbortController
    stopped?: "cancelled" | "timeout"
  }
  let inFlight: DraftAttempt | undefined
  onCleanup(() => {
    disposed = true
  })

  const operation = () => t(msg("Couldn't draft a workflow from this chat"))
  const where = () => t(msg("Chat › Save as workflow"))

  // Every draft made from a chat is kept as a draft workflow, and the backend
  // sends a notification that links to it. Drafting takes long enough that
  // people go back to what they were doing; the notification is the way back
  // to the draft after the toast is gone, on this device or another.
  const keepDraft = async (
    uid: string,
    pending: PendingWorkflowDraft
  ): Promise<string | undefined> => {
    try {
      const res = await createRecipe(
        uid,
        {
          ...pending.draft.spec,
          status: "draft",
          ...(pending.source ? { source: pending.source } : {}),
        },
        { notifyDraft: true }
      )
      if (res.err || !res.ok) return undefined
      void queryClient.invalidateQueries({ queryKey: ["recipes"] })
      return res.ok.id
    } catch {
      return undefined
    }
  }

  // `stayed` is asked after the draft is kept, not before: keeping it is a
  // request of its own, and someone who leaves during it has moved on.
  const handOver = async (
    uid: string,
    pending: PendingWorkflowDraft,
    stayed: () => boolean
  ) => {
    const draftId = await keepDraft(uid, pending)
    if (user()?.uid !== uid) return
    // The editor continues the kept draft instead of starting a second one.
    const target: WorkflowTarget = { draft: { ...pending, draftId } }
    if (stayed()) {
      openWorkflowTarget(target)
      return
    }
    toast(t(msg("Your workflow draft is ready")), {
      description: draftId
        ? t(msg("Your draft is kept. It won't run until you create it."))
        : t(msg("It won't run until you create it.")),
      duration: READY_TOAST_MS,
      action: {
        label: t(msg("Open")),
        onClick: () => openWorkflowTarget(target),
      },
    })
  }

  const save = async (source: SaveAsWorkflowRequest): Promise<boolean> => {
    const uid = user()?.uid
    if (!uid || inFlight || working()) return false
    const entry: ChatWorkflowEntry =
      "wholeChat" in source ? "chat_menu" : source.entry
    const startedOn = currentPlace()
    const attempt: DraftAttempt = {
      abort: new AbortController(),
    }
    inFlight = attempt
    const timer = setTimeout(() => {
      attempt.stopped ??= "timeout"
      attempt.abort.abort()
    }, DRAFT_TIMEOUT_MS)
    setWorking(true)
    trackWorkflow({ action: "draft_started", entry })
    const failed = (reason: "error" | "empty") =>
      trackWorkflow({ action: "draft_failed", entry, reason })
    // Cancel and the timeout end the wait at once, whatever the request does.
    const stopped = new Promise<"stopped">((resolve) =>
      attempt.abort.signal.addEventListener("abort", () => resolve("stopped"), {
        once: true,
      })
    )
    // The last "still being built" answer, whose ref finds that build.
    let stillBuilding: unknown
    const gaveUp = () => {
      trackWorkflow({
        action: "draft_failed",
        entry,
        reason: attempt.stopped ?? "cancelled",
      })
      if (attempt.stopped === "timeout" && stillBuilding)
        notifyError(stillBuilding, t, {
          operation: t(msg("Drafting took too long")),
          where: where(),
        })
      else if (attempt.stopped === "timeout")
        toast.error(t(msg("Drafting took too long")), {
          description: t(msg("Couldn't draft a workflow — try again.")),
        })
      return false
    }
    const request =
      "wholeChat" in source
        ? { sessionId: source.sessionId, wholeChat: true, entry }
        : {
            sessionId: source.sessionId,
            anchorPairId: source.pairId,
            entry,
          }
    try {
      let res = await Promise.race([
        synthesizeRecipeFromThread(uid, request, attempt.abort.signal),
        stopped,
      ])
      // A long draft is answered as still being built: ask again until it is
      // done, cancelled or DRAFT_TIMEOUT_MS runs out.
      while (
        res !== "stopped" &&
        !attempt.stopped &&
        res.err &&
        getErrorCode(res.err) === STILL_BUILDING
      ) {
        stillBuilding = res.err
        const waited = await Promise.race([
          new Promise<"waited">((resolve) =>
            setTimeout(() => resolve("waited"), STILL_BUILDING_RETRY_MS)
          ),
          stopped,
        ])
        if (waited === "stopped") break
        res = await Promise.race([
          synthesizeRecipeFromThread(uid, request, attempt.abort.signal),
          stopped,
        ])
      }
      if (res === "stopped" || attempt.stopped) return gaveUp()
      // Signed out or switched accounts while drafting: the draft is not theirs.
      if (user()?.uid !== uid) return false
      if (res.err) {
        failed("error")
        notifyError(res.err, t, { operation: operation(), where: where() })
        return false
      }
      if (!res.ok.steps.length) {
        failed("empty")
        notifyError(new Error("synthesize-from-thread: empty draft"), t, {
          operation: operation(),
          where: where(),
        })
        return false
      }
      const origin: WorkflowDraftOrigin = {
        entry,
        // Saving from a turn with an offer answers it, on Create.
        ...("wholeChat" in source
          ? {}
          : source.entry === "chip" || source.suggested
            ? { suggestionPairId: source.pairId }
            : {}),
      }
      await handOver(
        uid,
        pendingDraftFromSynthesis(
          res.ok,
          t(msg("New workflow")),
          undefined,
          origin
        ),
        () => !disposed && currentPlace() === startedOn
      )
      return true
    } catch (err) {
      if (attempt.stopped) return gaveUp()
      failed("error")
      notifyError(err, t, { operation: operation(), where: where() })
      return false
    } finally {
      clearTimeout(timer)
      if (inFlight === attempt) inFlight = undefined
      if (!disposed) setWorking(false)
    }
  }

  const cancel = () => {
    if (!inFlight || inFlight.stopped) return
    inFlight.stopped = "cancelled"
    inFlight.abort.abort()
  }

  return { working, save, cancel }
}
