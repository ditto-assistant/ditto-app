import { useCreditCost } from "@/hooks/usePlanCost"
import { ScheduledSourceNotice } from "@/components/automations/ScheduledSourceNotice"
import { queryData } from "@/lib/queryData"
import { showTechnicalDetails } from "@/components/workflows/technicalDetails"
import { modelRoutingSummary } from "@/lib/autoModel"
import {
  ChevronDown,
  Circle,
  CircleAlert,
  CircleCheck,
  CirclePause,
  CircleSlash,
  CircleX,
  Code2,
  FileText,
  GitBranch,
  Hourglass,
  Layers,
  LoaderCircle,
  MessageCircleQuestion,
  Scale,
  Sparkles,
  Workflow,
} from "lucide-solid"
import {
  Component,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Match,
  Show,
  Switch,
  untrack,
} from "solid-js"
import {
  type DecisionOutcome,
  foundNothing,
  type OutlineBlock,
  pendingQuestion,
  type RecipeProposedAction,
  type RecipeRun,
  type RecipeRunEvent,
  type RecipeStepRun,
} from "@/api/recipes"
import { WorkflowOutline } from "@/components/workflows/WorkflowOutline"
import { RunQuestionForm } from "@/components/workflows/RunQuestionForm"
import {
  blockResult,
  outlineForRun,
  runAsTried,
} from "@/components/workflows/outlineResults"
import { AgentTurnEvent } from "@/components/automations/AgentTurnEvent"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import { literalTags } from "@/lib/literalTags"
import { NextStepsList } from "./NextSteps"
import Spinner from "@/components/ui/Spinner"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import {
  useAnswerRecipeRun,
  useRecipe,
  useRecipeRunDetail,
  useRecipeRuns,
  useResolveRecipeAction,
  useRunRecipeNow,
} from "@/hooks/useRecipes"
import { msg, T, useT, Var } from "@/i18n"
import { cn } from "@/lib/utils"
import {
  ActionRow,
  BackAction,
  cardBox,
  cardTitle,
  helperText,
  itemTitle,
  PrimaryAction,
  SecondaryAction,
  sectionHeading,
  TextAction,
  textActionLook,
  viewStack,
  viewTitle,
} from "@/components/workflows/WorkflowActions"
import { AddCreditsAction } from "@/components/workflows/AddCreditsAction"
import { AccountReach } from "@/components/apps/ConnectionReach"
import { ReconnectAppAction } from "@/components/workflows/ReconnectAppAction"
import { RunUnavailable } from "@/components/workflows/RunUnavailable"
import {
  fmtDateTime,
  StatusBadge,
} from "@/components/automations/automationsShared"
import {
  type CanvasHighlight,
  RecipeCanvas,
  recipeToCanvasEdges,
  recipeToCanvasNodes,
} from "./RecipeCanvas"
import {
  ACTIVE_RUN_STATUSES,
  addCreditsFixes,
  elapsedMs,
  emptyRunTone,
  failedStepsLabel,
  fanoutNote,
  findNextSteps,
  findSavedFiles,
  firstRunCheckSummary,
  formatDuration,
  hasBranching,
  humanize,
  isFirstCompletedRun,
  outputPreview,
  outputToMarkdown,
  readableRunError,
  reconnectTarget,
  runAgainFixes,
  runDecision,
  runFailure,
  type RunInputLine,
  runInputLines,
  runInputs,
  runProgress,
  runTriggerLabel,
  selectResultStep,
  shortenText,
  stepKindLabel,
  stepToolNames,
  toolLabel,
  triggerLabel,
  upcomingSteps,
  waitsOnSubWorkflow,
} from "./runPresentation"
import { useRunClock } from "./runClock"
import type { JSX } from "@solidjs/web"

/**
 * RecipeRunDetail is the result page for one workflow run. It leads with what a
 * person came for — did it work, what did it produce, is it waiting on me — and
 * keeps the execution record (cost, tokens, the raw timeline and JSON) one
 * click away under Details:
 *
 * - header: workflow name, a plain-language status with a live clock, and who
 *   started it;
 * - while running: which step is running now, with the rest ticking off;
 * - parked actions the user can Apply (runs the tool now and resumes the run)
 *   or Reject — kept prominent, directly under the header;
 * - on completion: the final output rendered as markdown, plus any file the run
 *   saved; on failure: where it stopped and why in plain words, what to do
 *   about it, and the technical error behind "Show error details".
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
  // "Fix it" on a run that finished but found nothing (or whose first-run
  // check found something missing): open the workflow's editor asking what
  // should change, with `ask` already filled in when given.
  onFix?: (recipeId: string, ask?: string) => void
  // Open another run of this workflow: where "Run again" lands.
  onOpenRun?: (runId: string) => void
}> = (props) => {
  const t = useT()
  const fmtCost = useCreditCost()
  const detail = useRecipeRunDetail(() => props.runId)
  // Guard the key accessor: reading detail.data while the run is still pending
  // suspends the whole Settings pane. Resolve the recipe id only once the run
  // has loaded.
  const recipe = useRecipe(() =>
    detail.isSuccess ? detail.data?.recipeId : undefined
  )
  const recipeData = () => (recipe.isSuccess ? recipe.data : undefined)
  // The workflow's other runs, only to tell a first run from a later one: an
  // empty first run reads as a fault, an empty later one as a quiet week.
  const history = useRecipeRuns(() =>
    detail.isSuccess ? detail.data?.recipeId : undefined
  )
  const firstRun = () => {
    const r = run()
    if (!r) return undefined
    return isFirstCompletedRun(
      r,
      history.isSuccess ? history.data?.runs : undefined
    )
  }
  const emptyTone = () => {
    const r = run()
    return r && foundNothing(r) && !decision()
      ? emptyRunTone(r, firstRun())
      : undefined
  }
  const resolve = useResolveRecipeAction()
  const [resolving, setResolving] = createSignal<{
    actionId: string
    stepRunId: string
    toolName: string
    mode: "apply" | "always" | "reject"
    count: number
  } | null>(null)
  const answer = useAnswerRecipeRun()

  const run = () => queryData(detail)
  const steps = () => queryData(detail)?.stepRuns ?? []
  const actions = () => queryData(detail)?.actions ?? []
  // A completed run whose decision step decided what happened says that
  // instead of "found nothing": it had no usable answer, or it answered that
  // nothing needed doing.
  const decision = createMemo(() => {
    const r = run()
    return r ? runDecision(r, steps()) : null
  })
  // The workflow as an outline, when it kept its plan, and what each block
  // came back with in this run.
  // Only while the workflow is still the one this run ran (see
  // outlineForRun).
  const runOutline = () => outlineForRun(recipeData(), run(), steps())
  const outlineResult = createMemo(() => {
    const names = (recipeData()?.steps ?? []).map((s) => s.name)
    const tried = runAsTried(steps())
    return (block: OutlineBlock) => blockResult(block, tried, names)
  })
  // The run timeline. The backend records each model turn, tool call and parked
  // action against the step that produced it; recipe events carry stepRunId,
  // which the automation timeline has no equivalent for.
  const events = () => queryData(detail)?.events ?? []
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

  const status = () => run()?.status
  const isActive = () => {
    const s = status()
    return !!s && ACTIVE_RUN_STATUSES.has(s)
  }
  const now = useRunClock(() => props.runId, detail, isActive)
  const runElapsed = () => {
    const r = run()
    if (!r) return null
    // A settled run with no finish time has no honest duration.
    if (!isActive() && !r.finishedAt) return null
    // Not startedAt: the backend moves it forward on every resume and every
    // minute of work, as proof the run is alive.
    if (!isActive()) return elapsedMs(r.createdAt, r.finishedAt)
    const at = now()
    return at == null ? null : elapsedMs(r.createdAt, null, at)
  }

  const inputLines = createMemo(() => {
    const r = run()
    // The workflow says what each input is called: wait for it, or for it to
    // be gone, rather than show a name that then changes.
    return r && !recipe.isPending
      ? runInputLines(r, recipeData()?.inputSchema ?? [], t)
      : []
  })

  const trigger = () => props.trigger ?? run()?.trigger
  const progress = createMemo(() => runProgress(steps(), recipeData()))
  const upcoming = createMemo(() =>
    isActive() ? upcomingSteps(steps(), recipeData()) : []
  )
  const savedFiles = createMemo(() =>
    findSavedFiles(steps(), actions(), events())
  )
  // A run that found nothing has no result to mark, whatever its last step
  // happened to return.
  const finalStep = createMemo(() => {
    const r = run()
    return r && r.status === "completed" && !foundNothing(r)
      ? selectResultStep(steps(), savedFiles().length > 0)
      : null
  })
  // Why a failed run failed, in plain words when the backend has them, and
  // the step it stopped at as the editor numbers it.
  const failure = createMemo(() => {
    const r = run()
    return r && r.status === "failed"
      ? runFailure(r, steps(), recipeData())
      : undefined
  })
  // What to ask the editor for when the first-run check fell short; without
  // one the editor falls back to its own wording.
  const fixAsk = (r: RecipeRun): string | undefined => {
    const check = r.firstRunCheck
    return check && check.verdict !== "passed"
      ? t(
          msg(
            "The first run fell short: {{summary}} Fix the workflow so it does all of it."
          ),
          { summary: firstRunCheckSummary(check, t) }
        )
      : undefined
  }
  const fix = (r: RecipeRun) => {
    const ask = fixAsk(r)
    if (ask) props.onFix?.(r.recipeId, ask)
    else props.onFix?.(r.recipeId)
  }
  // Running it again, with the inputs this run had, when that is the remedy.
  const rerun = useRunRecipeNow()
  // `isPending` turns true a moment after the press: too late for the second
  // click of a double-click, which would start (and charge) another run.
  let rerunStarting = false
  const runAgain = () => {
    const r = run()
    if (!r || rerunStarting) return
    rerunStarting = true
    rerun
      .mutate({
        id: r.recipeId,
        kgId: r.kgId || recipeData()?.kgId || "",
        inputs: runInputs(r),
      })
      .then((next) => props.onOpenRun?.(next.id))
      .catch(() => {})
      .finally(() => {
        rerunStarting = false
      })
  }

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
  // A drawn flow earns its space only when the graph branches, loops or fans
  // out; for a straight line the step list already says everything.
  const showFlow = createMemo(() => {
    const r = recipeData()
    return !!r && r.steps.length >= 3 && hasBranching(r)
  })
  const canvasNodes = createMemo(() =>
    showFlow() ? recipeToCanvasNodes(recipeData()!, t) : []
  )
  const canvasEdges = createMemo(() =>
    showFlow() ? recipeToCanvasEdges(recipeData()!, t) : []
  )
  const pending = createMemo(() =>
    actions().filter((a) => a.status === "pending")
  )
  const resolved = createMemo(() =>
    actions().filter((a) => a.status !== "pending")
  )
  // The question the run is stopped on, if any. Keyed by its step run below,
  // so a poll does not reset what the person has typed but a second question
  // in the same run starts clean.
  const question = createMemo(() => pendingQuestion(run()))

  // How many pending calls share this one's tool on the same step: "Always
  // allow" answers them all, which is the difference between one click and
  // twelve.
  const sameTool = (a: RecipeProposedAction) =>
    pending().filter(
      (p) => p.toolName === a.toolName && p.stepRunId === a.stepRunId
    ).length

  const act = (a: RecipeProposedAction, apply: boolean, always = false) => {
    if (resolving()) return
    const mode = !apply ? "reject" : always ? "always" : "apply"
    const count = always ? sameTool(a) : 1
    setResolving({
      actionId: a.id,
      stepRunId: a.stepRunId,
      toolName: a.toolName,
      mode,
      count,
    })
    resolve
      .mutate({ actionId: a.id, apply, always, runId: props.runId })
      .catch(() => {})
      .finally(() => {
        setResolving(null)
      })
  }

  const isActionResolving = (a: RecipeProposedAction) => {
    const r = resolving()
    if (!r) return false
    if (r.actionId === a.id) return true
    return (
      r.mode === "always" &&
      r.toolName === a.toolName &&
      r.stepRunId === a.stepRunId
    )
  }

  return (
    <div class={viewStack}>
      <Show when={props.onBack}>
        <BackAction onClick={() => props.onBack?.()}>
          <T>Back to workflow</T>
        </BackAction>
      </Show>

      <Show
        when={run()}
        fallback={
          <Show
            when={detail.isError}
            fallback={
              <Show when={detail.isPending}>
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
                where="Workflows › run"
                onRetry={() => void detail.refetch()}
              >
                <Show when={props.onBack}>
                  <SecondaryAction onClick={() => props.onBack?.()}>
                    <T>Back to workflow</T>
                  </SecondaryAction>
                </Show>
              </RunUnavailable>
            </div>
          </Show>
        }
      >
        {(r) => (
          <>
            <header class="flex flex-col gap-1">
              <h2 class={viewTitle}>
                <Show
                  when={recipeData()?.name}
                  fallback={
                    <Show
                      when={recipe.isPending}
                      fallback={<T>Workflow run</T>}
                    >
                      <span class="inline-block h-6 w-48 max-w-full animate-skeleton-pulse rounded-md bg-muted align-middle" />
                    </Show>
                  }
                >
                  {recipeData()!.name}
                </Show>
              </h2>
              <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                <RunStatusLine
                  run={r()}
                  elapsed={runElapsed()}
                  quietEmpty={emptyTone() === "quiet"}
                  decision={decision()?.outcome}
                />
                <Show when={failedStepsLabel(r(), t)}>
                  {(label) => (
                    <span
                      class="font-medium text-amber-700 dark:text-amber-400"
                      data-run-failed-steps
                    >
                      <span class="text-muted-foreground" aria-hidden="true">
                        ·{" "}
                      </span>
                      {label()}
                    </span>
                  )}
                </Show>
                <span
                  class="hidden text-muted-foreground sm:inline"
                  aria-hidden="true"
                >
                  ·
                </span>
                <span class="w-full text-muted-foreground sm:w-auto">
                  {t(
                    props.trigger
                      ? triggerLabel(props.trigger)
                      : runTriggerLabel(r())
                  )}
                  <Show when={r().startedAt ?? r().createdAt}>
                    {(at) => (
                      <>
                        {" · "}
                        <time datetime={at()} title={fmtDateTime(at())}>
                          {fmtShortDateTime(at())}
                        </time>
                      </>
                    )}
                  </Show>
                </span>
              </div>
            </header>

            {/* What this run was given, so that runs of the same workflow can
                be told apart. */}
            <Show when={inputLines().length > 0}>
              <section aria-labelledby="run-inputs-heading">
                <h3 id="run-inputs-heading" class={cn(sectionHeading, "mb-3")}>
                  <T>Inputs</T>
                </h3>
                <dl
                  class={cn("flex flex-col gap-3 text-sm", cardBox)}
                  data-testid="run-inputs"
                >
                  <For each={inputLines()} keyed={(line) => line.name}>
                    {(line) => <RunInputRow line={line()} />}
                  </For>
                </dl>
              </section>
            </Show>

            {/* A question the run is stopped on. First, like an approval:
                nothing else moves until it is answered. */}
            <Show when={question()?.stepRun.id} keyed>
              {(stepRunId) => (
                <RunQuestionForm
                  form={untrack(() => question()!.form)}
                  pending={answer.isPending}
                  onAnswer={(answers) =>
                    answer.mutate({
                      stepRunId,
                      runId: r().id,
                      recipeId: r().recipeId,
                      answers,
                    })
                  }
                />
              )}
            </Show>

            {/* Parked actions awaiting approval — resolving all of them resumes
                the suspended run from the next step. First, because nothing
                else moves until the user answers. */}
            <Show when={pending().length > 0}>
              <section
                aria-labelledby="run-approval-heading"
                class="rounded-xl border border-[color-mix(in_oklch,var(--status-warning)_45%,transparent)] bg-[color-mix(in_oklch,var(--status-warning)_10%,transparent)] p-4"
              >
                <h3
                  id="run-approval-heading"
                  class={cn("flex items-center gap-2", cardTitle)}
                >
                  <CirclePause size={18} class="text-[var(--status-warning)]" />
                  <T>Waiting for your approval</T>
                </h3>
                <p class="mt-1 text-sm text-muted-foreground">
                  <T>
                    This workflow is paused. Applying runs the action and
                    resumes the run; rejecting skips it. Always allow also lets
                    this step use that tool without asking again.
                  </T>
                </p>
                <Show when={resolving()}>
                  {(active) => (
                    <Show
                      when={active().mode === "always" && active().count > 1}
                    >
                      <div
                        role="status"
                        aria-live="polite"
                        class="mt-3 flex items-center gap-2 rounded-lg border border-border bg-background/80 px-3 py-2 text-sm text-foreground"
                      >
                        <LoaderCircle
                          size={15}
                          aria-hidden="true"
                          class="shrink-0 text-muted-foreground motion-safe:animate-spin"
                        />
                        <span>
                          <T>Applying…</T>
                          {" · "}
                          {toolLabel(active().toolName, t)} ({active().count})
                        </span>
                      </div>
                    </Show>
                  )}
                </Show>
                <div class="mt-3 flex flex-col gap-3">
                  <For each={pending()}>
                    {(a) => {
                      const context = createUniqueId()
                      const step = () =>
                        steps().find((s) => s.id === a.stepRunId)?.name
                      const busy = () => isActionResolving(a)
                      const isDirect = () => resolving()?.actionId === a.id
                      const mode = () => resolving()?.mode
                      return (
                        <div
                          class={cn(
                            "rounded-lg border border-border bg-background p-3 transition-opacity",
                            busy() && !isDirect() && "opacity-70"
                          )}
                          aria-busy={busy() ? "true" : undefined}
                        >
                          <div id={context}>
                            <p class={itemTitle}>
                              {toolLabel(a.toolName, t)}
                              <Show when={step()}> · {step()}</Show>
                            </p>
                            <Show when={a.summary}>
                              <p class="mt-1 break-words text-sm text-muted-foreground">
                                {a.summary}
                              </p>
                            </Show>
                          </div>
                          <ActionRow class="mt-3">
                            <PrimaryAction
                              aria-describedby={context}
                              onClick={() => act(a, true)}
                              disabled={!!resolving()}
                            >
                              <Show
                                when={isDirect() && mode() === "apply"}
                                fallback={<T>Apply</T>}
                              >
                                <LoaderCircle
                                  size={14}
                                  aria-hidden="true"
                                  class="shrink-0 motion-safe:animate-spin"
                                />
                                <T>Applying…</T>
                              </Show>
                            </PrimaryAction>
                            {/* Approve, and stop asking: pre-authorizes this tool
                              on the step and clears its other parked calls.
                              Every approval being one-off is why a scheduled
                              workflow asked again on every run and nobody kept
                              answering. */}
                            <SecondaryAction
                              aria-describedby={context}
                              onClick={() => act(a, true, true)}
                              disabled={!!resolving()}
                              title={t(
                                msg(
                                  "Approve this, and let this step use {{tool}} without asking from now on"
                                ),
                                { tool: toolLabel(a.toolName, t) }
                              )}
                            >
                              <Show
                                when={busy() && mode() === "always"}
                                fallback={
                                  <Show
                                    when={sameTool(a) > 1}
                                    fallback={<T>Always allow</T>}
                                  >
                                    <T>
                                      Always allow (
                                      <Var>{String(sameTool(a))}</Var>)
                                    </T>
                                  </Show>
                                }
                              >
                                <LoaderCircle
                                  size={14}
                                  aria-hidden="true"
                                  class="shrink-0 motion-safe:animate-spin"
                                />
                                <Show
                                  when={isDirect()}
                                  fallback={<T>Applying…</T>}
                                >
                                  <T>Allowing…</T>
                                </Show>
                              </Show>
                            </SecondaryAction>
                            <SecondaryAction
                              aria-describedby={context}
                              onClick={() => act(a, false)}
                              disabled={!!resolving()}
                            >
                              <Show
                                when={isDirect() && mode() === "reject"}
                                fallback={<T>Reject</T>}
                              >
                                <LoaderCircle
                                  size={14}
                                  aria-hidden="true"
                                  class="shrink-0 motion-safe:animate-spin"
                                />
                                <T>Rejecting…</T>
                              </Show>
                            </SecondaryAction>
                          </ActionRow>
                        </div>
                      )
                    }}
                  </For>
                </div>
              </section>
            </Show>

            {/* Live progress: which step is running right now. */}
            <Show
              when={
                (r().status === "running" ||
                  r().status === "pending" ||
                  (r().status === "awaiting_child" &&
                    !waitsOnSubWorkflow(r()))) &&
                pending().length === 0
              }
            >
              <RunProgressCard
                current={progress().current}
                index={progress().index}
                total={progress().total}
                completed={progress().completed}
                starting={r().status === "pending" || steps().length === 0}
              />
            </Show>

            <Show when={waitsOnSubWorkflow(r())}>
              <div
                class={cn(
                  "flex items-center gap-2 text-sm text-muted-foreground",
                  cardBox
                )}
              >
                <Hourglass size={16} />
                <T>Waiting for a sub-workflow to finish.</T>
              </div>
            </Show>

            {/* What the first-run check found: on a chat workflow's first
                completed run only. */}
            <Show when={r().firstRunCheck}>
              {(check) => (
                <p
                  class="flex items-start gap-2 text-sm"
                  data-first-run-check={check().verdict}
                >
                  <Show
                    when={check().verdict === "passed"}
                    fallback={
                      <CircleAlert
                        size={16}
                        class="mt-0.5 shrink-0 text-[var(--status-warning)]"
                        aria-hidden="true"
                      />
                    }
                  >
                    <CircleCheck
                      size={16}
                      class="mt-0.5 shrink-0 text-[var(--status-positive)]"
                      aria-hidden="true"
                    />
                  </Show>
                  <span class="min-w-0">
                    <span class="break-words">
                      {t(msg("First run check: {{summary}}"), {
                        summary: firstRunCheckSummary(check(), t),
                      })}
                    </span>
                    {/* An empty run has its own Fix it just below. */}
                    <Show
                      when={
                        check().verdict !== "passed" &&
                        props.onFix &&
                        !foundNothing(r())
                      }
                    >
                      {" "}
                      <TextAction class="ml-1" onClick={() => fix(r())}>
                        <T>Fix it</T>
                      </TextAction>
                    </Show>
                  </span>
                </p>
              )}
            </Show>

            {/* What the decision step did, when that is the story of the
                run: no usable answer (nothing that depended on it ran, and
                running it again retries it), or an answer that nothing needed
                doing (a quiet outcome, with the answer it gave). */}
            <Show when={decision()}>
              {(d) => (
                <section
                  aria-labelledby="run-decision-heading"
                  data-run-decision={d().outcome}
                  class={cn(
                    d().outcome === "unusable"
                      ? "rounded-xl border border-amber-500/40 bg-amber-500/5 p-4"
                      : cardBox
                  )}
                >
                  <h3
                    id="run-decision-heading"
                    class={cn("flex items-start gap-2", cardTitle)}
                  >
                    <Scale
                      size={18}
                      class={cn(
                        "mt-0.5 shrink-0",
                        d().outcome === "unusable"
                          ? "text-amber-600 dark:text-amber-400"
                          : "text-muted-foreground"
                      )}
                      aria-hidden="true"
                    />
                    <span class="min-w-0 break-words">
                      <Show
                        when={d().outcome === "unusable"}
                        fallback={<T>Decided nothing needed doing</T>}
                      >
                        <T>No usable decision</T>
                      </Show>
                    </span>
                  </h3>
                  <p
                    class="mt-1 break-words text-sm text-muted-foreground"
                    data-run-decision-reason
                  >
                    <Show
                      when={d().outcome === "unusable"}
                      fallback={
                        <Show
                          when={d().step?.name}
                          fallback={
                            <T>
                              The decision answered, and the path it chose had
                              nothing to run.
                            </T>
                          }
                        >
                          {(name) =>
                            t(
                              msg(
                                "“{{name}}” answered, and the path it chose had nothing to run."
                              ),
                              { name: name() }
                            )
                          }
                        </Show>
                      }
                    >
                      <Show
                        when={d().reason}
                        fallback={
                          <T>
                            The decision step didn't give a clear answer, so
                            nothing that depends on it ran. Run it again to
                            retry the decision.
                          </T>
                        }
                      >
                        {d().reason}
                      </Show>
                    </Show>
                  </p>
                  <Show
                    when={
                      d().outcome === "no_action" &&
                      d().step &&
                      outputToMarkdown(d().step?.output)
                    }
                  >
                    {(answer) => (
                      <div
                        class="mt-2 text-sm [&_.markdown-content>:first-child]:!mt-0 [&_.markdown-content>:last-child]:!mb-0"
                        data-run-decision-answer
                      >
                        <MarkdownRenderer>
                          {literalTags(answer())}
                        </MarkdownRenderer>
                      </div>
                    )}
                  </Show>
                  <Show when={d().outcome === "unusable"}>
                    <ActionRow class="mt-3">
                      <PrimaryAction
                        onClick={runAgain}
                        disabled={rerun.isPending}
                      >
                        <T>Run again</T>
                      </PrimaryAction>
                      <Show when={props.onBack}>
                        <SecondaryAction onClick={() => props.onBack?.()}>
                          <T>Open workflow</T>
                        </SecondaryAction>
                      </Show>
                    </ActionRow>
                  </Show>
                </section>
              )}
            </Show>

            {/* Finished with nothing to show. A first run (or one whose check
                failed) says so plainly with the way to fix it; a later run
                doesn't assume anything is wrong. */}
            <Show when={emptyTone()}>
              {(tone) => (
                <section
                  aria-label={
                    tone() === "quiet"
                      ? t(msg("Finished. Nothing new this time."))
                      : t(msg("Finished, but found nothing"))
                  }
                  data-run-outcome="empty"
                  data-run-empty-tone={tone()}
                  class={cardBox}
                >
                  <p class="text-sm text-muted-foreground">
                    <Show
                      when={tone() === "fault"}
                      fallback={
                        <T>
                          It ran to the end and there was nothing new to show.
                          If you expected results, Ditto can change the
                          workflow.
                        </T>
                      }
                    >
                      <T>
                        It ran to the end without anything to show. Ditto can
                        change the workflow so it finds results.
                      </T>
                    </Show>
                  </p>
                  <Show when={props.onFix}>
                    <ActionRow class="mt-3">
                      <Show
                        when={tone() === "fault"}
                        fallback={
                          <TextAction onClick={() => fix(r())}>
                            <T>Fix it</T>
                          </TextAction>
                        }
                      >
                        <PrimaryAction onClick={() => fix(r())}>
                          <T>Fix it</T>
                        </PrimaryAction>
                      </Show>
                    </ActionRow>
                  </Show>
                </section>
              )}
            </Show>

            {/* What it comes down to, before the whole result. */}
            <Show when={r().status === "completed" ? r().brief : undefined}>
              {(brief) => (
                <section
                  aria-label={t(msg("In short"))}
                  data-run-brief
                  class="space-y-3"
                >
                  <p class="text-lg font-medium leading-snug break-words">
                    {brief().headline}
                  </p>
                  <Show when={brief().changes.length > 0}>
                    <div>
                      <h3 class={cn(sectionHeading, "mb-1.5")}>
                        <T>Changed since the last run</T>
                      </h3>
                      <ul class="list-disc space-y-1 pl-5 text-sm">
                        <For each={brief().changes}>
                          {(change) => <li class="break-words">{change}</li>}
                        </For>
                      </ul>
                    </div>
                  </Show>
                  <Show when={brief().next}>
                    <p class="text-sm break-words">
                      <span class="font-medium">
                        <T>Next step:</T>
                      </span>{" "}
                      {brief().next}
                    </p>
                  </Show>
                </section>
              )}
            </Show>

            {/* The result, first. */}
            <Show when={r().status === "completed" && !foundNothing(r())}>
              <section aria-labelledby="run-result-heading">
                <h3 id="run-result-heading" class={cn(sectionHeading, "mb-3")}>
                  <T>Result</T>
                </h3>
                <Show
                  when={
                    (trigger() === "scheduled" || trigger() === "repeat") &&
                    finalStep()
                  }
                >
                  <ScheduledSourceNotice />
                </Show>
                <Show when={savedFiles().length > 0}>
                  <SavedFilesList files={savedFiles()} class="mb-2" />
                </Show>
                <Show when={finalStep() || savedFiles().length === 0}>
                  <div class={cardBox}>
                    <Show
                      when={finalStep()}
                      fallback={
                        <p class="text-sm text-muted-foreground">
                          <T>This run finished without producing any output.</T>
                        </p>
                      }
                    >
                      {(fs) => (
                        <div class="text-base leading-relaxed [&_.markdown-content>:first-child]:!mt-0 [&_.markdown-content>:last-child]:!mb-0">
                          <MarkdownRenderer>
                            {literalTags(outputToMarkdown(fs().output))}
                          </MarkdownRenderer>
                        </div>
                      )}
                    </Show>
                  </div>
                </Show>
                <NextStepsList steps={findNextSteps(steps())} inChat={false} />
              </section>
            </Show>

            <Show when={r().status !== "completed" && savedFiles().length > 0}>
              <section aria-labelledby="run-files-heading">
                <h3 id="run-files-heading" class={cn(sectionHeading, "mb-3")}>
                  <T>Saved files</T>
                </h3>
                <SavedFilesList files={savedFiles()} />
              </section>
            </Show>

            <Show when={failure()}>
              {(f) => (
                <section
                  aria-labelledby="run-failure-heading"
                  data-run-failure={f().code || "other"}
                  class="rounded-xl border border-destructive/40 bg-destructive/5 p-4"
                >
                  <h3
                    id="run-failure-heading"
                    class={cn("flex items-start gap-2", cardTitle)}
                  >
                    <CircleX
                      size={18}
                      class="mt-0.5 shrink-0 text-destructive"
                      aria-hidden="true"
                    />
                    <span class="min-w-0 break-words">
                      <Show
                        when={f().step}
                        fallback={<T>This run didn't finish.</T>}
                      >
                        {(at) =>
                          t(
                            msg("This run stopped at step {{n}}: “{{name}}”."),
                            { n: at().number, name: at().name }
                          )
                        }
                      </Show>
                    </span>
                  </h3>
                  {/* The backend's plain reason says what happened and what to
                      do. Without one, point at the workflow. */}
                  <p
                    class="mt-1 break-words text-sm text-muted-foreground"
                    data-run-failure-reason
                  >
                    <Show
                      when={f().reason}
                      fallback={
                        <Show
                          when={f().codeStep}
                          fallback={
                            <T>
                              Check that step's instructions and tools in the
                              workflow, then run it again. The error details say
                              exactly what went wrong.
                            </T>
                          }
                        >
                          <T>
                            Check that step's code in the workflow, then run it
                            again. The error details say exactly what went
                            wrong.
                          </T>
                        </Show>
                      }
                    >
                      {f().reason}
                    </Show>
                  </p>
                  <Show
                    when={addCreditsFixes(f())}
                    fallback={
                      <Show
                        when={runAgainFixes(f())}
                        fallback={
                          <Show
                            when={reconnectTarget(f())}
                            fallback={
                              <Show when={props.onBack}>
                                <ActionRow class="mt-3">
                                  <PrimaryAction
                                    onClick={() => props.onBack?.()}
                                  >
                                    <T>Open workflow</T>
                                  </PrimaryAction>
                                </ActionRow>
                              </Show>
                            }
                          >
                            {(target) => (
                              // Nothing in the workflow needs fixing: the app's
                              // connection does.
                              <>
                                <ActionRow class="mt-3">
                                  <ReconnectAppAction
                                    target={target()}
                                    primary
                                  />
                                  <Show when={props.onBack}>
                                    <SecondaryAction
                                      onClick={() => props.onBack?.()}
                                    >
                                      <T>Open workflow</T>
                                    </SecondaryAction>
                                  </Show>
                                </ActionRow>
                                <AccountReach class="mt-3" />
                              </>
                            )}
                          </Show>
                        }
                      >
                        <ActionRow class="mt-3">
                          <PrimaryAction
                            onClick={runAgain}
                            disabled={rerun.isPending}
                          >
                            <T>Run again</T>
                          </PrimaryAction>
                          <Show when={props.onBack}>
                            <SecondaryAction onClick={() => props.onBack?.()}>
                              <T>Open workflow</T>
                            </SecondaryAction>
                          </Show>
                        </ActionRow>
                      </Show>
                    }
                  >
                    {/* The workflow is fine: the account can't pay for it. */}
                    <ActionRow class="mt-3">
                      <AddCreditsAction primary />
                      <SecondaryAction
                        onClick={runAgain}
                        disabled={rerun.isPending}
                      >
                        <T>Run again</T>
                      </SecondaryAction>
                    </ActionRow>
                  </Show>
                  <Show when={f().detail}>
                    <Disclosure
                      show={t(msg("Show error details"))}
                      hide={t(msg("Hide error details"))}
                      class="mt-3"
                    >
                      <pre class="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-background p-3 font-mono text-xs text-muted-foreground">
                        {f().detail}
                      </pre>
                    </Disclosure>
                  </Show>
                </section>
              )}
            </Show>

            <Show when={r().status === "cancelled"}>
              <div
                class={cn(
                  "flex items-center gap-2 text-sm text-muted-foreground",
                  cardBox
                )}
              >
                <CircleSlash size={16} />
                <T>This run was cancelled before it finished.</T>
              </div>
            </Show>

            {/* What the workflow does, sentence by sentence, with what each
                part came back with in this run. Only a workflow that kept its
                plan has an outline to show here. */}
            <Show when={runOutline()}>
              {(blocks) => (
                <section aria-labelledby="run-outline-heading">
                  <h3
                    id="run-outline-heading"
                    class={cn(sectionHeading, "mb-3")}
                  >
                    <T>What it did</T>
                  </h3>
                  <WorkflowOutline
                    blocks={blocks()}
                    aria-labelledby="run-outline-heading"
                    resultFor={outlineResult()}
                    real
                  />
                </section>
              )}
            </Show>

            {/* Steps: what ran, how long each took, what each produced. */}
            <section aria-labelledby="run-steps-heading">
              <h3 id="run-steps-heading" class={cn(sectionHeading, "mb-3")}>
                <T>Steps</T>
              </h3>
              <Show
                when={steps().length > 0 || upcoming().length > 0}
                fallback={
                  <p class="text-sm text-muted-foreground">
                    <T>No steps have run yet.</T>
                  </p>
                }
              >
                <ol class="flex flex-col overflow-hidden rounded-xl border border-border bg-card">
                  <For each={steps()}>
                    {(sr) => (
                      <StepRow
                        step={sr}
                        events={eventsByStep().get(sr.id) ?? []}
                        now={now() ?? 0}
                        isResult={finalStep()?.id === sr.id}
                        runFailed={r().status === "failed"}
                      />
                    )}
                  </For>
                  <For each={upcoming()}>
                    {(st) => (
                      <li class="flex min-h-12 items-center gap-3 border-t border-border px-4 py-3 text-sm text-muted-foreground first:border-t-0">
                        <Circle size={18} class="shrink-0 opacity-50" />
                        <span class="min-w-0 flex-1 truncate">{st.name}</span>
                        <span class="shrink-0 text-xs">
                          <T>Up next</T>
                        </span>
                      </li>
                    )}
                  </For>
                </ol>
              </Show>
            </section>

            {/* Flow — the same canvas as the editor, with the executed path lit
                up. Only for graphs that branch; below the result, compact. */}
            <Show when={canvasNodes().length > 0}>
              <section aria-labelledby="run-flow-heading">
                <h3 id="run-flow-heading" class={cn(sectionHeading, "mb-3")}>
                  <T>Flow</T>
                </h3>
                <RecipeCanvas
                  nodes={canvasNodes()}
                  edges={canvasEdges()}
                  highlight={highlight()}
                  density="compact"
                  readOnly
                />
              </section>
            </Show>

            {/* Everything technical: usage, raw timestamps, per-step activity,
                the run timeline and resolved actions. */}
            <Disclosure
              show={t(msg("Show details"))}
              hide={t(msg("Hide details"))}
              class="border-t border-border pt-3"
            >
              <div class="flex flex-col gap-4">
                <div class="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                  <Metric
                    label={t(msg("Cost"))}
                    value={fmtCost(r().costMillicents)}
                  />
                  <Metric
                    label={t(msg("Input tokens"))}
                    value={r().inputTokens.toLocaleString()}
                  />
                  <Metric
                    label={t(msg("Output tokens"))}
                    value={r().outputTokens.toLocaleString()}
                  />
                  <Metric
                    label={t(msg("Duration"))}
                    value={
                      runElapsed() == null ? "—" : formatDuration(runElapsed()!)
                    }
                  />
                </div>
                <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                  <dt class="text-muted-foreground">
                    <T>Status</T>
                  </dt>
                  <dd>
                    <StatusBadge status={r().status} />
                  </dd>
                  <dt class="text-muted-foreground">
                    <T>Trigger</T>
                  </dt>
                  <dd>
                    {t(
                      props.trigger
                        ? triggerLabel(props.trigger)
                        : runTriggerLabel(r())
                    )}
                  </dd>
                  <dt class="text-muted-foreground">
                    <T>Started</T>
                  </dt>
                  <dd>{fmtDateTime(r().startedAt)}</dd>
                  <dt class="text-muted-foreground">
                    <T>Finished</T>
                  </dt>
                  <dd>{fmtDateTime(r().finishedAt)}</dd>
                  <dt class="text-muted-foreground">
                    <T>Run ID</T>
                  </dt>
                  <dd class="break-all font-mono">{r().id}</dd>
                </dl>

                <Show when={steps().length > 0}>
                  <div class="flex flex-col gap-2">
                    <h4 class={sectionHeading}>
                      <T>Step usage</T>
                    </h4>
                    <For each={steps()}>
                      {(sr) => (
                        <StepTechnical
                          step={sr}
                          events={eventsByStep().get(sr.id) ?? []}
                        />
                      )}
                    </For>
                  </div>
                </Show>

                <Show when={runLevelEvents().length > 0}>
                  <div class="flex flex-col gap-1.5">
                    <h4 class={sectionHeading}>
                      <T>Run timeline</T>
                    </h4>
                    <ul class="flex flex-col gap-1.5">
                      <For each={runLevelEvents()}>
                        {(e) => <RunEventRow event={e} />}
                      </For>
                    </ul>
                  </div>
                </Show>

                <Show when={resolved().length > 0}>
                  <div class="flex flex-col gap-1">
                    <h4 class={sectionHeading}>
                      <T>Resolved actions</T>
                    </h4>
                    <For each={resolved()}>
                      {(a) => (
                        <div class="flex items-center justify-between gap-2 rounded-lg border border-border px-2 py-1 text-xs">
                          <span title={a.toolName}>
                            {toolLabel(a.toolName, t)}
                          </span>
                          <StatusBadge status={a.status} />
                        </div>
                      )}
                    </For>
                  </div>
                </Show>
              </div>
            </Disclosure>
          </>
        )}
      </Show>
    </div>
  )
}

/** "Sep 27, 3:01 PM" — the full timestamp stays on the element's title. */
function fmtShortDateTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })
}

/** The headline status: an icon plus words, never color alone. */
const RunStatusLine: Component<{
  run: RecipeRun
  elapsed: number | null
  // An empty run that isn't a fault: a later run with nothing new.
  quietEmpty?: boolean
  // What its decision step did, when that is why the run looks as it does.
  decision?: DecisionOutcome
}> = (props) => {
  const dur = () => (props.elapsed == null ? "" : formatDuration(props.elapsed))
  return (
    <span class="inline-flex items-center gap-1.5 font-medium" role="status">
      <Switch
        fallback={
          <>
            <LoaderCircle
              size={16}
              class="text-muted-foreground motion-safe:animate-spin"
            />
            <Show when={dur()} fallback={<T>Running…</T>}>
              <T>
                Running… <Var>{dur()}</Var>
              </T>
            </Show>
          </>
        }
      >
        <Match when={props.run.status === "pending"}>
          <LoaderCircle
            size={16}
            class="text-muted-foreground motion-safe:animate-spin"
          />
          <T>Starting…</T>
        </Match>
        <Match when={props.decision === "unusable"}>
          <CircleAlert size={16} class="text-[var(--status-warning)]" />
          <T>Finished without a usable decision</T>
        </Match>
        <Match when={props.decision === "no_action"}>
          <CircleCheck size={16} class="text-muted-foreground" />
          <T>Finished. Nothing needed doing.</T>
        </Match>
        <Match when={foundNothing(props.run) && props.quietEmpty}>
          <CircleCheck size={16} class="text-muted-foreground" />
          <T>Finished. Nothing new this time.</T>
        </Match>
        <Match when={foundNothing(props.run)}>
          <CircleAlert size={16} class="text-[var(--status-warning)]" />
          <T>Finished, but found nothing</T>
        </Match>
        <Match when={props.run.status === "completed"}>
          <Show
            when={props.run.failedSteps}
            fallback={
              <CircleCheck size={16} class="text-[var(--status-positive)]" />
            }
          >
            <CircleAlert size={16} class="text-amber-700 dark:text-amber-400" />
          </Show>
          <Show when={dur()} fallback={<T>Completed</T>}>
            <T>
              Completed in <Var>{dur()}</Var>
            </T>
          </Show>
        </Match>
        <Match when={props.run.status === "failed"}>
          <CircleX size={16} class="text-destructive" />
          <Show when={dur()} fallback={<T>Failed</T>}>
            <T>
              Failed after <Var>{dur()}</Var>
            </T>
          </Show>
        </Match>
        <Match when={props.run.status === "cancelled"}>
          <CircleSlash size={16} class="text-muted-foreground" />
          <T>Cancelled</T>
        </Match>
        <Match when={props.run.status === "awaiting_approval"}>
          <CirclePause size={16} class="text-[var(--status-warning)]" />
          <T>Waiting for your approval</T>
        </Match>
        <Match when={props.run.status === "awaiting_input"}>
          <CirclePause size={16} class="text-[var(--status-warning)]" />
          <T>Waiting for your answer</T>
        </Match>
        <Match when={waitsOnSubWorkflow(props.run)}>
          <Hourglass size={16} class="text-muted-foreground" />
          <T>Waiting on a sub-workflow</T>
        </Match>
      </Switch>
    </span>
  )
}

/** Step N of M with a segmented bar; the current segment breathes. */
const RunProgressCard: Component<{
  current: RecipeStepRun | null
  index: number
  total: number
  completed: number
  starting: boolean
}> = (props) => {
  const segments = () =>
    Array.from({ length: props.total }, (_, i) =>
      i < props.completed ? "done" : i === props.index - 1 ? "now" : "todo"
    )
  return (
    <section class={cardBox} aria-live="polite">
      <div class="flex items-center gap-3">
        <span class="relative flex size-3 shrink-0" aria-hidden="true">
          <span class="absolute inline-flex size-full rounded-full bg-foreground/40 motion-safe:animate-ping" />
          <span class="relative inline-flex size-3 rounded-full bg-foreground" />
        </span>
        <div class="min-w-0 flex-1">
          <p class="text-xs font-medium text-muted-foreground">
            <Show when={!props.starting} fallback={<T>Getting started</T>}>
              <Show
                when={props.total > 0}
                fallback={
                  <T>
                    Step <Var>{String(props.index)}</Var>
                  </T>
                }
              >
                <T>
                  Step <Var>{String(props.index)}</Var> of{" "}
                  <Var>{String(props.total)}</Var>
                </T>
              </Show>
            </Show>
          </p>
          <p class="truncate text-base font-semibold">
            <Show
              when={props.current}
              fallback={<T>Preparing the next step…</T>}
            >
              {props.current!.name}
            </Show>
          </p>
        </div>
      </div>
      <Show when={props.total > 0}>
        <div class="mt-3 flex gap-1" aria-hidden="true">
          <For each={segments()}>
            {(s) => (
              <span
                class={cn(
                  "h-1.5 flex-1 rounded-full",
                  s === "done" && "bg-foreground",
                  s === "now" &&
                    "bg-foreground/50 motion-safe:animate-skeleton-pulse",
                  s === "todo" && "bg-muted"
                )}
              />
            )}
          </For>
        </div>
      </Show>
    </section>
  )
}

const SavedFilesList: Component<{
  files: { id: string; path: string }[]
  class?: string
}> = (props) => {
  const { viewArtifact } = useArtifactViewer()
  return (
    <ul class={cn("flex flex-col gap-2", props.class)}>
      <For each={props.files}>
        {(f) => {
          const slash = f.path.lastIndexOf("/")
          return (
            <li>
              <button
                type="button"
                class={cn(
                  "flex min-h-12 w-full items-center gap-3 text-left text-sm! transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                  cardBox
                )}
                onClick={() => viewArtifact(f.id)}
              >
                <span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
                  <FileText size={16} class="text-foreground/80" />
                </span>
                <span class="min-w-0 flex-1">
                  <span class="line-clamp-2 break-all font-medium">
                    {f.path.slice(slash + 1) || f.path}
                  </span>
                  <Show when={slash > 0}>
                    <span class="block truncate text-xs text-muted-foreground">
                      <T>
                        Saved to <Var>{f.path.slice(0, slash)}</Var>
                      </T>
                    </span>
                  </Show>
                </span>
                <span class={cn(textActionLook, "shrink-0")}>
                  <T>Open</T>
                </span>
              </button>
            </li>
          )
        }}
      </For>
    </ul>
  )
}

const KIND_ICON: Record<
  string,
  Component<{ size?: number; class?: string }>
> = {
  agentic: Sparkles,
  script: Code2,
  router: GitBranch,
  fanout: Layers,
  subrecipe: Workflow,
  ask: MessageCircleQuestion,
  decision: Scale,
}

const StepStatusIcon: Component<{ status: RecipeStepRun["status"] }> = (
  props
) => (
  <Switch fallback={<Circle size={18} class="text-muted-foreground" />}>
    <Match when={props.status === "completed"}>
      <CircleCheck size={18} class="text-[var(--status-positive)]" />
    </Match>
    <Match when={props.status === "running"}>
      <LoaderCircle
        size={18}
        class="text-foreground motion-safe:animate-spin"
      />
    </Match>
    <Match when={props.status === "failed"}>
      <CircleX size={18} class="text-destructive" />
    </Match>
    <Match
      when={
        props.status === "awaiting_approval" ||
        props.status === "awaiting_input"
      }
    >
      <CirclePause size={18} class="text-[var(--status-warning)]" />
    </Match>
    <Match when={props.status === "skipped"}>
      <CircleSlash size={18} class="text-muted-foreground" />
    </Match>
  </Switch>
)

const STEP_STATUS_WORD: Record<RecipeStepRun["status"], string> = {
  pending: msg("Waiting"),
  running: msg("Running"),
  awaiting_approval: msg("Needs approval"),
  awaiting_input: msg("Needs your answer"),
  completed: msg("Done"),
  failed: msg("Failed"),
  skipped: msg("Skipped"),
}

const StepRow: Component<{
  step: RecipeStepRun
  events: RecipeRunEvent[]
  now: number
  isResult: boolean
  // Whether the whole run failed: its own card then says why.
  runFailed: boolean
}> = (props) => {
  const t = useT()
  const s = () => props.step
  const [open, setOpen] = createSignal(false)
  const bodyId = createUniqueId()
  const markdown = createMemo(() => outputToMarkdown(s().output))
  // One plain line of what the step produced; the data itself waits behind
  // "Show data" (the run's result is shown above, in full).
  const preview = createMemo(() => outputPreview(s().output))
  const tools = createMemo(() => stepToolNames(props.events))
  const leftOut = createMemo(() => fanoutNote(props.events, t))
  const KindIcon = () => KIND_ICON[s().kind] ?? Sparkles
  const duration = () => {
    const ms = elapsedMs(
      s().startedAt,
      s().status === "running" ? null : s().finishedAt,
      props.now
    )
    if (ms == null) return ""
    // A finished step with no finish time has no honest duration.
    if (s().status !== "running" && !s().finishedAt) return ""
    return formatDuration(ms)
  }
  // Skipped steps carry the run-only-if explanation, which is readable prose.
  // A failed step says why in the backend's plain sentence. Without one, a run
  // that carried on shows the error itself, since nothing else on the page
  // does; a failed run has it in its own card, behind "Show error details".
  const failed = () => s().status === "failed"
  const note = () =>
    s().status === "skipped"
      ? s().errorMessage
      : failed()
        ? s().failureReason ||
          (props.runFailed ? "" : readableRunError(s().errorMessage.trim()))
        : ""
  // Only data opens; a skipped step's reason is short enough to read in the
  // row itself.
  const expandable = () => !!markdown()
  const line = () => (failed() && note()) || preview() || note()
  return (
    <li class="border-t border-border first:border-t-0">
      <button
        type="button"
        class={cn(
          "flex min-h-12 w-full items-center gap-3 px-4 py-3 text-left text-sm!",
          expandable() ? "hover:bg-muted/40" : "cursor-default"
        )}
        aria-expanded={expandable() ? (open() ? "true" : "false") : undefined}
        aria-controls={expandable() ? bodyId : undefined}
        onClick={() => expandable() && setOpen((v) => !v)}
      >
        <span class="shrink-0" title={t(STEP_STATUS_WORD[s().status])}>
          <StepStatusIcon status={s().status} />
          <span class="sr-only">{t(STEP_STATUS_WORD[s().status])}</span>
        </span>
        <span class="min-w-0 flex-1">
          <span class={cn("block truncate", itemTitle)}>{s().name}</span>
          <Show when={line() && !open()}>
            <span
              class={cn(
                "mt-1",
                failed() && note()
                  ? "line-clamp-6 wrap-anywhere"
                  : "block truncate",
                helperText
              )}
              data-step-preview
            >
              {line()}
            </span>
          </Show>
          <Show when={leftOut()}>
            <span
              class="mt-1 block wrap-anywhere text-xs leading-snug text-amber-700 dark:text-amber-400"
              data-step-left-out
            >
              {leftOut()}
            </span>
          </Show>
          <span
            class={[
              cn("mt-1 flex min-w-0 items-center gap-1.5", helperText),
              { hidden: !!line() && !open() },
            ]}
          >
            {(() => {
              const Icon = KindIcon()
              return <Icon size={12} class="shrink-0" />
            })()}
            <Show when={showTechnicalDetails()}>
              <span class="shrink-0">{t(stepKindLabel(s().kind))}</span>
            </Show>
            <Show when={tools().length > 0}>
              <span aria-hidden="true">·</span>
              <span class="truncate">
                {tools()
                  .map((n) => toolLabel(n, t))
                  .join(", ")}
              </span>
            </Show>
          </span>
        </span>
        <span class="flex shrink-0 items-center gap-2 text-xs tabular-nums text-muted-foreground">
          <Show when={props.isResult}>
            <span class="hidden rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-foreground/80 sm:inline">
              <T>Result</T>
            </span>
          </Show>
          <Show when={s().status === "failed"}>
            <span class="font-medium text-destructive">
              <T>Failed</T>
            </span>
          </Show>
          <Show when={s().status === "awaiting_approval"}>
            <span class="font-medium text-foreground">
              <T>Needs approval</T>
            </span>
          </Show>
          <Show when={s().status === "awaiting_input"}>
            <span class="font-medium text-foreground">
              <T>Needs your answer</T>
            </span>
          </Show>
          {duration()}
          <Show when={expandable()}>
            {/* The whole row is the button; this is its text-action label. */}
            <span
              class={cn(textActionLook, "inline-flex items-center gap-0.5")}
            >
              <Show when={open()} fallback={<T>Show data</T>}>
                <T>Hide data</T>
              </Show>
              <ChevronDown
                size={14}
                aria-hidden="true"
                class={cn(
                  "transition-transform motion-reduce:transition-none",
                  open() && "rotate-180"
                )}
              />
            </span>
          </Show>
        </span>
      </button>
      <Show when={open()}>
        <div id={bodyId} class="px-4 pb-4 sm:pl-[3.25rem]">
          <Show when={markdown()}>
            <div class="max-h-96 overflow-auto rounded-lg border border-border bg-background p-3 text-sm leading-relaxed [&_.markdown-content>:first-child]:!mt-0 [&_.markdown-content>:last-child]:!mb-0">
              <MarkdownRenderer>{literalTags(markdown())}</MarkdownRenderer>
            </div>
          </Show>
        </div>
      </Show>
    </li>
  )
}

/** One step's usage and raw activity, for the Details section. */
const StepTechnical: Component<{
  step: RecipeStepRun
  events: RecipeRunEvent[]
}> = (props) => {
  const t = useT()
  const fmtCost = useCreditCost()
  const s = () => props.step
  const [showEvents, setShowEvents] = createSignal(false)
  const [showRaw, setShowRaw] = createSignal(false)
  return (
    <div class="rounded-lg border border-border p-3 text-xs">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span class="font-medium text-foreground">{s().name}</span>
        <Show when={showTechnicalDetails()}>
          <span class="text-muted-foreground">
            {t(stepKindLabel(s().kind))}
          </span>
        </Show>
        <StatusBadge status={s().status} />
      </div>
      <div class="mt-1 flex flex-wrap gap-x-3 text-muted-foreground">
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
      <Show when={s().errorMessage && s().status !== "skipped"}>
        <pre class="mt-1 whitespace-pre-wrap break-words font-mono text-destructive">
          {s().errorMessage}
        </pre>
      </Show>
      <Show when={s().output != null && typeof s().output !== "string"}>
        <ActionRow>
          <TextAction
            disclosure
            open={showRaw()}
            aria-expanded={showRaw() ? "true" : "false"}
            onClick={() => setShowRaw((v) => !v)}
          >
            <Show when={showRaw()} fallback={<T>Show raw data</T>}>
              <T>Hide raw data</T>
            </Show>
          </TextAction>
        </ActionRow>
        <Show when={showRaw()}>
          <pre class="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-background/60 p-3 font-mono">
            {JSON.stringify(s().output, null, 2)}
          </pre>
        </Show>
      </Show>
      <Show when={props.events.length > 0}>
        <ActionRow>
          <TextAction
            disclosure
            open={showEvents()}
            aria-expanded={showEvents() ? "true" : "false"}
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
          </TextAction>
        </ActionRow>
        <Show when={showEvents()}>
          <ul class="flex flex-col gap-2 rounded-lg border border-border bg-background/60 p-3">
            <For each={props.events}>{(e) => <RunEventRow event={e} />}</For>
          </ul>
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
  const t = useT()
  const payload = () => {
    const p = e().payload
    if (p == null) return ""
    // A step on Auto records which model it was given, and why, before its
    // first turn. Say it in words rather than as raw JSON.
    if (e().type === "model_routing") {
      const summary = modelRoutingSummary(p, t)
      if (summary) return summary
    }
    const s = JSON.stringify(p)
    return s === "{}" ? "" : s
  }
  return (
    <Show
      when={e().type === "agent_turn"}
      fallback={
        <li class="flex items-baseline gap-2 text-xs">
          <span class="shrink-0 tabular-nums text-muted-foreground">
            {new Date(e().createdAt).toLocaleTimeString()}
          </span>
          <span class="font-medium" title={e().type}>
            {humanize(e().type)}
          </span>
          <Show when={payload()}>
            <span class="truncate font-mono text-muted-foreground">
              {payload()}
            </span>
          </Show>
        </li>
      }
    >
      <AgentTurnEvent createdAt={e().createdAt} payload={e().payload} />
    </Show>
  )
}

/** A disclosure: its text action ("Show details") and the panel it opens. */
const Disclosure: Component<{
  show: string
  hide: string
  class?: string
  children: JSX.Element
}> = (props) => {
  const [open, setOpen] = createSignal(false)
  const panelId = createUniqueId()
  return (
    <div class={props.class}>
      <ActionRow>
        <TextAction
          disclosure
          open={open()}
          aria-expanded={open() ? "true" : "false"}
          aria-controls={panelId}
          onClick={() => setOpen((v) => !v)}
        >
          {open() ? props.hide : props.show}
        </TextAction>
      </ActionRow>
      <Show when={open()}>
        <div id={panelId} class="mt-2">
          {props.children}
        </div>
      </Show>
    </div>
  )
}

// Long enough for a paragraph; past it a pasted document would push the result
// off the page.
const INPUT_PREVIEW_MAX = 280

const RunInputRow: Component<{ line: RunInputLine }> = (props) => {
  const [open, setOpen] = createSignal(false)
  const long = () => props.line.value.length > INPUT_PREVIEW_MAX
  return (
    <div class="min-w-0">
      <dt class={helperText}>{props.line.label}</dt>
      <dd class="whitespace-pre-wrap wrap-anywhere">
        {open()
          ? props.line.value
          : shortenText(props.line.value, INPUT_PREVIEW_MAX)}
        <Show when={long()}>
          <div class="mt-1">
            <TextAction
              disclosure
              open={open()}
              aria-expanded={open() ? "true" : "false"}
              onClick={() => setOpen((v) => !v)}
            >
              <Show when={open()} fallback={<T>Show all</T>}>
                <T>Show less</T>
              </Show>
            </TextAction>
          </div>
        </Show>
      </dd>
    </div>
  )
}

const Metric: Component<{ label: string; value: string }> = (props) => (
  <div class="rounded-lg border border-border p-3">
    <div class="text-xs text-muted-foreground">{props.label}</div>
    <div class="font-medium tabular-nums">{props.value}</div>
  </div>
)
