import { CalendarClock, Pause, Play, Play as Run, Trash2 } from "lucide-solid"
import { Component, For, Show } from "solid-js"
import type { Automation } from "@/api/automations"
import { Button } from "@/components/ui/button"
import {
  useAutomationsList,
  useDeleteAutomation,
  useRunAutomationNow,
  useSetAutomationEnabled,
} from "@/hooks/useAutomations"

/**
 * AutomationsTabContent is the management UI for scheduled automations. Creation
 * from natural language happens in chat (the create_automation proposal card);
 * this panel lists existing automations and lets the user enable/pause, run now,
 * and delete them. The run-history detail view is reachable per row.
 */
const AutomationsTabContent: Component = () => {
  const query = useAutomationsList()
  const setEnabled = useSetAutomationEnabled()
  const runNow = useRunAutomationNow()
  const del = useDeleteAutomation()

  const schedule = (a: Automation) =>
    a.triggerType === "once"
      ? `Once${a.runAt ? ` at ${new Date(a.runAt).toLocaleString()}` : ""}`
      : `${a.cronExpr} (${a.timezone})`

  const fmtCost = (mc: number) => `$${(mc / 100_000).toFixed(2)}`

  // Compact usage line: budget spend and run count against their caps.
  const usage = (a: Automation): string => {
    const parts: string[] = []
    if (a.budgetMillicents > 0)
      parts.push(
        `${fmtCost(a.spentMillicents)} / ${fmtCost(a.budgetMillicents)} budget`
      )
    else if (a.spentMillicents > 0)
      parts.push(`${fmtCost(a.spentMillicents)} spent`)
    if (a.maxRuns > 0) parts.push(`${a.runCount} / ${a.maxRuns} runs`)
    else if (a.runCount > 0) parts.push(`${a.runCount} runs`)
    if (a.expiresAt)
      parts.push(`expires ${new Date(a.expiresAt).toLocaleDateString()}`)
    return parts.join(" · ")
  }

  return (
    <div class="flex flex-col gap-4">
      <div>
        <h2 class="text-lg font-semibold">Automations</h2>
        <p class="text-sm text-muted-foreground">
          Scheduled workflows that run on a cron schedule. Ask Ditto in chat to
          "run something every morning" to create one, or manage existing ones
          here. Destructive actions are parked for your approval unless you
          pre-authorized them.
        </p>
      </div>

      <Show
        when={!query.isLoading}
        fallback={<p class="text-sm text-muted-foreground">Loading…</p>}
      >
        <Show
          when={(query.data?.automations ?? []).length > 0}
          fallback={
            <p class="rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              No automations yet. Try asking Ditto: "Every morning at 9am,
              summarize the memories I saved yesterday."
            </p>
          }
        >
          <div class="flex flex-col gap-2">
            <For each={query.data?.automations ?? []}>
              {(a) => (
                <div class="rounded-lg border border-border p-3">
                  <div class="flex items-start justify-between gap-3">
                    <div class="min-w-0">
                      <div class="flex items-center gap-2">
                        <CalendarClock
                          size={15}
                          class="text-muted-foreground"
                        />
                        <span class="truncate font-medium">{a.name}</span>
                        <Show when={!a.enabled}>
                          <span class="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                            paused
                          </span>
                        </Show>
                      </div>
                      <Show when={a.description}>
                        <p class="text-sm text-muted-foreground">
                          {a.description}
                        </p>
                      </Show>
                      <p class="mt-0.5 text-xs text-muted-foreground">
                        {schedule(a)}
                        <Show when={a.nextRunAt && a.enabled}>
                          {" · next "}
                          {new Date(a.nextRunAt as string).toLocaleString()}
                        </Show>
                        <Show when={a.lastRunStatus}>
                          {" · last: "}
                          {a.lastRunStatus}
                        </Show>
                      </p>
                      <Show when={usage(a)}>
                        <p class="mt-0.5 text-xs text-muted-foreground">
                          {usage(a)}
                        </p>
                      </Show>
                    </div>
                    <div class="flex shrink-0 gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        title="Run now"
                        onClick={() => runNow.mutate(a.id)}
                      >
                        <Run size={15} />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        title={a.enabled ? "Pause" : "Resume"}
                        onClick={() =>
                          setEnabled.mutate({ id: a.id, enabled: !a.enabled })
                        }
                      >
                        <Show when={a.enabled} fallback={<Play size={15} />}>
                          <Pause size={15} />
                        </Show>
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        title="Delete"
                        onClick={() => {
                          if (confirm(`Delete automation "${a.name}"?`))
                            del.mutate(a.id)
                        }}
                      >
                        <Trash2 size={15} class="text-destructive" />
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </For>
          </div>
        </Show>
      </Show>
    </div>
  )
}

export default AutomationsTabContent
