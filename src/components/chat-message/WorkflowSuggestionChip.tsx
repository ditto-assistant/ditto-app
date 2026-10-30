import { useQueryClient } from "@tanstack/solid-query"
import {
  type Component,
  createEffect,
  createSignal,
  createUniqueId,
  Match,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import {
  INLINE_SUGGESTIONS_UNAVAILABLE_CODE,
  setWorkflowSuggestionStatus,
  type WorkflowSuggestion,
  type WorkflowSuggestionAnswer,
} from "@/api/workflowSuggestions"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Loader2, MoreHorizontal } from "@/components/shell/AppIcons"
import {
  FLAG_WORKFLOW_FROM_CHAT,
  FLAG_WORKFLOW_INLINE_SUGGESTIONS,
} from "@/api/features"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { msg, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { cn } from "@/lib/utils"
import { whenSeen } from "@/lib/whenSeen"
import { trackWorkflow } from "@/lib/workflowEvents"
import {
  applyWorkflowSuggestion,
  claimWorkflowSuggestionSeen,
  markWorkflowSuggestionAsked,
  releaseWorkflowSuggestionSeen,
} from "@/lib/workflowSuggestions"
import { getErrorCode } from "@/types/errors"
import {
  ActionRow,
  cardBox,
  helperText,
  PrimaryAction,
  SecondaryAction,
  secondaryActionClass,
} from "@/components/workflows/WorkflowActions"
import { SaveAsWorkflowButton } from "./SaveAsWorkflowButton"
import {
  type SaveAsWorkflowSource,
  useSaveAsWorkflow,
} from "./useSaveAsWorkflow"

interface WorkflowSuggestionChipProps {
  source: SaveAsWorkflowSource
  suggestion: WorkflowSuggestion
}

/**
 * The end-of-turn offer under a long assistant reply: "Want to do this again
 * later? Save it as a workflow." Only rendered for the viewer's own saved
 * turns (the caller gates on that). Every answer is recorded server-side and
 * the chip renders the status the server returns; once answered it settles
 * into a small "Save as workflow" in the same place.
 *
 * Opening the draft is not an answer: the offer is marked accepted only when
 * the workflow is created (the Workflows page does that), so cancelling the
 * review leaves the chip here. The chip reports itself seen once it has been
 * at least half on screen for a second, which is what lets the backend tell
 * an ignored offer from one that was never looked at.
 *
 * It names no step count: the chat's count of tool calls is not the number of
 * steps the drafted workflow ends up with, and the two disagreeing reads as a
 * mistake.
 */
export const WorkflowSuggestionChip: Component<WorkflowSuggestionChipProps> = (
  props
) => {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const saveAsWorkflow = useSaveAsWorkflow()
  // Behind its flag (and the one its only action needs): with either off the
  // offer is not there, whatever the pair's metadata says.
  const suggestionsOn = useFeature(FLAG_WORKFLOW_INLINE_SUGGESTIONS)
  const fromChatOn = useFeature(FLAG_WORKFLOW_FROM_CHAT)
  const enabled = () => suggestionsOn() && fromChatOn()
  const [answering, setAnswering] = createSignal<WorkflowSuggestionAnswer>()
  // Muted from this row, this session: the chip settles into a one-line
  // receipt instead of vanishing without a trace. A pair that loads already
  // muted shows nothing.
  const [mutedHere, setMutedHere] = createSignal(false)
  const muteHelpId = createUniqueId()
  let disposed = false
  onCleanup(() => {
    disposed = true
  })

  const busy = () => !!answering() || saveAsWorkflow.working()

  const answer = async (
    status: WorkflowSuggestionAnswer,
    { quiet = false } = {}
  ): Promise<boolean> => {
    const uid = user()?.uid
    if (!uid || (!quiet && busy())) return false
    if (!quiet) setAnswering(status)
    try {
      const res = await setWorkflowSuggestionStatus(
        uid,
        props.source.pairId,
        status
      )
      if (user()?.uid !== uid) return false
      if (res.err) {
        if (!quiet)
          notifyError(res.err, t, {
            operation: t(msg("Couldn't update this suggestion")),
            where: t(msg("Chat › Workflow suggestion")),
          })
        return false
      }
      applyWorkflowSuggestion(queryClient, res.ok)
      return res.ok.suggestion.status === status
    } finally {
      if (!disposed && !quiet) setAnswering(undefined)
    }
  }

  const save = () => {
    if (busy()) return
    void saveAsWorkflow.save({ ...props.source, entry: "chip" })
  }

  // Seen: half of the chip on screen for a second, in a visible tab. Reported
  // once per chip; a failed report is let go so a later sighting can retry.
  const [card, setCard] = createSignal<HTMLElement>()
  const reportSeen = async (pairId: string) => {
    const uid = user()?.uid
    if (!uid || !claimWorkflowSuggestionSeen(pairId)) return
    trackWorkflow({ action: "chip_seen" })
    const res = await setWorkflowSuggestionStatus(uid, pairId, "seen")
    if (
      res.err &&
      getErrorCode(res.err) !== INLINE_SUGGESTIONS_UNAVAILABLE_CODE
    )
      releaseWorkflowSuggestionSeen(pairId)
  }
  createEffect(
    () => ({
      el: card(),
      enabled: enabled(),
      status: props.suggestion.status,
      pairId: props.source.pairId,
    }),
    ({ el, enabled, status, pairId }) => {
      if (!el || !enabled || status !== "open") return
      // On screen now: it keeps asking even if another message is sent.
      markWorkflowSuggestionAsked(pairId)
      return whenSeen(el, () => void reportSeen(pairId))
    }
  )

  const mute = async () => {
    if (await answer("muted")) setMutedHere(true)
  }

  // One polite live region for the row's life, so what replaces the chip is
  // announced.
  return (
    <div aria-live="polite" class="w-full empty:hidden">
      <Switch>
        <Match when={!enabled()}>{null}</Match>
        <Match when={props.suggestion.status === "open"}>
          <div
            ref={setCard}
            role="group"
            aria-label={t(msg("Workflow suggestion"))}
            data-workflow-suggestion
            class={cn(
              cardBox,
              "workflow-suggestion-chip mt-1 mb-1.5 flex w-full max-w-[44rem] flex-col gap-2 text-sm text-muted-foreground animate-in fade-in duration-200 ease-out motion-reduce:animate-none"
            )}
          >
            <p class="m-0 text-pretty">
              {t(msg("Want to do this again later? Save it as a workflow."))}
            </p>
            <ActionRow>
              <PrimaryAction
                data-workflow-suggestion-save
                aria-busy={saveAsWorkflow.working() ? "true" : "false"}
                disabled={busy()}
                onClick={save}
              >
                {saveAsWorkflow.working() && (
                  <Loader2
                    size={14}
                    class="animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                )}
                {saveAsWorkflow.working()
                  ? t(msg("Drafting…"))
                  : t(msg("Save as workflow"))}
              </PrimaryAction>
              <Show
                when={!saveAsWorkflow.working()}
                fallback={
                  // Drafting takes a while: the way out replaces the answers.
                  <SecondaryAction
                    data-workflow-suggestion-cancel
                    onClick={() => saveAsWorkflow.cancel()}
                  >
                    {t(msg("Cancel"))}
                  </SecondaryAction>
                }
              >
                <SecondaryAction
                  aria-busy={answering() === "dismissed" ? "true" : "false"}
                  disabled={busy()}
                  onClick={() => void answer("dismissed")}
                >
                  {t(msg("Not now"))}
                </SecondaryAction>
                {/* Wide enough: said outright, with what it covers. On a
                    phone it waits in a small menu so the row stays on one
                    line. */}
                <span class="hidden items-center gap-x-1 sm:inline-flex">
                  <SecondaryAction
                    aria-busy={answering() === "muted" ? "true" : "false"}
                    aria-describedby={muteHelpId}
                    disabled={busy()}
                    onClick={() => void mute()}
                  >
                    {t(msg("Don't suggest this"))}
                  </SecondaryAction>
                  <span id={muteHelpId} class={helperText}>
                    {t(msg("for tasks like this one"))}
                  </span>
                </span>
                <DropdownMenu placement="bottom-end">
                  <DropdownMenuTrigger
                    class={cn(secondaryActionClass, "min-w-11 px-0 sm:hidden")}
                    aria-label={t(msg("More options"))}
                    disabled={busy()}
                  >
                    <MoreHorizontal size={16} aria-hidden="true" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent class="w-56">
                    <DropdownMenuItem
                      class="flex-col items-start gap-0"
                      onSelect={() => void mute()}
                    >
                      <span>{t(msg("Don't suggest this"))}</span>
                      <span class={helperText}>
                        {t(msg("for tasks like this one"))}
                      </span>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </Show>
            </ActionRow>
          </div>
        </Match>
        {/* Answered: the offer is gone, but saving stays right here under
            the reply (the Details row at its top has no second button). */}
        <Match when={props.suggestion.status !== "open"}>
          <ActionRow
            data-workflow-suggestion-answered
            class="mt-0.5 mb-1 gap-x-3 text-sm text-muted-foreground animate-in fade-in duration-200 ease-out motion-reduce:animate-none"
          >
            <Show when={props.suggestion.status === "muted" && mutedHere()}>
              <p data-workflow-suggestion-receipt class="m-0">
                {t(msg("Won't suggest tasks like this one again."))}
              </p>
            </Show>
            <SaveAsWorkflowButton
              sessionId={props.source.sessionId}
              pairId={props.source.pairId}
              suggested={props.suggestion.status !== "accepted"}
              entry="chip"
            />
          </ActionRow>
        </Match>
      </Switch>
    </div>
  )
}
