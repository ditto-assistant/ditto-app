import { useQueryClient } from "@tanstack/solid-query"
import {
  type Component,
  createSignal,
  Match,
  onCleanup,
  Switch,
} from "solid-js"
import {
  setWorkflowSuggestionStatus,
  type WorkflowSuggestion,
  type WorkflowSuggestionAnswer,
} from "@/api/workflowSuggestions"
import { Loader2 } from "@/components/v2/V2AppIcons"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { cn } from "@/lib/utils"
import { applyWorkflowSuggestion } from "@/lib/workflowSuggestions"
import {
  type SaveAsWorkflowSource,
  useSaveAsWorkflow,
} from "./useSaveAsWorkflow"

interface WorkflowSuggestionChipProps {
  source: SaveAsWorkflowSource
  suggestion: WorkflowSuggestion
}

const actionClass =
  "inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-md px-3 text-sm font-medium transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:cursor-default disabled:opacity-60"

/**
 * The end-of-turn offer under a long assistant reply: "That took 14 steps.
 * Save it as a workflow so it's one click next time?" Only rendered for the
 * viewer's own saved turns (the caller gates on that). Every answer is
 * recorded server-side and the chip renders the status the server returns.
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

  // One polite live region for the row's life, so the receipt that replaces
  // the chip is announced.
  return (
    <div aria-live="polite" class="w-full empty:hidden">
      <Switch>
        <Match when={props.suggestion.status === "open"}>
          <div
            role="group"
            aria-label={t(msg("Workflow suggestion"))}
            data-workflow-suggestion
            class="workflow-suggestion-chip mt-1 mb-1.5 flex w-full max-w-[44rem] flex-col gap-1 rounded-lg border border-border/70 px-3 pt-2.5 pb-1 text-sm text-muted-foreground animate-in fade-in duration-200 ease-out motion-reduce:animate-none"
          >
            <p class="m-0 text-pretty">
              {t(
                msg(
                  "That took {{count}} steps. Save it as a workflow so it's one click next time?"
                ),
                { count: props.suggestion.stepCount }
              )}
            </p>
            <div class="-ml-2 flex flex-wrap items-center gap-x-1">
              <button
                type="button"
                data-workflow-suggestion-save
                class={cn(
                  actionClass,
                  "text-foreground hover:bg-muted/60 disabled:hover:bg-transparent"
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
                  ? t(msg("Drafting…"))
                  : t(msg("Save as workflow"))}
              </button>
              <button
                type="button"
                class={cn(
                  actionClass,
                  "hover:bg-muted/40 hover:text-foreground disabled:hover:bg-transparent"
                )}
                aria-busy={answering() === "dismissed"}
                disabled={busy()}
                onClick={() => void answer("dismissed")}
              >
                {t(msg("Not now"))}
              </button>
              <button
                type="button"
                class={cn(
                  actionClass,
                  "hover:bg-muted/40 hover:text-foreground disabled:hover:bg-transparent"
                )}
                aria-busy={answering() === "muted"}
                disabled={busy()}
                onClick={() => void mute()}
              >
                {t(msg("Don't suggest this"))}
              </button>
            </div>
          </div>
        </Match>
        <Match when={props.suggestion.status === "muted" && mutedHere()}>
          <p
            data-workflow-suggestion-receipt
            class="mt-1 mb-1.5 text-xs text-muted-foreground animate-in fade-in duration-200 ease-out motion-reduce:animate-none"
          >
            {t(msg("Won't suggest this again."))}
          </p>
        </Match>
      </Switch>
    </div>
  )
}
