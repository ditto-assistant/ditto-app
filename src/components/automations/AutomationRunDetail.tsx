import { ArrowLeft, Check, X } from "lucide-solid"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import type { ProposedAction } from "@/api/automations"
import { Button } from "@/components/ui/button"
import Spinner from "@/components/ui/Spinner"
import {
  useAutomationRunDetail,
  useResolveAutomationAction,
} from "@/hooks/useAutomations"
import { fmtCost, fmtDateTime, StatusBadge } from "./automationsShared"

/**
 * AutomationRunDetail makes a single run fully observable: terminal status,
 * timing, token/cost usage, the final output, the event timeline, and — the
 * controllable part — any destructive/outbound actions the run parked, which the
 * user can Apply (runs the tool now) or Reject.
 */
export const AutomationRunDetail: Component<{
  runId: string
  onBack: () => void
}> = (props) => {
  const detail = useAutomationRunDetail(() => props.runId)
  const resolve = useResolveAutomationAction()
  // The action currently being resolved, so only its buttons disable (not all).
  const [resolvingId, setResolvingId] = createSignal<string | null>(null)

  const run = () => detail.data?.run
  const events = () => detail.data?.events ?? []
  const actions = () => detail.data?.actions ?? []
  const pending = createMemo(() =>
    actions().filter((a) => a.status === "pending")
  )
  const resolved = createMemo(() =>
    actions().filter((a) => a.status !== "pending")
  )

  const act = (a: ProposedAction, apply: boolean) => {
    setResolvingId(a.id)
    resolve.mutate(
      { actionId: a.id, apply, runId: props.runId },
      { onSettled: () => setResolvingId(null) }
    )
  }

  return (
    <div class="flex flex-col gap-4">
      <button
        type="button"
        class="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        onClick={props.onBack}
      >
        <ArrowLeft size={14} /> Back to automation
      </button>

      <Show
        when={run()}
        fallback={
          <Show
            when={detail.isError}
            fallback={
              <Show when={detail.isLoading}>
                <div class="flex items-center gap-2 text-sm text-muted-foreground">
                  <Spinner /> Loading run…
                </div>
              </Show>
            }
          >
            <div class="flex flex-col items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
              <span>Couldn't load this run.</span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => detail.refetch()}
              >
                Retry
              </Button>
            </div>
          </Show>
        }
      >
        {/* Header: status + when */}
        <div class="flex flex-wrap items-center gap-2">
          <StatusBadge status={run()!.status} />
          <span class="text-xs text-muted-foreground">
            {run()!.trigger} · started {fmtDateTime(run()!.startedAt)}
            <Show when={run()!.finishedAt}>
              {" · finished "}
              {fmtDateTime(run()!.finishedAt)}
            </Show>
          </span>
        </div>

        {/* Usage metrics */}
        <div class="grid grid-cols-3 gap-2 text-sm">
          <Metric label="Cost" value={fmtCost(run()!.costMillicents)} />
          <Metric
            label="Input tokens"
            value={run()!.inputTokens.toLocaleString()}
          />
          <Metric
            label="Output tokens"
            value={run()!.outputTokens.toLocaleString()}
          />
        </div>

        <Show when={run()!.errorMessage}>
          <div class="rounded-md border border-destructive/40 bg-destructive/10 p-2.5 text-sm text-destructive">
            <span class="font-medium">{run()!.errorCode || "error"}:</span>{" "}
            {run()!.errorMessage}
          </div>
        </Show>

        {/* Parked actions awaiting approval */}
        <Show when={pending().length > 0}>
          <section>
            <h4 class="mb-1 text-sm font-medium">Awaiting your approval</h4>
            <div class="flex flex-col gap-2">
              <For each={pending()}>
                {(a) => (
                  <div class="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3">
                    <p class="font-mono text-sm">{a.toolName}</p>
                    <Show when={a.summary}>
                      <p class="mt-0.5 break-all text-xs text-muted-foreground">
                        {a.summary}
                      </p>
                    </Show>
                    <div class="mt-2 flex gap-2">
                      <Button
                        size="sm"
                        onClick={() => act(a, true)}
                        disabled={resolvingId() === a.id}
                      >
                        <Check size={14} /> Apply
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => act(a, false)}
                        disabled={resolvingId() === a.id}
                      >
                        <X size={14} /> Reject
                      </Button>
                    </div>
                  </div>
                )}
              </For>
            </div>
          </section>
        </Show>

        {/* Output */}
        <Show when={run()!.output}>
          <section>
            <h4 class="mb-1 text-sm font-medium">Output</h4>
            <pre class="max-h-64 overflow-auto whitespace-pre-wrap rounded-md border border-border bg-muted/40 p-3 text-sm">
              {run()!.output}
            </pre>
          </section>
        </Show>

        {/* Resolved actions (audit) */}
        <Show when={resolved().length > 0}>
          <section>
            <h4 class="mb-1 text-sm font-medium">Resolved actions</h4>
            <div class="flex flex-col gap-1">
              <For each={resolved()}>
                {(a) => (
                  <div class="flex items-center justify-between gap-2 rounded border border-border px-2 py-1 text-xs">
                    <span class="font-mono">{a.toolName}</span>
                    <StatusBadge status={a.status} />
                  </div>
                )}
              </For>
            </div>
          </section>
        </Show>

        {/* Event timeline */}
        <section>
          <h4 class="mb-1 text-sm font-medium">Timeline</h4>
          <Show
            when={events().length > 0}
            fallback={
              <p class="text-xs text-muted-foreground">No events recorded.</p>
            }
          >
            <ul class="flex flex-col gap-1">
              <For each={events()}>
                {(e) => (
                  <li class="flex items-baseline gap-2 text-xs">
                    <span class="shrink-0 tabular-nums text-muted-foreground">
                      {new Date(e.createdAt).toLocaleTimeString()}
                    </span>
                    <span class="font-medium">{e.eventType}</span>
                    <Show when={e.payload}>
                      <span class="truncate text-muted-foreground">
                        {JSON.stringify(e.payload)}
                      </span>
                    </Show>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </section>
      </Show>
    </div>
  )
}

const Metric: Component<{ label: string; value: string }> = (props) => (
  <div class="rounded-md border border-border p-2">
    <div class="text-xs text-muted-foreground">{props.label}</div>
    <div class="font-medium tabular-nums">{props.value}</div>
  </div>
)
