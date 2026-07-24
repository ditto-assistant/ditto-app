import {
  ArrowLeft,
  ChevronRight,
  Pause,
  Pencil,
  Play,
  Play as Run,
  Trash2,
} from "lucide-solid"
import { Component, createEffect, createSignal, For, Show } from "solid-js"
import type { Automation } from "@/api/automations"
import { Button } from "@/components/ui/button"
import {
  useAutomationRuns,
  useAutomationTools,
  useDeleteAutomation,
  useRunAutomationNow,
  useSetAutomationEnabled,
} from "@/hooks/useAutomations"
import { AutomationForm } from "./AutomationForm"
import { fmtCost, fmtDateTime, StatusBadge } from "./automationsShared"
import { formatCron } from "./cronFormat"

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
}> = (props) => {
  const a = () => props.automation
  const runs = useAutomationRuns(() => props.automation.id)
  const setEnabled = useSetAutomationEnabled()
  const runNow = useRunAutomationNow()
  const del = useDeleteAutomation()
  const tools = useAutomationTools()
  const [editing, setEditing] = createSignal(false)

  createEffect(() => {
    if (!props.writable) setEditing(false)
  })

  // The exact model a run uses: the pinned one, else the backend default —
  // shown explicitly rather than the opaque "default" for cost transparency.
  const modelLabel = () => {
    const x = a()
    if (x.model) return x.model
    if (tools.isPending) return "default"
    const def = tools.data?.defaultModel
    return def ? `${def} (default)` : "default"
  }

  // A one-time automation fires a single occurrence, so pause/resume is
  // meaningless (there is no recurring schedule to suspend) — hide it and let
  // Delete be the way to cancel a not-yet-fired one-shot.
  const isOnce = () => a().triggerType === "once"

  const schedule = () =>
    isOnce()
      ? `Once${a().runAt ? ` at ${fmtDateTime(a().runAt)}` : ""}`
      : formatCron(a().cronExpr, a().timezone)

  // Config rows shown in the definition grid. Conditional rows are filtered out.
  const rows = (): Array<[string, string]> => {
    const x = a()
    const out: Array<[string, string | undefined]> = [
      ["Schedule", schedule()],
      ["Mode", x.executionMode],
      ["Model", modelLabel()],
      ["Next run", x.enabled ? fmtDateTime(x.nextRunAt) : "paused"],
      [
        "Last run",
        x.lastRunAt
          ? `${fmtDateTime(x.lastRunAt)} (${x.lastRunStatus || "—"})`
          : "never",
      ],
      [
        "Concurrency",
        x.concurrencyPolicy === "allow" ? "allow overlap" : "skip while active",
      ],
      ["Per-run timeout", `${x.timeoutSeconds}s`],
      ["Max tool calls", String(x.maxToolCalls)],
      ["Max turns", String(x.maxTurns)],
      [
        "Per-run cost cap",
        x.maxCostMillicents ? fmtCost(x.maxCostMillicents) : "none",
      ],
      [
        "Lifetime budget",
        x.budgetMillicents
          ? `${fmtCost(x.spentMillicents)} / ${fmtCost(x.budgetMillicents)}`
          : `${fmtCost(x.spentMillicents)} spent (no cap)`,
      ],
      [
        "Runs",
        x.maxRuns ? `${x.runCount} / ${x.maxRuns}` : `${x.runCount} (no cap)`,
      ],
      [
        "Avg cost / run",
        x.runCount > 0 && x.spentMillicents > 0
          ? fmtCost(x.spentMillicents / x.runCount)
          : undefined,
      ],
      [
        "Failure auto-pause",
        x.disableOnFailureCount
          ? `after ${x.disableOnFailureCount} (current streak ${x.consecutiveFailures})`
          : "off",
      ],
      ["Starts", x.startAt ? fmtDateTime(x.startAt) : undefined],
      ["Expires", x.expiresAt ? fmtDateTime(x.expiresAt) : undefined],
      [
        "Allowed tools",
        x.allowedTools.length ? x.allowedTools.join(", ") : "all available",
      ],
      [
        "Auto-approved tools",
        x.autoApproveTools.length ? x.autoApproveTools.join(", ") : undefined,
      ],
    ]
    return out.filter((r): r is [string, string] => r[1] !== undefined)
  }

  return (
    <Show
      when={!editing()}
      fallback={
        <AutomationForm automation={a()} onDone={() => setEditing(false)} />
      }
    >
      <div class="flex flex-col gap-4">
        <button
          type="button"
          class="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          onClick={props.onBack}
        >
          <ArrowLeft size={14} /> Back to automations
        </button>

        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <h3 class="truncate text-lg font-semibold">{a().name}</h3>
              <Show when={!a().enabled}>
                <span class="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                  paused
                </span>
              </Show>
            </div>
            <Show when={a().description}>
              <p class="text-sm text-muted-foreground">{a().description}</p>
            </Show>
          </div>
          <Show when={props.writable}>
            <div class="flex shrink-0 gap-1">
              <Button
                size="sm"
                variant="ghost"
                title="Edit"
                aria-label="Edit automation"
                onClick={() => setEditing(true)}
              >
                <Pencil size={15} />
              </Button>
              <Button
                size="sm"
                variant="ghost"
                title="Run now"
                aria-label="Run now"
                onClick={() => runNow.mutate(a().id)}
              >
                <Run size={15} />
              </Button>
              <Show when={!isOnce()}>
                <Button
                  size="sm"
                  variant="ghost"
                  title={a().enabled ? "Pause" : "Resume"}
                  aria-label={
                    a().enabled ? "Pause automation" : "Resume automation"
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
                title="Delete"
                aria-label="Delete automation"
                onClick={() => {
                  if (confirm(`Delete automation "${a().name}"?`)) {
                    del.mutate(a().id)
                    props.onDeleted()
                  }
                }}
              >
                <Trash2 size={15} class="text-destructive" />
              </Button>
            </div>
          </Show>
        </div>

        {/* Goal / script body */}
        <Show when={a().executionMode === "agentic" ? a().goal : a().script}>
          <pre class="max-h-40 overflow-auto whitespace-pre-wrap rounded-md border border-border bg-muted/40 p-3 text-sm">
            {a().executionMode === "agentic" ? a().goal : a().script}
          </pre>
        </Show>

        {/* Full configuration */}
        <section>
          <h4 class="mb-1 text-sm font-medium">Configuration</h4>
          <dl class="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
            <For each={rows()}>
              {([k, v]) => (
                <>
                  <dt class="text-muted-foreground">{k}</dt>
                  <dd class="min-w-0 break-words">{v}</dd>
                </>
              )}
            </For>
          </dl>
        </section>

        {/* Run history */}
        <section>
          <h4 class="mb-1 text-sm font-medium">Run history</h4>
          {/* isPending must be checked BEFORE reading runs.data: a cold or
              re-keyed query suspends on the .data read and blanks the whole
              Settings surface to its LazyShow skeleton (scroll reset). */}
          <Show
            when={!runs.isPending && (runs.data?.runs ?? []).length > 0}
            fallback={
              <Show
                when={runs.isError}
                fallback={
                  <Show
                    when={runs.isPending}
                    fallback={
                      <p class="text-xs text-muted-foreground">No runs yet.</p>
                    }
                  >
                    <p class="text-xs text-muted-foreground">Loading runs…</p>
                  </Show>
                }
              >
                <p class="text-xs text-destructive">
                  Couldn't load run history.
                </p>
              </Show>
            }
          >
            <div class="flex flex-col gap-1">
              <For each={runs.data?.runs ?? []}>
                {(r) => (
                  <button
                    type="button"
                    class="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-left hover:bg-accent"
                    onClick={() => props.onSelectRun(r.id)}
                  >
                    <div class="flex min-w-0 items-center gap-2">
                      <StatusBadge status={r.status} />
                      <span class="truncate text-xs text-muted-foreground">
                        {r.trigger} · {fmtDateTime(r.createdAt)}
                        <Show when={r.pendingActionsCount > 0}>
                          {" · "}
                          <span class="text-amber-600 dark:text-amber-400">
                            {r.pendingActionsCount} awaiting approval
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
