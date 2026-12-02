import {
  ArrowRight,
  Check,
  Loader2,
  Play,
  Workflow,
  X,
} from "@/components/shell/AppIcons"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import { z } from "zod"
import { Button } from "@/components/ui/button"
import { openWorkflowTarget } from "@/components/workflows/workflowNavigation"
import { useRunRecipeNow } from "@/hooks/useRecipes"
import { InlineRunStatus } from "@/components/workflows/InlineRunStatus"
import { humanizeStepSummary } from "@/components/recipes/recipeLabels"
import { showTechnicalDetails } from "@/components/workflows/technicalDetails"
import { msg, T, useT } from "@/i18n"
import { useCardOutcome } from "./cardOutcome"
import { ProposalStandingApprovalBar } from "./StandingApprovalBar"

/**
 * RecipeRunProposalSchema mirrors the backend recipeRunProposal emitted by the
 * in-chat apply_recipe tool (pkg/api/v2/chatv2-recipe-tool.go). The tool only
 * PROPOSES; this card runs the recipe when the user clicks Run
 * (POST .../recipes/{id}/run-now).
 */
export const RecipeRunProposalSchema = z.object({
  kind: z.literal("recipe_run_proposal"),
  status: z.string(),
  recipeId: z.string(),
  recipeName: z.string(),
  // Empty string is an explicit Personal Main scope. Missing legacy scope must
  // remain distinguishable and fail closed rather than silently becoming Main.
  kgId: z.string().optional(),
  stepSummary: z.array(z.string()).nullable().optional(),
  context: z.unknown().optional(),
  // Set when the run was started with the card: the user picked the workflow
  // in the composer, which is their go-ahead. The card then follows that run
  // from the start, and again after a reload.
  runId: z.string().optional(),
})

export type RecipeRunProposal = z.infer<typeof RecipeRunProposalSchema>

export function parseRecipeRunProposal(
  value: unknown
): RecipeRunProposal | null {
  const result = RecipeRunProposalSchema.safeParse(value)
  return result.success ? result.data : null
}

// Backend proposals are emitted with status "awaiting_confirmation". A persisted
// applied/started status means the user already kicked off this run, so on a
// chat reload the card should render terminal instead of a fresh Run button.
const STARTED_PROPOSAL_STATUSES = new Set([
  "applied",
  "committed",
  "started",
  "ran",
  "confirmed",
])

export const RecipeRunProposalCard: Component<{
  proposal: RecipeRunProposal
  // The tool call that produced this card. Run now sends it so the backend
  // writes the run into the stored card: after a reload the card follows and
  // opens this exact run, and pressing Run now again returns it instead of
  // starting a second one (DITTO-1227).
  toolCallId?: string
}> = (props) => {
  const t = useT()
  // Quiet: this card confirms the start itself, with a link to the run. The
  // hook's own toast would say "Run started" a second time.
  const runNow = useRunRecipeNow({ quiet: true })
  const [localState, setState] = createSignal<
    "pending" | "running" | "started" | "cancelled" | "error"
  >("pending")
  const state = () =>
    STARTED_PROPOSAL_STATUSES.has(props.proposal.status)
      ? "started"
      : localState()
  const [errorMsg, setErrorMsg] = createSignal("")
  // The agent may be waiting on this card; the decision resumes it (DITTO-2468).
  const reportOutcome = useCardOutcome()
  // The run this card started, so "Open run" can land on its live view. Run
  // now writes it into the stored card, so a reload keeps it; only a card
  // started before that existed comes back without one, and opens the
  // workflow's page, where that run is listed.
  const [localRunId, setRunId] = createSignal("")
  const runId = () => props.proposal.runId || localRunId()
  // Started by picking it in the composer: the card is the run, so it leads
  // with the run and leaves out the steps and the "started" line.
  const startedWithCard = () => !!props.proposal.runId
  const openRun = () =>
    openWorkflowTarget({
      recipeId: props.proposal.recipeId,
      runId: runId() || undefined,
    })
  const summary = createMemo(() => props.proposal.stepSummary ?? [])

  const onRun = async () => {
    if (props.proposal.kgId === undefined) {
      setState("error")
      setErrorMsg(t(msg("This legacy proposal has no verified workspace.")))
      return
    }
    setState("running")
    try {
      const run = await runNow.mutate({
        id: props.proposal.recipeId,
        kgId: props.proposal.kgId,
        inputs: props.proposal.context,
        toolCallId: props.toolCallId,
      })
      setRunId(run.id)
      setState("started")
      reportOutcome("approved", props.proposal.recipeName)
    } catch {
      // The hook already showed the error (with its reference and fix) through
      // notifyError; the card only needs to say it did not start.
      setState("error")
      setErrorMsg(t(msg("The run didn't start.")))
    }
  }

  return (
    <div class="my-2 rounded-lg border border-border bg-card p-4">
      <div class="flex items-start gap-3">
        <Workflow size={18} class="mt-0.5 text-muted-foreground" />
        <div class="min-w-0 flex-1">
          <p class="text-xs uppercase tracking-wide text-muted-foreground">
            <Show when={startedWithCard()} fallback={<T>Run workflow</T>}>
              <T>Workflow</T>
            </Show>
          </p>
          <h3 class="font-medium">{props.proposal.recipeName}</h3>

          <Show when={summary().length > 0 && !startedWithCard()}>
            <ol class="mt-2 flex flex-col gap-0.5">
              <For each={summary()}>
                {(line) => (
                  <li class="text-sm text-muted-foreground">
                    {humanizeStepSummary(line, t, showTechnicalDetails())}
                  </li>
                )}
              </For>
            </ol>
          </Show>

          <Show when={state() === "error"}>
            <p class="mt-2 text-xs text-destructive" role="alert">
              {errorMsg()}
            </p>
          </Show>

          <div
            class={["mt-3 flex gap-2", { hidden: startedWithCard() }]}
            aria-live="polite"
          >
            <Show
              when={state() !== "started" && state() !== "cancelled"}
              fallback={
                <div class="flex flex-wrap items-center gap-2">
                  <span class="flex items-center gap-1 text-sm text-muted-foreground">
                    <Check size={14} />
                    {state() === "started" ? (
                      <T>Run started</T>
                    ) : (
                      <T>Dismissed</T>
                    )}
                  </span>
                  {/* A card restored from history has no run id: it opens
                      the workflow, where that run is listed. A live one
                      follows its run inline below. */}
                  <Show when={state() === "started" && !runId()}>
                    <Button size="sm" variant="outline" onClick={openRun}>
                      <T>Open workflow</T> <ArrowRight size={14} />
                    </Button>
                  </Show>
                </div>
              }
            >
              <Button
                size="sm"
                onClick={onRun}
                disabled={state() === "running"}
              >
                <Show
                  when={state() === "running"}
                  fallback={
                    <>
                      <Play size={14} /> <T>Run now</T>
                    </>
                  }
                >
                  <Loader2 size={14} class="animate-spin" /> <T>Starting…</T>
                </Show>
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setState("cancelled")
                  reportOutcome("dismissed", props.proposal.recipeName)
                }}
                disabled={state() === "running"}
              >
                <X size={14} /> <T>Dismiss</T>
              </Button>
            </Show>
          </div>

          <Show when={runId()}>
            {(id) => (
              <InlineRunStatus
                recipeId={props.proposal.recipeId}
                runId={id()}
              />
            )}
          </Show>
          <ProposalStandingApprovalBar
            eligible={() =>
              state() === "started" && props.proposal.kgId !== undefined
            }
            kind="recipe_run_proposal"
            kgId={() => props.proposal.kgId}
            targetKind="workflow"
            targetValue={() => props.proposal.recipeId}
            targetLabel={() => props.proposal.recipeName}
            actionLabel={() => t(msg("Run workflow"))}
            appName="Workflows"
          />
        </div>
      </div>
    </div>
  )
}
