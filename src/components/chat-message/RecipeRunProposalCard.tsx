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
import { FLAG_RECIPE_RUN_APPROVAL_NOTICES } from "@/api/features"
import { setChatCardStatus } from "@/api/recipes"
import { Button } from "@/components/ui/button"
import { openWorkflowTarget } from "@/components/workflows/workflowNavigation"
import * as authHooks from "@/hooks/useAuth"
import { useCachedFeature } from "@/hooks/useFeatures"
import { useRunRecipeNow } from "@/hooks/useRecipes"
import { InlineRunStatus } from "@/components/workflows/InlineRunStatus"
import { humanizeStepSummary } from "@/components/recipes/recipeLabels"
import { showTechnicalDetails } from "@/components/workflows/technicalDetails"
import { msg, T, useT } from "@/i18n"
import {
  chatCardStateKey,
  hydratedCardState,
  RECIPE_RUN_STARTED_STATUSES,
} from "@/lib/chatCardState"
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
const STARTED_PROPOSAL_STATUSES = RECIPE_RUN_STARTED_STATUSES

const ENHANCED_STARTED_STATUSES = new Set([
  ...STARTED_PROPOSAL_STATUSES,
  "approved",
])

const CANCELLED_PROPOSAL_STATUSES = new Set([
  "dismissed",
  "cancelled",
  "superseded",
])

type RunCardSessionDecision = {
  status: "started" | "cancelled"
  runId?: string
}

// In-session decision ledger keyed by (uid, toolCallId) so remounts or stale
// WebSocket frames never revert an already-started or dismissed Run card back
// to "Run now" while recipe_run_approval_notices is enabled.
const runCardDecisions = new Map<string, RunCardSessionDecision>()
const [runCardDecisionsVersion, setRunCardDecisionsVersion] = createSignal(0)

function runCardDecisionKey(
  uid: string | undefined,
  toolCallId: string
): string {
  return `${uid ?? ""}\x00${toolCallId}`
}

/** Test-only reset for in-session Run card decisions. */
export function clearRecipeRunCardDecisions(): void {
  runCardDecisions.clear()
  setRunCardDecisionsVersion((v) => v + 1)
}

function useOptionalAuthUser(): () => { uid: string } | null | undefined {
  try {
    return authHooks.useAuth().user
  } catch {
    return () => undefined
  }
}

export const RecipeRunProposalCard: Component<{
  proposal: RecipeRunProposal
  // The tool call that produced this card. Run now sends it so the backend
  // writes the run into the stored card: after a reload the card follows and
  // opens this exact run, and pressing Run now again returns it instead of
  // starting a second one (DITTO-1227).
  toolCallId?: string
}> = (props) => {
  const t = useT()
  const enhancedNotices = useCachedFeature(FLAG_RECIPE_RUN_APPROVAL_NOTICES)
  const authUser = useOptionalAuthUser()
  // Quiet: this card confirms the start itself, with a link to the run. The
  // hook's own toast would say "Run started" a second time.
  const runNow = useRunRecipeNow({ quiet: true })
  const [localState, setState] = createSignal<
    "pending" | "running" | "started" | "cancelled" | "error"
  >("pending")
  const [errorMsg, setErrorMsg] = createSignal("")
  // The agent may be waiting on this card; the decision resumes it (DITTO-2468).
  const reportOutcome = useCardOutcome()
  // The run this card started, so "Open run" can land on its live view. Run
  // now writes it into the stored card, so a reload keeps it; only a card
  // started before that existed comes back without one, and opens the
  // workflow's page, where that run is listed.
  const [localRunId, setRunId] = createSignal("")
  const hydrated = createMemo(() => {
    if (!enhancedNotices() || !props.toolCallId) return undefined
    return hydratedCardState(
      authUser()?.uid,
      chatCardStateKey(props.toolCallId)
    )
  })
  const sessionDecision = createMemo(() => {
    if (!enhancedNotices() || !props.toolCallId) return undefined
    void runCardDecisionsVersion()
    return runCardDecisions.get(
      runCardDecisionKey(authUser()?.uid, props.toolCallId)
    )
  })
  const runId = () =>
    enhancedNotices()
      ? props.proposal.runId ||
        hydrated()?.runId ||
        sessionDecision()?.runId ||
        localRunId()
      : props.proposal.runId || localRunId()
  const state = () => {
    if (!enhancedNotices()) {
      return STARTED_PROPOSAL_STATUSES.has(props.proposal.status)
        ? "started"
        : localState()
    }
    const hydratedStatus = hydrated()?.status ?? ""
    const session = sessionDecision()
    if (
      ENHANCED_STARTED_STATUSES.has(props.proposal.status) ||
      ENHANCED_STARTED_STATUSES.has(hydratedStatus) ||
      session?.status === "started" ||
      !!runId()
    ) {
      return "started"
    }
    if (
      CANCELLED_PROPOSAL_STATUSES.has(props.proposal.status) ||
      CANCELLED_PROPOSAL_STATUSES.has(hydratedStatus) ||
      session?.status === "cancelled"
    ) {
      return "cancelled"
    }
    return localState()
  }
  // Started by picking it in the composer: the card is the run, so it leads
  // with the run and leaves out the steps and the "started" line.
  const startedWithCard = () => !!props.proposal.runId
  const openRun = () =>
    openWorkflowTarget({
      recipeId: props.proposal.recipeId,
      runId: runId() || undefined,
    })
  const summary = createMemo(() => props.proposal.stepSummary ?? [])

  let runInFlight = false
  const onRun = async () => {
    if (enhancedNotices()) {
      const current = state()
      if (
        runInFlight ||
        current === "running" ||
        current === "started" ||
        current === "cancelled"
      ) {
        return
      }
    }
    if (props.proposal.kgId === undefined) {
      setState("error")
      setErrorMsg(t(msg("This legacy proposal has no verified workspace.")))
      return
    }
    runInFlight = true
    setState("running")
    try {
      const run = await runNow.mutate({
        id: props.proposal.recipeId,
        kgId: props.proposal.kgId,
        inputs: props.proposal.context,
        toolCallId: props.toolCallId,
      })
      setRunId(run.id)
      if (enhancedNotices() && props.toolCallId) {
        runCardDecisions.set(
          runCardDecisionKey(authUser()?.uid, props.toolCallId),
          { status: "started", runId: run.id }
        )
        setRunCardDecisionsVersion((v) => v + 1)
      }
      setState("started")
      reportOutcome("approved", props.proposal.recipeName)
    } catch {
      // The hook already showed the error (with its reference and fix) through
      // notifyError; the card only needs to say it did not start.
      setState("error")
      setErrorMsg(t(msg("The run didn't start.")))
    } finally {
      runInFlight = false
    }
  }

  const onDismiss = () => {
    if (enhancedNotices()) {
      const current = state()
      if (
        runInFlight ||
        current === "running" ||
        current === "started" ||
        current === "cancelled"
      ) {
        return
      }
      const toolCallId = props.toolCallId
      if (toolCallId) {
        const uid = authUser()?.uid
        const decisionKey = runCardDecisionKey(uid, toolCallId)
        runCardDecisions.set(decisionKey, {
          status: "cancelled",
        })
        setRunCardDecisionsVersion((v) => v + 1)
        setState("cancelled")
        if (uid) {
          const revertDismissal = (err: unknown) => {
            runCardDecisions.delete(decisionKey)
            setRunCardDecisionsVersion((v) => v + 1)
            setState("error")
            setErrorMsg(
              t(msg("The dismissal couldn't be saved. Please try again."))
            )
            console.warn("could not record run card dismissal", err)
          }
          void setChatCardStatus(uid, toolCallId, {
            status: "dismissed",
          }).then((res) => {
            if (res.err) {
              revertDismissal(res.err)
              return
            }
            if (RECIPE_RUN_STARTED_STATUSES.has(res.ok?.status ?? "")) {
              runCardDecisions.set(decisionKey, { status: "started" })
              setRunCardDecisionsVersion((v) => v + 1)
              setState("started")
              return
            }
            reportOutcome("dismissed", props.proposal.recipeName)
          }, revertDismissal)
          return
        }
      }
    }
    setState("cancelled")
    reportOutcome("dismissed", props.proposal.recipeName)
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
                onClick={onDismiss}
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
                totalSteps={summary().length}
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
