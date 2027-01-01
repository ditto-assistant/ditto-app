import { useCreditCost } from "@/hooks/usePlanCost"
import { ScheduledSourceNotice } from "@/components/automations/ScheduledSourceNotice"
import { ScheduledRecall } from "./ScheduledRecall"
import { DeviceRecall } from "./DeviceRecall"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import { queryData } from "@/lib/queryData"
import { modelRoutingSummary } from "@/lib/autoModel"
import { ArrowLeft, Check, LoaderCircle, X } from "lucide-solid"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import type { ProposedAction } from "@/api/automations"
import { AgentTurnEvent } from "./AgentTurnEvent"
import { resolveDispatchedRunId } from "./dispatchedRunId"
import { Button } from "@/components/ui/button"
import { RecipeRunDetail } from "@/components/recipes/RecipeRunDetail"
import { RunUnavailable } from "@/components/workflows/RunUnavailable"
import Spinner from "@/components/ui/Spinner"
import {
  useAutomationRunDetail,
  useResolveAutomationAction,
} from "@/hooks/useAutomations"
import { msg, T, useT, Var } from "@/i18n"
import { fmtDateTime, StatusBadge } from "./automationsShared"
import { triggerLabel } from "@/components/recipes/recipeLabels"
import { readableRunError } from "@/components/recipes/runPresentation"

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
  const t = useT()
  const fmtCost = useCreditCost()
  const detail = useAutomationRunDetail(() => props.runId)
  const resolve = useResolveAutomationAction()
  // The action currently being resolved, so only its buttons disable (not all).
  const [resolving, setResolving] = createSignal<{
    id: string
    apply: boolean
  } | null>(null)

  const run = () => (detail.isPending ? undefined : queryData(detail)?.run)
  const events = () =>
    detail.isPending ? [] : (queryData(detail)?.events ?? [])
  const actions = () =>
    detail.isPending ? [] : (queryData(detail)?.actions ?? [])
  // A scheduled multi-step workflow's trigger run does no work itself: it
  // dispatches a workflow run and records "Dispatched recipe run <id>". Showing
  // that string was a dead end — the steps, output and cost all live on the
  // dispatched run — so pull its id off the event and render the real thing.
  // Prefers the typed column (it survives event pruning and does not depend on
  // parsing an unenforced payload), falling back to the event for runs recorded
  // before that column existed.
  const dispatchedRunId = createMemo<string | null>(() =>
    resolveDispatchedRunId(
      detail.isPending ? undefined : queryData(detail)?.run.recipeRunId,
      events()
    )
  )

  const pending = createMemo(() =>
    actions().filter((a) => a.status === "pending")
  )
  const resolved = createMemo(() =>
    actions().filter((a) => a.status !== "pending")
  )

  const act = (a: ProposedAction, apply: boolean) => {
    if (resolving()) return
    setResolving({ id: a.id, apply })
    void resolve.mutate({ actionId: a.id, apply, runId: props.runId }).then(
      () => setResolving(null),
      () => setResolving(null)
    )
  }

  return (
    <div class="flex flex-col gap-4">
      <button
        type="button"
        class="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        onClick={props.onBack}
      >
        <ArrowLeft size={14} /> <T>Back to workflow</T>
      </button>

      <Show
        when={run()}
        fallback={
          <Show
            when={detail.isError}
            fallback={
              <Show when={detail.isLoading}>
                <div class="flex items-center gap-2 text-sm text-muted-foreground">
                  <Spinner /> <T>Loading run…</T>
                </div>
              </Show>
            }
          >
            <div class="rounded-lg border border-destructive/40 bg-destructive/10 p-3">
              <RunUnavailable
                error={detail.error}
                subject="run"
                where="Workflows › scheduled run"
                onRetry={() => void detail.refetch()}
              />
            </div>
          </Show>
        }
      >
        {/* Header: status + when. A multi-step workflow's trigger run defers
            to the dispatched run below, which carries its own status, timing
            and cost — two headers for one run disagreed with each other. */}
        <Show when={!dispatchedRunId()}>
          <div class="flex flex-wrap items-center gap-2">
            <StatusBadge status={run()!.status} />
            <span class="text-xs text-muted-foreground">
              {t(triggerLabel(run()!.trigger))} ·{" "}
              <T>
                started <Var>{fmtDateTime(run()!.startedAt)}</Var>
              </T>
              <Show when={run()!.finishedAt}>
                {" · "}
                <T>
                  finished <Var>{fmtDateTime(run()!.finishedAt)}</Var>
                </T>
              </Show>
            </span>
          </div>
        </Show>

        <Show when={run()!.errorMessage}>
          <div class="rounded-md border border-destructive/40 bg-destructive/10 p-2.5 text-sm text-destructive">
            <span class="font-medium">
              {run()!.errorCode || t(msg("error"))}:
            </span>{" "}
            {readableRunError(run()!.errorMessage)}
          </div>
        </Show>

        {/* Parked actions awaiting approval */}
        <Show when={pending().length > 0}>
          <section>
            <h4 class="mb-1 text-sm font-medium">
              <T>Awaiting your approval</T>
            </h4>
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
                      <Show
                        when={
                          a.summary ===
                          "Waiting for a trusted device · " + a.toolName
                        }
                        fallback={
                          <Button
                            size="sm"
                            onClick={() => act(a, true)}
                            disabled={!!resolving()}
                          >
                            <Show
                              when={
                                resolving()?.id === a.id && resolving()?.apply
                              }
                              fallback={
                                <>
                                  <Check size={14} /> <T>Apply</T>
                                </>
                              }
                            >
                              <LoaderCircle
                                size={14}
                                aria-hidden="true"
                                class="shrink-0 motion-safe:animate-spin"
                              />{" "}
                              <T>Applying…</T>
                            </Show>
                          </Button>
                        }
                      >
                        <Show
                          when={a.toolName === "search_memories"}
                          fallback={
                            <p>
                              <T>
                                This action needs a supported device. Cloud
                                approval is unavailable.
                              </T>
                            </p>
                          }
                        >
                          <DeviceRecall
                            action={a}
                            done={() => void detail.refetch()}
                          />
                        </Show>
                      </Show>{" "}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => act(a, false)}
                        disabled={!!resolving()}
                      >
                        <Show
                          when={resolving()?.id === a.id && !resolving()?.apply}
                          fallback={
                            <>
                              <X size={14} /> <T>Reject</T>
                            </>
                          }
                        >
                          <LoaderCircle
                            size={14}
                            aria-hidden="true"
                            class="shrink-0 motion-safe:animate-spin"
                          />{" "}
                          <T>Rejecting…</T>
                        </Show>
                      </Button>
                    </div>
                  </div>
                )}
              </For>
            </div>
          </section>
        </Show>

        {/* A scheduled multi-step workflow does its work in a separate run: this
            one only fired the trigger, and its raw output is the internal
            "Dispatched recipe run <id>" line. Render the run that actually did
            the work instead, so the steps, cost, and parked actions are here
            rather than at the end of an id the user cannot follow. */}
        <Show
          when={dispatchedRunId()}
          fallback={
            <Show when={run()!.output}>
              <section>
                <h4 class="mb-1 text-sm font-medium">
                  <T>Output</T>
                </h4>
                <Show when={run()!.trigger === "scheduled"}>
                  <ScheduledSourceNotice />
                </Show>
                <div class="text-base leading-relaxed wrap-anywhere">
                  <MarkdownRenderer>{run()!.output}</MarkdownRenderer>
                </div>
              </section>
            </Show>
          }
        >
          {/* The dispatched run was recorded as "scheduled" because this run
              fired it; say who actually started it. */}
          <RecipeRunDetail
            runId={dispatchedRunId()!}
            trigger={run()!.trigger}
          />
        </Show>

        <Show when={!dispatchedRunId()}>
          {/* Usage metrics */}
          <div class="grid grid-cols-3 gap-2 text-sm">
            <Metric
              label={t(msg("Cost"))}
              value={fmtCost(run()!.costMillicents)}
            />
            <Metric
              label={t(msg("Input tokens"))}
              value={run()!.inputTokens.toLocaleString()}
            />
            <Metric
              label={t(msg("Output tokens"))}
              value={run()!.outputTokens.toLocaleString()}
            />
          </div>
        </Show>

        {/* Resolved actions (audit) */}
        <Show when={resolved().length > 0}>
          <section>
            <h4 class="mb-1 text-sm font-medium">
              <T>Resolved actions</T>
            </h4>
            <div class="flex flex-col gap-1">
              <For each={resolved()}>
                {(a) => (
                  <div class="rounded border border-border px-2 py-1 text-xs">
                    <div class="flex items-center justify-between gap-2">
                      <span class="font-mono">{a.toolName}</span>
                      <StatusBadge status={a.status} />
                    </div>
                    <Show
                      when={
                        a.toolName === "search_memories" &&
                        a.status === "applied" &&
                        a.runId === props.runId
                      }
                    >
                      <ScheduledRecall action={a} />
                    </Show>
                  </div>
                )}
              </For>
            </div>
          </section>
        </Show>

        {/* Event timeline: raw events are for debugging, so collapsed. */}
        <details>
          <summary class="mb-1 cursor-pointer text-sm font-medium">
            <T>Activity</T>
          </summary>
          <Show
            when={events().length > 0}
            fallback={
              <p class="text-xs text-muted-foreground">
                <T>No events recorded.</T>
              </p>
            }
          >
            <ul class="flex flex-col gap-1.5">
              <For each={events()}>
                {(e) => (
                  <Show
                    when={e.eventType === "agent_turn"}
                    fallback={
                      <li class="flex items-baseline gap-2 text-xs">
                        <span class="shrink-0 tabular-nums text-muted-foreground">
                          {new Date(e.createdAt).toLocaleTimeString()}
                        </span>
                        <span class="font-medium">{e.eventType}</span>
                        <Show when={e.payload}>
                          <span class="truncate text-muted-foreground">
                            {(e.eventType === "model_routing" &&
                              modelRoutingSummary(e.payload, t)) ||
                              JSON.stringify(e.payload)}
                          </span>
                        </Show>
                      </li>
                    }
                  >
                    <AgentTurnEvent
                      createdAt={e.createdAt}
                      payload={e.payload}
                    />
                  </Show>
                )}
              </For>
            </ul>
          </Show>
        </details>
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
