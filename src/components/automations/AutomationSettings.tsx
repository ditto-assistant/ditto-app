import { useCreditCost } from "@/hooks/usePlanCost"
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
import { fmtDateTime, fmtShortDateTime } from "./automationsShared"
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

function duration(seconds: number, t: TranslateFn): string {
  if (seconds < 60 || seconds % 60)
    return t(msg("{{count}} sec"), { count: seconds })
  return t(msg("{{count}} min"), { count: seconds / 60 })
}

function pausesAfter(x: Automation, t: TranslateFn): string {
  const count = x.disableOnFailureCount
  if (count === 1) return t(msg("1 failed run"))
  if (count) return t(msg("{{count}} failed runs in a row"), { count })
  // No explicit limit still has a safety net (backend
  // fn_automation_failure_pauses): "off" was never true of it.
  return t(msg("5 failed runs in a row, over at least 6 hours"))
}

function moreRows(
  x: Automation,
  t: TranslateFn,
  ofWorkflow: boolean,
  fmtCost: (millicents: number) => string
): Row[] {
  const noLimit = t(msg("no limit"))
  const soFar = (used: string, limit: string | undefined) =>
    limit
      ? t(msg("{{used}} of {{limit}}"), { used, limit })
      : t(msg("{{used}} (no limit)"), { used })
  // These limit a run without a workflow. A workflow's steps have their own,
  // and the backend never applies the schedule's to them.
  const runRows: Array<[string, string | undefined]> = ofWorkflow
    ? []
    : [
        [t(msg("Time limit per run")), duration(x.timeoutSeconds, t)],
        [t(msg("Most tool calls per run")), String(x.maxToolCalls)],
        [t(msg("Most AI turns per run")), String(x.maxTurns)],
        [
          t(msg("Cost limit per run")),
          x.maxCostMillicents ? fmtCost(x.maxCostMillicents) : noLimit,
        ],
        [
          t(msg("Tools it can use")),
          x.allowedTools.length ? x.allowedTools.join(", ") : t(msg("all")),
        ],
        [
          t(msg("Tools it can use without asking")),
          x.autoApproveTools.length ? x.autoApproveTools.join(", ") : undefined,
        ],
      ]
  return present([
    [
      t(msg("If the last run isn't finished")),
      x.concurrencyPolicy === "allow"
        ? t(msg("start the next one anyway"))
        : t(msg("skip the next one")),
    ],
    [
      t(msg("Runs so far")),
      soFar(String(x.runCount), x.maxRuns ? String(x.maxRuns) : undefined),
    ],
    [
      t(msg("Cost so far")),
      soFar(
        fmtCost(x.spentMillicents),
        x.budgetMillicents ? fmtCost(x.budgetMillicents) : undefined
      ),
    ],
    [
      t(msg("Average cost per run")),
      x.runCount > 0 && x.spentMillicents > 0
        ? fmtCost(x.spentMillicents / x.runCount)
        : undefined,
    ],
    ...runRows,
    [t(msg("Pauses itself after")), pausesAfter(x, t)],
    [
      t(msg("Failed runs in a row now")),
      x.consecutiveFailures > 0 ? String(x.consecutiveFailures) : undefined,
    ],
    [t(msg("Starts on")), x.startAt ? fmtDateTime(x.startAt) : undefined],
    [t(msg("Ends on")), x.expiresAt ? fmtDateTime(x.expiresAt) : undefined],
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
  const fmtCost = useCreditCost()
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
        <dl class="mt-1 grid grid-cols-[fit-content(50%)_1fr] gap-x-4 gap-y-1">
          <Rows
            rows={moreRows(
              props.automation,
              t,
              props.ofWorkflow ?? false,
              fmtCost
            )}
          />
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
