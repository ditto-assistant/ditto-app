import { useCreditCost } from "@/hooks/usePlanCost"
import {
  ArrowLeft,
  ChevronRight,
  Pencil,
  Play as Run,
  Trash2,
} from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
  untrack,
} from "solid-js"
import type { Automation } from "@/api/automations"
import { Button } from "@/components/ui/button"
import {
  useAutomationRuns,
  useRunAutomationNow,
  useSetAutomationEnabled,
} from "@/hooks/useAutomations"
import { msg, T, useT, Var } from "@/i18n"
import { latestQueryData } from "@/lib/queryData"
import { holdFocusWhileDropped } from "@/lib/restoreFocusIfDropped"
import { AutomationForm } from "./AutomationForm"
import { EventTriggersPanel } from "./EventTriggersPanel"
import { fmtDateTime, fmtShortDateTime, StatusBadge } from "./automationsShared"
import { triggerLabel } from "@/components/recipes/recipeLabels"
import {
  type RunSortOrder,
  sortRuns,
} from "@/components/recipes/runPresentation"
import { RunHistorySort } from "@/components/workflows/RunHistorySort"
import { AutomationSettings, CompletedBanner } from "./AutomationSettings"
import { WorkflowAttentionBanner } from "@/components/workflows/WorkflowAttentionBadges"
import {
  attentionFor,
  waitsForCreator,
} from "@/components/workflows/workflowAttention"
import {
  isCompletedByLimit,
  isOneTimeDone,
} from "@/components/workflows/runBudget"

/**
 * AutomationDetail exposes every aspect of one automation: its full
 * configuration and control settings (transparent/ownable), lifecycle actions
 * (run now / pause / resume / delete — controllable), and its run history
 * (observable), each run drilling into AutomationRunDetail.
 */
export const AutomationDetail: Component<{
  automation: Automation
  onBack: () => void
  onSelectRun: (runId: string) => void
  // As RecipeDetail's: the run history's order, kept while a run is open.
  initialRunOrder?: RunSortOrder
  onRunOrderChange?: (order: RunSortOrder) => void
  // Asks first, then deletes.
  onDelete: () => void
  writable: boolean
  // Open the workflow editor for this workflow. When given, the pencil goes
  // there, the same place "Configure" in the list goes, instead of to the
  // schedule form here.
  onEdit?: () => void
  // The editor opened over this page, or closed back to it.
  onPageChange?: () => void
}> = (props) => {
  const t = useT()
  const fmtCost = useCreditCost()
  // Falls back to the workflow the page was opened with, for a memo that runs
  // before the selection behind `props.automation` is applied (DITTO-5361; see
  // RecipeDetail).
  const openedWith = untrack(() => props.automation)
  const a = (): Automation =>
    (props.automation as Automation | null | undefined) ?? openedWith
  const runs = useAutomationRuns(() => a().id)
  // Newest first unless the person picks another order. The list shows when
  // each run was queued, so that is what it sorts by.
  // The pick belongs to one workflow: this page can stay for the next one.
  const [pickedOrder, setPickedOrder] = createSignal<{
    id: string
    order: RunSortOrder
  }>()
  const runOrder = (): RunSortOrder => {
    const picked = pickedOrder()
    return picked?.id === a().id
      ? picked.order
      : (props.initialRunOrder ?? "newest")
  }
  const pickRunOrder = (order: RunSortOrder) => {
    setPickedOrder({ id: a().id, order })
    props.onRunOrderChange?.(order)
  }
  // Check isPending before reading data: a cold or re-keyed query read here
  // would suspend the whole page, not just the run history below.
  const sortedRuns = createMemo(() =>
    sortRuns(latestQueryData(runs)?.runs ?? [], runOrder(), (r) => r.createdAt)
  )
  const setEnabled = useSetAutomationEnabled()
  const runNow = useRunAutomationNow()
  // `isPending` turns true a moment after the press: too late for the second
  // click of a double-click, which would start another run.
  let runStarting = false
  const startRun = () => {
    if (runStarting) return
    runStarting = true
    void runNow
      .mutate(a().id)
      // Land on the live run; its view follows a multi-step workflow's
      // dispatch to the run doing the work.
      .then(
        (run) => props.onSelectRun(run.id),
        () => undefined
      )
      .finally(() => {
        runStarting = false
      })
  }
  const [editing, setEditing] = createSignal(false)
  // The page and its editor swap in place, so each starts at its top.
  createEffect(editing, (_, previous) => {
    if (previous !== undefined) props.onPageChange?.()
  })
  // Closing the editor removes the button that was pressed. Focus goes back to
  // Edit, which mounts again with this page, instead of falling to <body>.
  let editButton: HTMLButtonElement | undefined
  let releaseFocus: (() => void) | undefined
  onCleanup(() => releaseFocus?.())
  const stopEdit = () => {
    setEditing(false)
    releaseFocus?.()
    releaseFocus = holdFocusWhileDropped(() => editButton, {
      preventScroll: true,
    })
  }

  // The server lets only its creator change or start a workflow. While they
  // aren't active, everybody else can just look at it.
  const writable = () => props.writable && !waitsForCreator(a())

  createEffect(writable, (canWrite) => {
    if (!canWrite) setEditing(false)
  })

  // A one-time automation fires a single occurrence, so pause/resume is
  // meaningless (there is no recurring schedule to suspend) — hide it and let
  // Delete be the way to cancel a not-yet-fired one-shot.
  const isOnce = () => a().triggerType === "once"
  const isEvent = () => a().triggerType === "event"
  const completedByLimit = () => isCompletedByLimit(a())
  const finalRunId = () =>
    a().finalRunId ||
    sortRuns(latestQueryData(runs)?.runs ?? [], "newest", (r) => r.createdAt)[0]
      ?.id ||
    ""

  return (
    <Show
      when={!editing()}
      fallback={<AutomationForm automation={a()} onDone={stopEdit} />}
    >
      <div class="flex flex-col gap-4">
        <button
          type="button"
          class="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          onClick={props.onBack}
        >
          <ArrowLeft size={14} /> <T>Back to workflows</T>
        </button>

        {/* On a phone the actions sit under the title, so a long name wraps
          (up to two lines) instead of being cut off beside Run now. */}
        <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div class="min-w-0">
            <div class="flex items-start gap-2">
              <h3 class="line-clamp-2 text-lg font-semibold break-words text-pretty">
                {a().name}
              </h3>
              <Show when={completedByLimit()}>
                <span class="mt-1 shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                  <T>Completed</T>
                </span>
              </Show>
              <Show
                when={!completedByLimit() && !a().enabled && !attentionFor(a())}
              >
                <span class="mt-1 shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                  <Show when={isOneTimeDone(a())} fallback={<T>paused</T>}>
                    <T>Finished</T>
                  </Show>
                </span>
              </Show>
            </div>
            <Show when={a().description}>
              <p class="text-sm text-muted-foreground">{a().description}</p>
            </Show>
          </div>
          <Show when={writable()}>
            <div class="flex shrink-0 gap-1">
              <Button
                size="sm"
                title={t(msg("Run now"))}
                disabled={runNow.isPending}
                onClick={startRun}
              >
                <Run size={15} /> <T>Run now</T>
              </Button>
              <Button
                ref={(el: HTMLButtonElement) => {
                  editButton = el
                }}
                size="sm"
                variant="ghost"
                title={t(msg("Edit"))}
                aria-label={t(msg("Edit workflow"))}
                onClick={() =>
                  props.onEdit ? props.onEdit() : setEditing(true)
                }
              >
                <Pencil size={15} />
              </Button>
              <Show when={!isOnce() && !completedByLimit()}>
                {/* In words: as an icon, Resume was the play icon again,
                    right beside Run now. */}
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={
                    a().enabled
                      ? t(msg("Pause workflow"))
                      : t(msg("Resume workflow"))
                  }
                  onKeyDown={(event) => {
                    // A held Enter would undo the change once the label flips.
                    if (event.key === "Enter" && event.repeat) {
                      event.preventDefault()
                    }
                  }}
                  onClick={() =>
                    setEnabled.mutate({ id: a().id, enabled: !a().enabled })
                  }
                >
                  <Show when={a().enabled} fallback={<T>Resume</T>}>
                    <T>Pause</T>
                  </Show>
                </Button>
              </Show>
              <Button
                size="sm"
                variant="ghost"
                title={t(msg("Delete"))}
                aria-label={t(msg("Delete workflow"))}
                onClick={() => props.onDelete()}
              >
                <Trash2 size={15} class="text-destructive" />
              </Button>
            </div>
          </Show>
        </div>

        {/* Completed-by-limit state with direct link to the final run. */}
        <CompletedBanner
          automation={a()}
          finalRunId={finalRunId()}
          onSelectRun={props.onSelectRun}
        />

        {/* Why it needs you — a system pause, a failing streak, an empty
            balance — with the error and the one action that fixes it. */}
        <WorkflowAttentionBanner
          automation={a()}
          onResume={
            writable() && !completedByLimit()
              ? () => setEnabled.mutate({ id: a().id, enabled: true })
              : undefined
          }
        />

        {/* Goal / script body */}
        <Show when={a().executionMode === "agentic" ? a().goal : a().script}>
          <pre class="max-h-40 overflow-auto whitespace-pre-wrap rounded-md border border-border bg-muted/40 p-3 text-sm">
            {a().executionMode === "agentic" ? a().goal : a().script}
          </pre>
        </Show>

        <AutomationSettings automation={a()} />

        {/* Event / webhook triggers (for event-triggered workflows) */}
        <Show when={isEvent()}>
          <EventTriggersPanel
            automation={a()}
            writable={writable()}
            onSelectRun={props.onSelectRun}
          />
        </Show>

        {/* Run history */}
        <section>
          <div class="mb-1 flex items-center justify-between gap-3">
            <h4 class="text-sm font-medium">
              <T>Run history</T>
            </h4>
            <Show when={!runs.isPending && sortedRuns().length > 1}>
              <RunHistorySort value={runOrder()} onChange={pickRunOrder} />
            </Show>
          </div>
          {/* Guard cold/re-keyed query reads so loading stays local to run history. */}
          <Show
            when={
              !runs.isPending && (latestQueryData(runs)?.runs ?? []).length > 0
            }
            fallback={
              <Show
                when={runs.isError}
                fallback={
                  <Show
                    when={runs.isPending}
                    fallback={
                      <p class="text-xs text-muted-foreground">
                        <T>No runs yet.</T>
                      </p>
                    }
                  >
                    <p class="text-xs text-muted-foreground">
                      <T>Loading runs…</T>
                    </p>
                  </Show>
                }
              >
                <p class="text-xs text-destructive">
                  <T>Couldn't load run history.</T>
                </p>
              </Show>
            }
          >
            <div class="flex flex-col gap-1" data-testid="run-history-list">
              <For each={sortedRuns()}>
                {(r) => (
                  <button
                    type="button"
                    class="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-left hover:bg-accent"
                    data-run-id={r.id}
                    onClick={() => props.onSelectRun(r.id)}
                  >
                    <div class="flex min-w-0 items-center gap-2">
                      <StatusBadge status={r.status} />
                      <span class="truncate text-xs text-muted-foreground">
                        {t(triggerLabel(r.trigger))} ·{" "}
                        <time
                          datetime={r.createdAt}
                          title={fmtDateTime(r.createdAt)}
                        >
                          {fmtShortDateTime(r.createdAt)}
                        </time>
                        <Show when={r.pendingActionsCount > 0}>
                          {" · "}
                          <span class="text-amber-600 dark:text-amber-400">
                            <T>
                              <Var>{r.pendingActionsCount}</Var> awaiting
                              approval
                            </T>
                          </span>
                        </Show>
                      </span>
                    </div>
                    <div class="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                      <span class="tabular-nums">
                        {fmtCost(r.costMillicents)}
                      </span>
                      <ChevronRight size={14} />
                    </div>
                  </button>
                )}
              </For>
            </div>
          </Show>
        </section>
      </div>
    </Show>
  )
}
