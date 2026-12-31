import { Component, createMemo, For, onSettled, Show, untrack } from "solid-js"
import { CirclePause } from "lucide-solid"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import { NextStepsList } from "@/components/recipes/NextSteps"
import {
  ACTIVE_RUN_STATUSES,
  addCreditsFixes,
  emptyRunTone,
  findNextSteps,
  findSavedFiles,
  isFirstCompletedRun,
  outputToMarkdown,
  reconnectTarget,
  runDecision,
  runFailure,
  type SavedFile,
  selectResultStep,
  stepNumber,
  stoppedAtLine,
} from "@/components/recipes/runPresentation"
import {
  AlertTriangle,
  Check,
  FileText,
  Loader2,
} from "@/components/shell/AppIcons"
import { literalTags } from "@/lib/literalTags"
import { watchBottomEdge } from "@/lib/scrollEdges"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import {
  foundNothing,
  pendingQuestion,
  type RecipeStepRun,
} from "@/api/recipes"
import {
  useAnswerRecipeRun,
  useRecipe,
  useRecipeRunDetail,
  useRecipeRuns,
} from "@/hooks/useRecipes"
import { AddCreditsAction } from "./AddCreditsAction"
import { ReconnectAppAction } from "./ReconnectAppAction"
import { RunUnavailable } from "./RunUnavailable"
import { RunQuestionForm } from "./RunQuestionForm"
import { RunQuestionReceipt } from "./RunQuestionReceipt"
import {
  matchesWorkflowQuestion,
  type WorkflowQuestionDelivery,
} from "@/lib/workflowQuestion"
import { insetBox, SecondaryAction, textActionLook } from "./WorkflowActions"
import { openWorkflowTarget } from "./workflowNavigation"
import AgentProgressLine from "@/components/chat-message/AgentProgressLine"
import { msg, T, useT } from "@/i18n"
import { cn } from "@/lib/utils"
import { untrackedQueryData } from "@/lib/untrackedQueryData"
import { DittoHTTPError } from "@/types/errors"

// Long enough to read the gist in chat; the run page has the rest.
const PREVIEW_CHARS = 900

/**
 * A run's progress and result, shown where it was started (the chat card), so
 * running a workflow never has to leave the conversation. The full run page is
 * one click away.
 */
export const InlineRunStatus: Component<{
  recipeId: string
  runId: string
  // A delivered question owns only its own step. The original chat-started
  // card follows the whole run, including each subsequent question.
  delivery?: WorkflowQuestionDelivery
}> = (props) => {
  const t = useT()
  const run = useRecipeRunDetail(() => props.runId)
  const detail = () => {
    void props.runId
    return untrackedQueryData(run)
  }
  const data = createMemo(() => {
    const r = detail()
    if (
      run.isError &&
      run.error instanceof DittoHTTPError &&
      [401, 403, 404].includes(run.error.status)
    )
      return
    if (r?.id && r.id !== props.runId) return
    if (r?.recipeId && r.recipeId !== props.recipeId) return
    if (r && props.delivery && !matchesWorkflowQuestion(props.delivery, r))
      return
    return r
  })
  const status = () => data()?.status
  const active = () => !status() || ACTIVE_RUN_STATUSES.has(status()!)
  const steps = () => data()?.stepRuns ?? []
  const current = () =>
    steps().find(
      (s) => s.status === "running" || s.status === "awaiting_approval"
    )
  const running = () =>
    status() === "running" &&
    !pendingQuestion(data()) &&
    (!current() || current()?.status === "running")
  const saved = createMemo(() =>
    findSavedFiles(steps(), data()?.actions ?? [], data()?.events ?? [])
  )
  // What the run found worth doing next, each with its reason and a button
  // that asks Ditto to do it right here in the chat.
  const nextSteps = createMemo(() =>
    status() === "completed" ? findNextSteps(steps()) : []
  )
  const result = createMemo(() => {
    const step = selectResultStep(steps(), saved().length > 0)
    // An ask step is already shown as a receipt, never as markdown.
    // Tags are read before the cut, which may drop the end of one.
    const md =
      step && step.kind !== "ask"
        ? literalTags(outputToMarkdown(step.output))
        : ""
    return md.length > PREVIEW_CHARS
      ? md.slice(0, PREVIEW_CHARS).replace(/&(?:l|lt)?$/, "") + "…"
      : md
  })
  const open = () =>
    openWorkflowTarget({ recipeId: props.recipeId, runId: props.runId })
  // A question the run is stopped on is asked right here, so answering never
  // leaves the conversation. Keyed by its step run below: a poll does not
  // reset what the person has typed, and a later question starts clean.
  const question = createMemo(() => {
    const q = pendingQuestion(data())
    return !props.delivery || props.delivery.stepRunId === q?.stepRun.id
      ? q
      : undefined
  })
  const continuedAutomatically = (id: string) =>
    !!data()?.events?.some(
      (event) => event.stepRunId === id && event.type === "question_unanswered"
    )
  const answers = createMemo(() =>
    steps().filter(
      (step) =>
        step.kind === "ask" &&
        step.output != null &&
        (step.status === "completed" ||
          step.status === "awaiting_input" ||
          (step.status === "skipped" && continuedAutomatically(step.id))) &&
        (!props.delivery || step.id === props.delivery.stepRunId)
    )
  )
  // If the run asks again, only its latest card should carry the live
  // status, result and next steps. Prior cards keep just their own receipt.
  const earlierQuestion = createMemo(() => {
    if (!props.delivery || !data()) return false
    const latest = steps().findLast(
      (s) => s.kind === "ask" && s.status !== "skipped"
    )
    return latest && latest.id !== props.delivery.stepRunId
  })
  const hideHeader = () => !!(detail() && !data()) || !!earlierQuestion()
  const answer = useAnswerRecipeRun()
  // What its decision step did, when that is why the run looks as it does:
  // no usable answer, or an answer that nothing needed doing. Said in place
  // of "found nothing", which would send the person off to fix a workflow
  // that worked.
  const decision = createMemo(() => {
    const r = data()
    return r ? runDecision(r, steps()) : null
  })
  // A "No" may legitimately skip everything left in a run. Don't ask the
  // person to fix a workflow that finished right after their answer.
  const finishedAfterAnswer = () =>
    answers().length > 0 &&
    steps().findLast((s) => s.status !== "skipped")?.kind === "ask"
  // Completed, but with nothing to show: said so, never "Done".
  const empty = () => {
    const r = data()
    return !!r && foundNothing(r) && !decision()
  }
  // Only an empty run asks whether it was the first: a first run with
  // nothing to show reads as a fault ("Fix it"), a later one as a quiet week.
  const history = useRecipeRuns(() => (empty() ? props.recipeId : undefined))
  const quietEmpty = () => {
    const r = data()
    if (!r || !empty()) return false
    if (finishedAfterAnswer()) return true
    const first = isFirstCompletedRun(
      r,
      history.isSuccess ? history.data?.runs : undefined
    )
    return emptyRunTone(r, first) === "quiet"
  }
  const fix = () => openWorkflowTarget({ fixRecipeId: props.recipeId })
  // A run that didn't finish says why in the backend's plain sentence, else
  // where it stopped. The raw error is on the run page, under its details.
  const failure = () => {
    const r = data()
    if (!r || active() || status() === "completed") return undefined
    return runFailure(r, steps())
  }
  const failureLine = () => {
    const f = failure()
    return f ? f.reason || stoppedAtLine(f, t) : ""
  }
  // A connected app that refused for a missing permission is fixed in its
  // connection, not in the workflow: offer that here too.
  const reconnect = () => {
    const f = failure()
    return f && reconnectTarget(f)
  }
  const needsCredits = () => {
    const f = failure()
    return !!f && addCreditsFixes(f)
  }

  // A run this account can't read (deleted, another account's, or failing to
  // load) has no status: without this it read as "Running…" for good, with an
  // Open run that opened nothing. Say which, with the reference, and offer the
  // workflow's page instead.
  const unavailable = () => run.isError && !data()
  const openWorkflow = () => openWorkflowTarget({ recipeId: props.recipeId })

  return (
    <div
      class={cn(
        "mt-3 min-w-0 [overflow-wrap:anywhere]",
        !running() && insetBox
      )}
      aria-live="polite"
      data-workflow-run-id={props.runId}
      data-workflow-step-run-id={
        props.delivery?.stepRunId ?? question()?.stepRun.id
      }
    >
      <Show
        when={!unavailable()}
        fallback={
          <RunUnavailable
            error={run.error}
            subject="run"
            where="Chat › workflow run card"
            onRetry={() => void run.refetch()}
          >
            <SecondaryAction onClick={openWorkflow}>
              <T>Open workflow</T>
            </SecondaryAction>
          </RunUnavailable>
        }
      >
        <Show when={detail() && !data()}>
          <T>This question is no longer available.</T>
        </Show>
        <Show when={running()}>
          <LiveWorkflowProgress
            recipeId={props.recipeId}
            steps={steps()}
            at={run.dataUpdatedAt}
          />
        </Show>
        <div
          class={[
            "flex-wrap items-center justify-between gap-x-2 gap-y-1",
            { flex: !hideHeader(), "mt-2": running() },
          ]}
          hidden={hideHeader()}
        >
          <span
            hidden={running()}
            class={[
              "min-w-0 gap-1.5 text-sm",
              { flex: !running() },
              {
                "items-center": !failureLine(),
                // A failure's sentence wraps; its icon stays on the first line.
                "items-start": !!failureLine(),
              },
            ]}
          >
            <Show
              when={active()}
              fallback={
                <Show
                  when={status() === "completed"}
                  fallback={
                    <>
                      <AlertTriangle
                        size={14}
                        class={cn(
                          "shrink-0 text-destructive",
                          !!failureLine() && "mt-[3px]"
                        )}
                      />
                      <span
                        class="min-w-0 break-words"
                        data-run-outcome="failed"
                      >
                        {failureLine() || <T>The run didn't finish</T>}
                      </span>
                    </>
                  }
                >
                  <Show
                    when={empty()}
                    fallback={
                      <Show
                        when={decision()?.outcome}
                        fallback={
                          <>
                            <Check size={14} class="shrink-0 text-primary" />
                            <T>Done</T>
                          </>
                        }
                      >
                        {(outcome) => (
                          <Show
                            when={outcome() === "unusable"}
                            fallback={
                              <>
                                <Check
                                  size={14}
                                  class="shrink-0 text-muted-foreground"
                                />
                                <span
                                  class="truncate"
                                  data-run-decision="no_action"
                                >
                                  <T>Finished. Nothing needed doing.</T>
                                </span>
                              </>
                            }
                          >
                            <AlertTriangle
                              size={14}
                              class="shrink-0 text-[var(--app-warning,var(--muted-foreground))]"
                            />
                            <span class="truncate" data-run-decision="unusable">
                              <T>No usable decision, so nothing ran</T>
                            </span>
                          </Show>
                        )}
                      </Show>
                    }
                  >
                    <Show
                      when={!quietEmpty()}
                      fallback={
                        <>
                          <Check
                            size={14}
                            class="shrink-0 text-muted-foreground"
                          />
                          <span class="truncate" data-run-outcome="empty">
                            <Show
                              when={finishedAfterAnswer()}
                              fallback={<T>Finished. Nothing new this time.</T>}
                            >
                              <T>Finished</T>
                            </Show>
                          </span>
                        </>
                      }
                    >
                      <AlertTriangle
                        size={14}
                        class="shrink-0 text-[var(--app-warning,var(--muted-foreground))]"
                      />
                      <span class="truncate" data-run-outcome="empty">
                        <T>Finished, but found nothing</T>
                      </span>
                    </Show>
                  </Show>
                </Show>
              }
            >
              <Show
                when={question()}
                fallback={
                  <Loader2
                    size={14}
                    class="shrink-0 motion-safe:animate-spin"
                  />
                }
              >
                <CirclePause size={14} class="shrink-0" aria-hidden="true" />
              </Show>
              <Show
                when={status() === "awaiting_input"}
                fallback={
                  <Show
                    when={status() === "awaiting_approval"}
                    fallback={
                      <Show when={!running()}>
                        <span class="truncate">
                          <Show when={current()} fallback={<T>Running…</T>}>
                            {(s) => s().name}
                          </Show>
                        </span>
                      </Show>
                    }
                  >
                    <T>Waiting for your approval</T>
                  </Show>
                }
              >
                <Show
                  when={answers().some((s) => s.status === "awaiting_input")}
                  fallback={<T>Waiting for your answer</T>}
                >
                  <T>Resuming…</T>
                </Show>
              </Show>
            </Show>
          </span>
          <span class="flex shrink-0 items-center gap-2">
            <Show when={reconnect()}>
              {(target) => <ReconnectAppAction target={target()} />}
            </Show>
            <Show when={needsCredits()}>
              <AddCreditsAction />
            </Show>
            <Show when={empty() && !quietEmpty()}>
              <SecondaryAction onClick={fix}>
                <T>Fix it</T>
              </SecondaryAction>
            </Show>
            <SecondaryAction onClick={open}>
              <Show
                when={status() === "awaiting_approval"}
                fallback={<T>Open run</T>}
              >
                <T>Review</T>
              </Show>
            </SecondaryAction>
          </span>
        </div>
        <For each={answers()} keyed={(step) => step.id}>
          {(step) => (
            <RunQuestionReceipt
              step={step()}
              automatic={continuedAutomatically(step().id)}
            />
          )}
        </For>
        <Show when={question()?.stepRun.id} keyed>
          {(stepRunId) => (
            <RunQuestionForm
              embedded
              form={untrack(() => question()!.form)}
              pending={answer.isPending}
              onAnswer={(answers) =>
                answer.mutate({
                  stepRunId,
                  runId: props.runId,
                  recipeId: props.recipeId,
                  answers,
                })
              }
            />
          )}
        </Show>
        {/* Only a run that finished has a result: an earlier step's output
          under a failure would read as what the run produced. */}
        {/* A run that found nothing has no result to show, whatever its
            decision step answered. */}
        <Show
          when={
            !earlierQuestion() &&
            status() === "completed" &&
            !foundNothing(data()!) &&
            result()
          }
        >
          <ResultPreview>{result()}</ResultPreview>
        </Show>
        <Show when={!earlierQuestion()}>
          <Show when={saved().length > 0}>
            <SavedFileButtons files={saved()} />
          </Show>
          <NextStepsList steps={nextSteps()} inChat />
        </Show>
      </Show>
    </div>
  )
}

// A long result scrolls inside the card. Its cut edge fades while there is
// more below: the scrollbar hides until used.
const ResultPreview: Component<{ children: string }> = (props) => {
  let scroller: HTMLDivElement | undefined
  let content: HTMLDivElement | undefined
  onSettled(() => {
    if (scroller && content) return watchBottomEdge(scroller, content)
  })
  return (
    <div
      ref={(el) => (scroller = el)}
      class="mt-2 max-h-72 overflow-y-auto text-sm data-scroll-end:mask-b-from-[calc(100%-2.5rem)]"
      data-testid="run-result-preview"
    >
      <div ref={(el) => (content = el)}>
        <MarkdownRenderer>{props.children}</MarkdownRenderer>
      </div>
    </div>
  )
}

// Mounted only when a run saved something: opening a file needs the chat
// thread context, which a card without files never has to depend on.
const SavedFileButtons: Component<{ files: SavedFile[] }> = (props) => {
  const { viewArtifact } = useArtifactViewer()
  return (
    <For each={props.files}>
      {(f) => (
        <button
          type="button"
          class="mt-2 flex min-h-11 w-full items-center gap-2 rounded-md border border-border bg-background px-3 py-1.5 text-left text-sm! hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:min-h-8"
          onClick={() => viewArtifact(f.id)}
        >
          <FileText size={14} class="shrink-0 text-muted-foreground" />
          <span class="min-w-0 flex-1 truncate">{f.path.split("/").pop()}</span>
          <span class={cn(textActionLook, "shrink-0")}>
            <T>Open</T>
          </span>
        </button>
      )}
    </For>
  )
}

// Load the outline only while running. Step runs are history, so their
// length and raw positions cannot tell us the total or editor ordinal.
const LiveWorkflowProgress: Component<{
  recipeId: string
  steps: RecipeStepRun[]
  at: number
}> = (props) => {
  const t = useT()
  const recipe = useRecipe(() => props.recipeId)
  const progress = createMemo(() => {
    const step = props.steps.find((s) => s.status === "running")
    const plan = untrackedQueryData(recipe)
    const known =
      step?.stepId &&
      plan?.id === props.recipeId &&
      plan.steps.some((s) => s.id === step.stepId)
    const previous = props.steps.findLast(
      (s) => s.status === "completed" && s.name
    )
    return {
      summary: step?.name || t(msg("Running…")),
      detail: previous
        ? `✓ ${previous.name}`
        : known
          ? undefined
          : t(msg("Workflow in progress")),
      icons: [],
      updateId: props.steps.length,
      at: props.at,
      step: known ? stepNumber(step, plan) : undefined,
      total: known ? plan.steps.length : undefined,
    }
  })
  return <AgentProgressLine progress={progress()} />
}
