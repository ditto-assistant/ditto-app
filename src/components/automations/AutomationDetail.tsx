import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Pause,
  Pencil,
  Play,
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
} from "solid-js"
import type { Automation } from "@/api/automations"
import { Button } from "@/components/ui/button"
import {
  useAutomationRuns,
  useDeleteAutomation,
  useRunAutomationNow,
  useSetAutomationEnabled,
} from "@/hooks/useAutomations"
import { msg, T, useT, Var } from "@/i18n"
import { queryData } from "@/lib/queryData"
import { holdFocusWhileDropped } from "@/lib/restoreFocusIfDropped"
import { autoModelLabel } from "@/lib/autoModel"
import { AutomationForm } from "./AutomationForm"
import { EventTriggersPanel } from "./EventTriggersPanel"
import {
  fmtCost,
  fmtDateTime,
  fmtShortDateTime,
  StatusBadge,
} from "./automationsShared"
import { triggerLabel } from "@/components/recipes/recipeLabels"
import {
  type RunSortOrder,
  sortRuns,
} from "@/components/recipes/runPresentation"
import { RunHistorySort } from "@/components/workflows/RunHistorySort"
import { formatCron } from "./cronFormat"
import { WorkflowAttentionBanner } from "@/components/workflows/WorkflowAttentionBadges"
import {
  attentionFor,
  waitsForCreator,
} from "@/components/workflows/workflowAttention"
import {
  completionSummaryText,
  isCompletedByLimit,
  runsLeftLabel,
} from "@/components/workflows/runBudget"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"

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
  onDeleted: () => void
  writable: boolean
  // Open the workflow editor for this workflow. When given, the pencil goes
  // there, the same place "Configure" in the list goes, instead of to the
  // schedule form here.
  onEdit?: () => void
}> = (props) => {
  const t = useT()
  const a = () => props.automation
  const { showConfirmationDialog } = useConfirmationDialog()
  const runs = useAutomationRuns(() => props.automation.id)
  // Newest first unless the person picks another order. The list shows when
  // each run was queued, so that is what it sorts by.
  const [runOrder, setRunOrder] = createSignal<RunSortOrder>("newest")
  // Check isPending before reading data: a cold or re-keyed query read here
  // would suspend the whole page, not just the run history below.
  const sortedRuns = createMemo(() =>
    sortRuns(
      runs.isPending ? [] : (queryData(runs)?.runs ?? []),
      runOrder(),
      (r) => r.createdAt
    )
  )
  const setEnabled = useSetAutomationEnabled()
  const runNow = useRunAutomationNow()
  const del = useDeleteAutomation()
  const [editing, setEditing] = createSignal(false)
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

  // The model a run uses: the picked one, else Auto, which is what a run with
  // no model chosen gets.
  const modelLabel = () =>
    autoModelLabel(a().model, t) || a().model || t(msg("Auto (default)"))

  // A one-time automation fires a single occurrence, so pause/resume is
  // meaningless (there is no recurring schedule to suspend) — hide it and let
  // Delete be the way to cancel a not-yet-fired one-shot.
  const isOnce = () => a().triggerType === "once"
  const isEvent = () => a().triggerType === "event"
  const completedByLimit = () => isCompletedByLimit(a())
  const budgetLabel = () => runsLeftLabel(a(), t)
  const finalRunId = () =>
    a().finalRunId ||
    sortRuns(
      runs.isPending ? [] : (queryData(runs)?.runs ?? []),
      "newest",
      (r) => r.createdAt
    )[0]?.id ||
    ""

  const schedule = () =>
    isEvent()
      ? t(msg("When an event arrives"))
      : isOnce()
        ? a().runAt
          ? t(msg("Once at {{time}}"), { time: fmtDateTime(a().runAt) })
          : t(msg("Once"))
        : formatCron(a().cronExpr, a().timezone)

  // Config rows shown in the definition grid. Conditional rows are filtered out.
  const rows = (): Array<[string, string]> => {
    const x = a()
    const left = runsLeftLabel(x, t)
    const out: Array<[string, string | undefined]> = [
      [t(msg("Schedule")), schedule()],
      [t(msg("Run limit")), left ?? undefined],
      [t(msg("Model")), modelLabel()],
      [
        t(msg("Next run")),
        isEvent()
          ? undefined
          : completedByLimit()
            ? t(msg("Completed"))
            : x.enabled
              ? fmtShortDateTime(x.nextRunAt)
              : t(msg("paused")),
      ],
      [
        t(msg("Last run")),
        x.lastRunAt
          ? // A workflow's schedule row carries no status of its own: the
            // run history below says how each run went.
            x.lastRunStatus
            ? `${fmtShortDateTime(x.lastRunAt)} (${x.lastRunStatus})`
            : fmtShortDateTime(x.lastRunAt)
          : t(msg("never")),
      ],
      [
        t(msg("Concurrency")),
        x.concurrencyPolicy === "allow"
          ? t(msg("allow overlap"))
          : t(msg("skip while active")),
      ],
      [t(msg("Per-run timeout")), `${x.timeoutSeconds}s`],
      [t(msg("Max tool calls")), String(x.maxToolCalls)],
      [t(msg("Max turns")), String(x.maxTurns)],
      [
        t(msg("Per-run cost cap")),
        x.maxCostMillicents ? fmtCost(x.maxCostMillicents, t) : t(msg("none")),
      ],
      [
        t(msg("Lifetime budget")),
        x.budgetMillicents
          ? `${fmtCost(x.spentMillicents, t)} / ${fmtCost(x.budgetMillicents, t)}`
          : t(msg("{{spent}} spent (no cap)"), {
              spent: fmtCost(x.spentMillicents, t),
            }),
      ],
      [
        t(msg("Runs")),
        x.maxRuns
          ? `${x.runCount} / ${x.maxRuns}`
          : t(msg("{{count}} (no cap)"), { count: x.runCount }),
      ],
      [
        t(msg("Avg cost / run")),
        x.runCount > 0 && x.spentMillicents > 0
          ? fmtCost(x.spentMillicents / x.runCount, t)
          : undefined,
      ],
      [
        t(msg("Failure auto-pause")),
        x.disableOnFailureCount
          ? t(msg("after {{count}} (current streak {{streak}})"), {
              count: x.disableOnFailureCount,
              streak: x.consecutiveFailures,
            })
          : // No explicit limit still has a safety net (backend
            // fn_automation_failure_pauses): "off" was never true of it.
            t(
              msg(
                "automatic, after 5 failed runs over 6+ hours (current streak {{streak}})"
              ),
              { streak: x.consecutiveFailures }
            ),
      ],
      [t(msg("Starts")), x.startAt ? fmtDateTime(x.startAt) : undefined],
      [t(msg("Expires")), x.expiresAt ? fmtDateTime(x.expiresAt) : undefined],
      [
        t(msg("Allowed tools")),
        x.allowedTools.length
          ? x.allowedTools.join(", ")
          : t(msg("all available")),
      ],
      [
        t(msg("Auto-approved tools")),
        x.autoApproveTools.length ? x.autoApproveTools.join(", ") : undefined,
      ],
    ]
    return out.filter((r): r is [string, string] => r[1] !== undefined)
  }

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
                  <T>paused</T>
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
                onClick={() => {
                  // Land on the live run; its view follows a multi-step
                  // workflow's dispatch to the run doing the work.
                  void runNow.mutate(a().id).then(
                    (run) => props.onSelectRun(run.id),
                    () => undefined
                  )
                }}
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
                <Button
                  size="sm"
                  variant="ghost"
                  title={a().enabled ? t(msg("Pause")) : t(msg("Resume"))}
                  aria-label={
                    a().enabled
                      ? t(msg("Pause workflow"))
                      : t(msg("Resume workflow"))
                  }
                  onClick={() =>
                    setEnabled.mutate({ id: a().id, enabled: !a().enabled })
                  }
                >
                  <Show when={a().enabled} fallback={<Play size={15} />}>
                    <Pause size={15} />
                  </Show>
                </Button>
              </Show>
              <Button
                size="sm"
                variant="ghost"
                title={t(msg("Delete"))}
                aria-label={t(msg("Delete workflow"))}
                onClick={() => {
                  const id = a().id
                  showConfirmationDialog({
                    title: t(msg("Delete workflow")),
                    content: t(msg('Delete automation "{{name}}"?'), {
                      name: a().name,
                    }),
                    confirmLabel: t(msg("Delete")),
                    variant: "destructive",
                    onConfirm: async () => {
                      await del.mutate(id)
                      props.onDeleted()
                    },
                  })
                }}
              >
                <Trash2 size={15} class="text-destructive" />
              </Button>
            </div>
          </Show>
        </div>

        {/* Completed-by-limit state with direct link to the final run. */}
        <Show when={completedByLimit()}>
          <div
            role="status"
            data-testid="workflow-completed-banner"
            class="flex items-start gap-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3"
          >
            <CheckCircle2
              size={16}
              class="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400"
            />
            <div class="min-w-0 flex-1">
              <p class="text-sm font-medium text-emerald-800 dark:text-emerald-200">
                <T>Workflow completed</T>
              </p>
              <p class="mt-0.5 text-sm text-foreground">
                {completionSummaryText(a(), t)}
              </p>
              <Show when={a().completedAt}>
                {(at) => (
                  <p class="mt-0.5 text-xs text-muted-foreground">
                    <T>
                      Finished <Var>{fmtDateTime(at())}</Var>
                    </T>
                  </p>
                )}
              </Show>
            </div>
            <Show when={finalRunId()}>
              {(rid) => (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => props.onSelectRun(rid())}
                >
                  <T>View final run</T>
                </Button>
              )}
            </Show>
          </div>
        </Show>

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

        {/* Schedule, run limit, model and last/next run up front; limits and
            budgets are for the few who tune them. */}
        <section>
          <dl class="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
            <For each={rows().slice(0, budgetLabel() ? 5 : 4)}>
              {([k, v]) => (
                <>
                  <dt class="text-muted-foreground">{k}</dt>
                  <dd class="min-w-0 break-words">{v}</dd>
                </>
              )}
            </For>
          </dl>
          <Show when={budgetLabel()}>
            <p class="mt-2 text-xs text-muted-foreground">
              <T>
                Failed scheduled runs count toward the run limit. Manual Run now
                runs do not.
              </T>
            </p>
          </Show>
          <details class="mt-2 text-sm">
            <summary class="cursor-pointer text-muted-foreground">
              <T>More settings</T>
            </summary>
            <dl class="mt-1 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
              <For each={rows().slice(budgetLabel() ? 5 : 4)}>
                {([k, v]) => (
                  <>
                    <dt class="text-muted-foreground">{k}</dt>
                    <dd class="min-w-0 break-words">{v}</dd>
                  </>
                )}
              </For>
            </dl>
          </details>
        </section>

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
              <RunHistorySort value={runOrder()} onChange={setRunOrder} />
            </Show>
          </div>
          {/* Guard cold/re-keyed query reads so loading stays local to run history. */}
          <Show
            when={!runs.isPending && (queryData(runs)?.runs ?? []).length > 0}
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
                        {fmtCost(r.costMillicents, t)}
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
