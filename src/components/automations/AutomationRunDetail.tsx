import { ArrowLeft, Check, X } from "lucide-solid"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import type { ProposedAction } from "@/api/automations"
import { Button } from "@/components/ui/button"
import { RecipeRunDetail } from "@/components/recipes/RecipeRunDetail"
import Spinner from "@/components/ui/Spinner"
import {
  useAutomationRunDetail,
  useResolveAutomationAction,
} from "@/hooks/useAutomations"
import { msg, T, useT, Var } from "@/i18n"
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
  const t = useT()
  const detail = useAutomationRunDetail(() => props.runId)
  const resolve = useResolveAutomationAction()
  // The action currently being resolved, so only its buttons disable (not all).
  const [resolvingId, setResolvingId] = createSignal<string | null>(null)

  const run = () => (detail.isPending ? undefined : detail.data?.run)
  const events = () => (detail.isPending ? [] : (detail.data?.events ?? []))
  const actions = () => (detail.isPending ? [] : (detail.data?.actions ?? []))
  // A scheduled multi-step workflow's trigger run does no work itself: it
  // dispatches a workflow run and records "Dispatched recipe run <id>". Showing
  // that string was a dead end — the steps, output and cost all live on the
  // dispatched run — so pull its id off the event and render the real thing.
  const dispatchedRunId = createMemo<string | null>(() => {
    const e = events().find((x) => x.eventType === "recipe_dispatched")
    if (!e) return null
    const id = (e.payload as { recipe_run_id?: string } | undefined)
      ?.recipe_run_id
    return id ?? null
  })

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
            <div class="flex flex-col items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
              <span>
                <T>Couldn't load this run.</T>
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => detail.refetch()}
              >
                <T>Retry</T>
              </Button>
            </div>
          </Show>
        }
      >
        {/* Header: status + when */}
        <div class="flex flex-wrap items-center gap-2">
          <StatusBadge status={run()!.status} />
          <span class="text-xs text-muted-foreground">
            <T>
              <Var>{run()!.trigger}</Var> · started{" "}
              <Var>{fmtDateTime(run()!.startedAt)}</Var>
            </T>
            <Show when={run()!.finishedAt}>
              {" · "}
              <T>
                finished <Var>{fmtDateTime(run()!.finishedAt)}</Var>
              </T>
            </Show>
          </span>
        </div>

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

        <Show when={run()!.errorMessage}>
          <div class="rounded-md border border-destructive/40 bg-destructive/10 p-2.5 text-sm text-destructive">
            <span class="font-medium">
              {run()!.errorCode || t(msg("error"))}:
            </span>{" "}
            {run()!.errorMessage}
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
                      <Button
                        size="sm"
                        onClick={() => act(a, true)}
                        disabled={resolvingId() === a.id}
                      >
                        <Check size={14} /> <T>Apply</T>
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => act(a, false)}
                        disabled={resolvingId() === a.id}
                      >
                        <X size={14} /> <T>Reject</T>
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
                <pre class="max-h-64 overflow-auto whitespace-pre-wrap rounded-md border border-border bg-muted/40 p-3 text-sm">
                  {run()!.output}
                </pre>
              </section>
            </Show>
          }
        >
          <section>
            <h4 class="mb-1 text-sm font-medium">
              <T>Workflow run</T>
            </h4>
            <RecipeRunDetail runId={dispatchedRunId()!} />
          </section>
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
          <h4 class="mb-1 text-sm font-medium">
            <T>Timeline</T>
          </h4>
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
                            {JSON.stringify(e.payload)}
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

// An "agent_turn" event: one model call, emitted by the automation runner so the
// timeline shows what the model was given (input context) and what it produced
// (output text + the tool calls it chose, with per-call token usage), not just
// the resulting tool executions.
interface AgentTurnInputMsg {
  role?: string
  name?: string
  toolCallId?: string
  content?: string
  truncated?: boolean
}
interface AgentTurnPayload {
  turn?: number
  input?: AgentTurnInputMsg[]
  text?: string
  toolCalls?: { name?: string; arguments?: string }[]
  inputTokens?: number
  outputTokens?: number
  finishReason?: string
}

// A short, color-neutral label per input role so the transcript reads clearly.
const ROLE_LABEL: Record<string, string> = {
  system: msg("System"),
  user: msg("Goal"),
  assistant: msg("Assistant"),
  tool: msg("Tool result"),
}

const AgentTurnEvent: Component<{ createdAt: string; payload: unknown }> = (
  props
) => {
  const t = useT()
  const p = (): AgentTurnPayload =>
    (props.payload as AgentTurnPayload | undefined) ?? {}
  const tools = () => p().toolCalls ?? []
  const input = () => p().input ?? []
  const [showInput, setShowInput] = createSignal(false)
  return (
    <li class="rounded-md border border-border bg-muted/30 p-2 text-xs">
      <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <span class="shrink-0 tabular-nums text-muted-foreground">
          {new Date(props.createdAt).toLocaleTimeString()}
        </span>
        <span class="font-medium">
          <T>Model call</T>
        </span>
        <Show when={typeof p().turn === "number"}>
          <span class="text-muted-foreground">
            <T>
              turn <Var>{p().turn! + 1}</Var>
            </T>
          </span>
        </Show>
        <span class="text-muted-foreground">
          <T>
            <Var>{(p().inputTokens ?? 0).toLocaleString()}</Var> in ·{" "}
            <Var>{(p().outputTokens ?? 0).toLocaleString()}</Var> out
          </T>
        </span>
        <Show when={p().finishReason}>
          <span class="rounded bg-muted px-1 text-[10px] text-muted-foreground">
            {p().finishReason}
          </span>
        </Show>
      </div>

      {/* Input context the model was given before this call (collapsed by
          default so the timeline stays scannable). */}
      <Show when={input().length > 0}>
        <button
          type="button"
          class="mt-1 text-[11px] font-medium text-primary hover:underline"
          onClick={() => setShowInput((v) => !v)}
        >
          {showInput() ? (
            <T>
              Hide input context (<Var>{input().length}</Var>)
            </T>
          ) : (
            <T>
              Show input context (<Var>{input().length}</Var>)
            </T>
          )}
        </button>
        <Show when={showInput()}>
          <div class="mt-1 flex flex-col gap-1 rounded border border-border bg-background/60 p-1.5">
            <For each={input()}>
              {(m) => (
                <div>
                  <span class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    {ROLE_LABEL[m.role ?? ""]
                      ? t(ROLE_LABEL[m.role ?? ""])
                      : m.role}
                    <Show when={m.name}>
                      {" · "}
                      <span class="font-mono normal-case">{m.name}</span>
                    </Show>
                  </span>
                  <p class="whitespace-pre-wrap wrap-break-word text-foreground/90">
                    {m.content}
                    <Show when={m.truncated}>
                      <span class="text-muted-foreground">
                        {" "}
                        <T>…(truncated)</T>
                      </span>
                    </Show>
                  </p>
                </div>
              )}
            </For>
          </div>
        </Show>
      </Show>

      <Show when={p().text}>
        <p class="mt-1 whitespace-pre-wrap wrap-break-word text-foreground">
          {p().text}
        </p>
      </Show>
      <Show when={tools().length > 0}>
        <ul class="mt-1 flex flex-col gap-0.5">
          <For each={tools()}>
            {(t) => (
              <li class="font-mono text-muted-foreground">
                <span class="text-foreground">→ {t.name}</span>
                <Show when={t.arguments && t.arguments !== "{}"}>
                  <span class="break-all"> {t.arguments}</span>
                </Show>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </li>
  )
}
