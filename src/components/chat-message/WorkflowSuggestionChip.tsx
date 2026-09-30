import { useQueryClient } from "@tanstack/solid-query"
import {
  type Component,
  createSignal,
  Match,
  onCleanup,
  Show,
  Switch,
} from "solid-js"
import {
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
import { Loader2, MoreHorizontal } from "@/components/v2/V2AppIcons"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { cn } from "@/lib/utils"
import { applyWorkflowSuggestion } from "@/lib/workflowSuggestions"
import { SaveAsWorkflowButton } from "./SaveAsWorkflowButton"
import {
  type SaveAsWorkflowSource,
  useSaveAsWorkflow,
} from "./useSaveAsWorkflow"

interface WorkflowSuggestionChipProps {
  source: SaveAsWorkflowSource
  suggestion: WorkflowSuggestion
}

const actionClass =
  "inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-md px-3 text-sm font-medium whitespace-nowrap transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:cursor-default md:min-h-9"
const quietClass = cn(
  actionClass,
  "text-muted-foreground hover:bg-muted/40 hover:text-foreground disabled:opacity-60 disabled:hover:bg-transparent"
)

/**
 * The end-of-turn offer under a long assistant reply: "Want to do this again
 * later? Save it as a workflow." Only rendered for the viewer's own saved
 * turns (the caller gates on that). Every answer is recorded server-side and
 * the chip renders the status the server returns; once answered it settles
 * into a small "Save as workflow" in the same place.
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
  const [answering, setAnswering] = createSignal<WorkflowSuggestionAnswer>()
  // Muted from this row, this session: the chip settles into a one-line
  // receipt instead of vanishing without a trace. A pair that loads already
  // muted shows nothing.
  const [mutedHere, setMutedHere] = createSignal(false)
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

  const save = async () => {
    if (busy()) return
    const opened = await saveAsWorkflow.save(props.source)
    // The editor has the draft: record the answer alongside. A failed record
    // leaves the offer open, which is what the server still says.
    if (opened) void answer("accepted", { quiet: true })
  }

  const mute = async () => {
    if (await answer("muted")) setMutedHere(true)
  }

  // One polite live region for the row's life, so what replaces the chip is
  // announced.
  return (
    <div aria-live="polite" class="w-full empty:hidden">
      <Switch>
        <Match when={props.suggestion.status === "open"}>
          <div
            role="group"
            aria-label={t(msg("Workflow suggestion"))}
            data-workflow-suggestion
            class="workflow-suggestion-chip mt-1 mb-1.5 flex w-full max-w-[44rem] flex-col gap-1.5 rounded-lg border border-border/70 px-3 pt-2.5 pb-1.5 text-sm text-muted-foreground animate-in fade-in duration-200 ease-out motion-reduce:animate-none"
          >
            <p class="m-0 text-pretty">
              {t(msg("Want to do this again later? Save it as a workflow."))}
            </p>
            <div class="flex items-center gap-1">
              {/* The one primary: filled, but small and quiet in tone. */}
              <button
                type="button"
                data-workflow-suggestion-save
                class={cn(
                  actionClass,
                  "bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-80"
                )}
                aria-busy={saveAsWorkflow.working()}
                disabled={busy()}
                onClick={() => void save()}
              >
                {saveAsWorkflow.working() && (
                  <Loader2
                    size={14}
                    class="animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                )}
                {saveAsWorkflow.working()
                  ? t(msg("Drafting your workflow…"))
                  : t(msg("Save as workflow"))}
              </button>
              <button
                type="button"
                class={cn(quietClass, "px-2")}
                aria-busy={answering() === "dismissed"}
                disabled={busy()}
                onClick={() => void answer("dismissed")}
              >
                {t(msg("Not now"))}
              </button>
              {/* Wide enough: said outright. On a phone it waits in a small
                  menu so the row stays on one line. */}
              <button
                type="button"
                class={cn(quietClass, "hidden px-2 sm:inline-flex")}
                aria-busy={answering() === "muted"}
                disabled={busy()}
                onClick={() => void mute()}
              >
                {t(msg("Don't suggest this"))}
              </button>
              <DropdownMenu placement="bottom-end">
                <DropdownMenuTrigger
                  class={cn(quietClass, "sm:hidden")}
                  aria-label={t(msg("More options"))}
                  disabled={busy()}
                >
                  <MoreHorizontal size={16} aria-hidden="true" />
                </DropdownMenuTrigger>
                <DropdownMenuContent class="w-52">
                  <DropdownMenuItem onSelect={() => void mute()}>
                    {t(msg("Don't suggest this"))}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </Match>
        {/* Answered: the offer is gone, but saving stays right here under
            the reply (the Details row at its top has no second button). */}
        <Match when={props.suggestion.status !== "open"}>
          <div
            data-workflow-suggestion-answered
            class="mt-0.5 mb-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground animate-in fade-in duration-200 ease-out motion-reduce:animate-none"
          >
            <Show when={props.suggestion.status === "muted" && mutedHere()}>
              <p data-workflow-suggestion-receipt class="m-0">
                {t(msg("Won't suggest this again."))}
              </p>
            </Show>
            <div class="-ml-2">
              <SaveAsWorkflowButton
                sessionId={props.source.sessionId}
                pairId={props.source.pairId}
              />
            </div>
          </div>
        </Match>
      </Switch>
    </div>
  )
}
