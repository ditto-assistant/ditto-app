import { ArrowLeft, Check, CheckCheck, X } from "lucide-solid"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import type {
  RecipeProposedAction,
  RecipeRun,
  RecipeRunEvent,
  RecipeStepRun,
} from "@/api/recipes"
import { AgentTurnEvent } from "@/components/automations/AgentTurnEvent"
import { Button } from "@/components/ui/button"
import Spinner from "@/components/ui/Spinner"
import {
  useRecipe,
  useRecipeRunDetail,
  useResolveRecipeAction,
} from "@/hooks/useRecipes"
import { msg, T, useT, Var } from "@/i18n"
import {
  fmtCost,
  fmtDateTime,
  StatusBadge,
} from "@/components/automations/automationsShared"
import { triggerLabel } from "@/components/recipes/recipeLabels"
import {
  type CanvasHighlight,
  RecipeCanvas,
  recipeToCanvasEdges,
  recipeToCanvasNodes,
} from "./RecipeCanvas"

/**
 * RecipeRunDetail makes one recipe run observable: overall status, usage, the
 * per-step timeline (each step's status, output, tokens/cost), and any
 * destructive/outbound actions a step parked — which the user can Apply (runs
 * the tool now and resumes the run) or Reject.
 */
export const RecipeRunDetail: Component<{
  runId: string
  // Omitted when this is embedded inside another run's detail (a scheduled
  // workflow's trigger run), which supplies its own back affordance.
  onBack?: () => void
  // Who started the run, when an embedding run knows better than the record:
  // a one-step workflow's trigger run dispatches this run as "scheduled" even
  // when the user pressed Run now.
  trigger?: RecipeRun["trigger"]
}> = (props) => {
  const t = useT()
  const detail = useRecipeRunDetail(() => props.runId)
  // Guard the key accessor: reading detail.data while the run is still pending
  // suspends the whole Settings pane. Resolve the recipe id only once the run
  // has loaded.
  const recipe = useRecipe(() =>
    detail.isSuccess ? detail.data?.recipeId : undefined
  )
  const resolve = useResolveRecipeAction()
  const [resolvingId, setResolvingId] = createSignal<string | null>(null)

  const run = () => (detail.isPending ? undefined : detail.data)
  const steps = () => (detail.isPending ? [] : (detail.data?.stepRuns ?? []))
  const actions = () => (detail.isPending ? [] : (detail.data?.actions ?? []))
  // The run timeline. Recipe runs previously emitted NO events at all, so even a
  // healthy workflow showed nothing about what it did; the backend now records
  // each model turn, tool call and parked action against the step that produced
  // it. Grouped by step below — recipe events carry stepRunId, which the
  // automation timeline has no equivalent for.
  const events = () => (detail.isPending ? [] : (detail.data?.events ?? []))
  const eventsByStep = createMemo(() => {
    const m = new Map<string, RecipeRunEvent[]>()
    for (const e of events()) {
      const k = e.stepRunId ?? ""
      const list = m.get(k)
      if (list) list.push(e)
      else m.set(k, [e])
    }
    return m
  })
  // Run-level events (no stepRunId) have no step to nest under.
  const runLevelEvents = () => eventsByStep().get("") ?? []

  // Executed-path highlight over the recipe graph: which nodes ran (and how many
  // times, for loops), which failed, and which edges the executor followed.
  const highlight = createMemo<CanvasHighlight>(() => {
    const done = new Set<string>()
    const failed = new Set<string>()
    const takenEdgeIds = new Set<string>()
    const iterations: Record<string, number> = {}
    for (const sr of steps()) {
      if (!sr.stepId) continue
      iterations[sr.stepId] = (iterations[sr.stepId] ?? 0) + 1
      if (sr.status === "failed") failed.add(sr.stepId)
      else if (sr.status !== "skipped") done.add(sr.stepId)
      if (sr.edgeTaken) takenEdgeIds.add(sr.edgeTaken)
    }
    return {
      doneNodeIds: done,
      failedNodeIds: failed,
      takenEdgeIds,
      iterations,
    }
  })
  // Guard on isSuccess before reading recipe.data — an unguarded read here
  // suspends to the app-wide boundary while the recipe is still loading.
  const canvasNodes = createMemo(() =>
    recipe.isSuccess ? recipeToCanvasNodes(recipe.data, t) : []
  )
  const canvasEdges = createMemo(() =>
    recipe.isSuccess ? recipeToCanvasEdges(recipe.data) : []
  )
  const pending = createMemo(() =>
    actions().filter((a) => a.status === "pending")
  )
  const resolved = createMemo(() =>
    actions().filter((a) => a.status !== "pending")
  )

  const act = (a: RecipeProposedAction, apply: boolean, always = false) => {
    setResolvingId(a.id)
    resolve.mutate(
      { actionId: a.id, apply, always, runId: props.runId },
      { onSettled: () => setResolvingId(null) }
    )
  }
  // How many pending calls share this one's tool: "Always allow" answers them
  // all, which is the difference between one click and twelve.
  const sameTool = (a: RecipeProposedAction) =>
    pending().filter((p) => p.toolName === a.toolName).length

  return (
    <div class="flex flex-col gap-4">
      <Show when={props.onBack}>
        <button
          type="button"
          class="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          onClick={() => props.onBack?.()}
        >
          <ArrowLeft size={14} /> <T>Back to workflow</T>
        </button>
      </Show>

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
        <div class="flex flex-wrap items-center gap-2">
          <StatusBadge status={run()!.status} />
          <span class="text-xs text-muted-foreground">
            {t(triggerLabel(props.trigger ?? run()!.trigger))} ·{" "}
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
            {run()!.errorMessage}
          </div>
        </Show>

        {/* Parked actions awaiting approval — resolving all of them resumes the
            suspended run from the next step. */}
        <Show when={pending().length > 0}>
          <section>
            <h4 class="mb-1 text-sm font-medium">
              <T>Awaiting your approval</T>
            </h4>
            <p class="mb-1.5 text-xs text-muted-foreground">
              <T>
                This workflow is paused. Applying runs the action and resumes
                the run; rejecting skips it. Always allow also lets this step
                use that tool without asking again.
              </T>
            </p>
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
                      {/* Approve, and stop asking: pre-authorizes this tool on
                          the step and clears its other parked calls. Every
                          approval being one-off is why a scheduled workflow
                          asked again on every run and nobody kept answering. */}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => act(a, true, true)}
                        disabled={resolvingId() === a.id}
                        title={t(
                          msg(
                            "Approve this, and let this step use {{tool}} without asking from now on"
                          ),
                          { tool: a.toolName }
                        )}
                      >
                        <CheckCheck size={14} />{" "}
                        <Show
                          when={sameTool(a) > 1}
                          fallback={<T>Always allow</T>}
                        >
                          <T>
                            Always allow (<Var>{String(sameTool(a))}</Var>)
                          </T>
                        </Show>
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

        {/* Flow — the same canvas as the editor, with the executed path lit up */}
        <Show when={canvasNodes().length > 0}>
          <section>
            <h4 class="mb-1 text-sm font-medium">
              <T>Flow</T>
            </h4>
            <RecipeCanvas
              nodes={canvasNodes()}
              edges={canvasEdges()}
              highlight={highlight()}
              readOnly
            />
          </section>
        </Show>

        {/* Per-step timeline */}
        <section>
          <h4 class="mb-1 text-sm font-medium">
            <T>Steps</T>
          </h4>
          <Show
            when={steps().length > 0}
            fallback={
              <p class="text-xs text-muted-foreground">
                <T>No steps have run yet.</T>
              </p>
            }
          >
            <div class="flex flex-col gap-2">
              <For each={steps()}>
                {(sr) => (
                  <StepRunCard
                    step={sr}
                    events={eventsByStep().get(sr.id) ?? []}
                  />
                )}
              </For>
            </div>
          </Show>
        </section>

        <Show when={runLevelEvents().length > 0}>
          <section>
            <h4 class="mb-1 text-sm font-medium">
              <T>Run timeline</T>
            </h4>
            <ul class="flex flex-col gap-1.5">
              <For each={runLevelEvents()}>
                {(e) => <RunEventRow event={e} />}
              </For>
            </ul>
          </section>
        </Show>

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
      </Show>
    </div>
  )
}

/**
 * RunEventRow renders one timeline entry. An agent_turn gets the rich shared
 * renderer (input context, output text, chosen tool calls); everything else —
 * tool_call, action_parked, action_auto_applied — is a compact line.
 */
const RunEventRow: Component<{ event: RecipeRunEvent }> = (props) => {
  const e = () => props.event
  return (
    <Show
      when={e().type === "agent_turn"}
      fallback={
        <li class="flex items-baseline gap-2 text-xs">
          <span class="shrink-0 tabular-nums text-muted-foreground">
            {new Date(e().createdAt).toLocaleTimeString()}
          </span>
          <span class="font-medium">{e().type}</span>
          <Show when={e().payload}>
            <span class="truncate text-muted-foreground">
              {JSON.stringify(e().payload)}
            </span>
          </Show>
        </li>
      }
    >
      <AgentTurnEvent createdAt={e().createdAt} payload={e().payload} />
    </Show>
  )
}

const StepRunCard: Component<{
  step: RecipeStepRun
  events: RecipeRunEvent[]
}> = (props) => {
  const s = () => props.step
  const [open, setOpen] = createSignal(false)
  const [showEvents, setShowEvents] = createSignal(false)
  const outputText = createMemo(() => {
    const o = s().output
    if (o == null) return ""
    return typeof o === "string" ? o : JSON.stringify(o, null, 2)
  })
  return (
    <div class="rounded-md border border-border bg-muted/30 p-2.5 text-sm">
      <button
        type="button"
        class="flex w-full items-center gap-2 text-left"
        onClick={() => setOpen((v) => !v)}
      >
        <span class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs tabular-nums text-muted-foreground">
          {s().position + 1}
        </span>
        <span class="truncate font-medium">{s().name}</span>
        <span class="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] uppercase text-primary">
          {s().kind}
        </span>
        <span class="ml-auto shrink-0">
          <StatusBadge status={s().status} />
        </span>
      </button>
      <div class="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
        <span>{fmtCost(s().costMillicents)}</span>
        <span>
          <T>
            <Var>{s().inputTokens.toLocaleString()}</Var> in
          </T>
        </span>
        <span>
          <T>
            <Var>{s().outputTokens.toLocaleString()}</Var> out
          </T>
        </span>
        <Show when={s().toolCalls > 0}>
          <span>
            <T>
              <Var>{s().toolCalls}</Var> tool calls
            </T>
          </span>
        </Show>
      </div>
      <Show when={s().errorMessage}>
        {/* A skipped step's message is the run-only-if explanation, not an error. */}
        <p
          class={
            s().status === "skipped"
              ? "mt-1 text-xs text-muted-foreground"
              : "mt-1 text-xs text-destructive"
          }
        >
          {s().errorMessage}
        </p>
      </Show>
      <Show when={outputText()}>
        <button
          type="button"
          class="mt-1 text-[11px] font-medium text-primary hover:underline"
          onClick={() => setOpen((v) => !v)}
        >
          {open() ? <T>Hide output</T> : <T>Show output</T>}
        </button>
        <Show when={open()}>
          <pre class="mt-1 max-h-56 overflow-auto whitespace-pre-wrap rounded border border-border bg-background/60 p-2 text-xs">
            {outputText()}
          </pre>
        </Show>
      </Show>
      {/* What this step actually did, collapsed by default so the step list stays
          scannable. Before the backend recorded these, a step showed only a
          status and a token count — a run that did real work and one that did
          nothing looked the same. */}
      <Show when={props.events.length > 0}>
        <button
          type="button"
          class="mt-1 text-[11px] font-medium text-primary hover:underline"
          onClick={() => setShowEvents((v) => !v)}
        >
          {showEvents() ? (
            <T>
              Hide activity (<Var>{String(props.events.length)}</Var>)
            </T>
          ) : (
            <T>
              Show activity (<Var>{String(props.events.length)}</Var>)
            </T>
          )}
        </button>
        <Show when={showEvents()}>
          <ul class="mt-1 flex flex-col gap-1.5 rounded border border-border bg-background/60 p-1.5">
            <For each={props.events}>{(e) => <RunEventRow event={e} />}</For>
          </ul>
        </Show>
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
