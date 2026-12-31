import { CheckCircle2 } from "lucide-solid"
import { Component, For, Show } from "solid-js"
import type { Automation } from "@/api/automations"
import { Button } from "@/components/ui/button"
import {
  completionSummaryText,
  isCompletedByLimit,
  isOneTimeDone,
  runsLeftLabel,
} from "@/components/workflows/runBudget"
import { msg, T, type TranslateFn, useT, Var } from "@/i18n"
import { autoModelLabel } from "@/lib/autoModel"
import { fmtCost, fmtDateTime, fmtShortDateTime } from "./automationsShared"
import { formatCron } from "./cronFormat"

/** When an automation runs, in words. */
export function scheduleText(a: Automation, t: TranslateFn): string {
  if (a.triggerType === "event") return t(msg("When an event arrives"))
  if (a.triggerType === "once")
    return a.runAt
      ? t(msg("Once at {{time}}"), { time: fmtShortDateTime(a.runAt) })
      : t(msg("Once"))
  return formatCron(a.cronExpr, a.timezone)
}

type Row = [label: string, value: string]
const present = (rows: Array<[string, string | undefined]>): Row[] =>
  rows.filter((r): r is Row => r[1] !== undefined)

function mainRows(x: Automation, t: TranslateFn, ofWorkflow: boolean): Row[] {
  return present([
    // A workflow's page has it as the title above this.
    [t(msg("Schedule")), ofWorkflow ? undefined : scheduleText(x, t)],
    [t(msg("Run limit")), runsLeftLabel(x, t) ?? undefined],
    // The model a run uses: the picked one, else Auto, which is what a run
    // with no model chosen gets. A workflow's steps each have their own.
    [
      t(msg("Model")),
      ofWorkflow
        ? undefined
        : autoModelLabel(x.model, t) || x.model || t(msg("Auto (default)")),
    ],
    [
      t(msg("Next run")),
      x.triggerType === "event"
        ? undefined
        : isCompletedByLimit(x)
          ? t(msg("Completed"))
          : x.enabled
            ? fmtShortDateTime(x.nextRunAt)
            : isOneTimeDone(x)
              ? t(msg("none"))
              : t(msg("paused")),
    ],
    [
      t(msg("Last run")),
      // The schedule knows only the runs it started, so on a workflow's page
      // "never" would contradict the run history.
      ofWorkflow
        ? undefined
        : x.lastRunAt
          ? // A workflow's schedule row carries no status of its own: the
            // run history says how each run went.
            x.lastRunStatus
            ? `${fmtShortDateTime(x.lastRunAt)} (${x.lastRunStatus})`
            : fmtShortDateTime(x.lastRunAt)
          : t(msg("never")),
    ],
  ])
}

function moreRows(x: Automation, t: TranslateFn): Row[] {
  return present([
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
  ])
}

const Rows: Component<{ rows: Row[] }> = (props) => (
  <For each={props.rows}>
    {([k, v]) => (
      <>
        <dt class="text-muted-foreground">{k}</dt>
        <dd class="min-w-0 break-words">{v}</dd>
      </>
    )}
  </For>
)

/**
 * An automation's settings: schedule, run limit and next run up front; limits
 * and budgets, for the few who tune them, under "More settings".
 */
export const AutomationSettings: Component<{
  automation: Automation
  /** Shown on the page of the workflow it runs, which has its own history. */
  ofWorkflow?: boolean
}> = (props) => {
  const t = useT()
  return (
    <section>
      <dl class="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
        <Rows rows={mainRows(props.automation, t, props.ofWorkflow ?? false)} />
      </dl>
      <Show when={runsLeftLabel(props.automation, t)}>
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
          <Rows rows={moreRows(props.automation, t)} />
        </dl>
      </details>
    </section>
  )
}

/** Says a schedule reached its run limit or end time, with its final run. */
export const CompletedBanner: Component<{
  automation: Automation
  finalRunId: string
  onSelectRun: (runId: string) => void
}> = (props) => {
  const t = useT()
  return (
    <Show when={isCompletedByLimit(props.automation)}>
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
            {completionSummaryText(props.automation, t)}
          </p>
          <Show when={props.automation.completedAt}>
            {(at) => (
              <p class="mt-0.5 text-xs text-muted-foreground">
                <T>
                  Finished <Var>{fmtDateTime(at())}</Var>
                </T>
              </p>
            )}
          </Show>
        </div>
        <Show when={props.finalRunId}>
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
  )
}
