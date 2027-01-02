import { useWaiting } from "@/components/pixel3d/waiting"
import { queryData } from "@/lib/queryData"
import {
  ArrowRight,
  Check,
  Loader2,
  Workflow,
  X,
} from "@/components/shell/AppIcons"
import { useQueryClient } from "@tanstack/solid-query"
import {
  Component,
  createMemo,
  createSignal,
  Match,
  Show,
  Switch,
  untrack,
} from "solid-js"
import { deleteAutomation } from "@/api/automations"
import { Button } from "@/components/ui/button"
import { openWorkflowTarget } from "@/components/workflows/workflowNavigation"
import { useAuth } from "@/hooks/useAuth"
import {
  useAutomationsList,
  useSetAutomationEnabled,
} from "@/hooks/useAutomations"
import { useDeleteRecipe, useRecipesList } from "@/hooks/useRecipes"
import { notifyError } from "@/lib/errors"
import { hasErrorStatus } from "@/types/errors"
import { msg, T, useT } from "@/i18n"
import { useCardOutcome } from "./cardOutcome"
import { ProposalStandingApprovalBar } from "./StandingApprovalBar"
import { type WorkflowActionProposal } from "./workflowActionProposalCardProtocol"

const LABEL = {
  pause: msg("Pause workflow"),
  resume: msg("Resume workflow"),
  delete: msg("Delete workflow"),
} as const

const DONE = {
  pause: msg("Paused"),
  resume: msg("Resumed"),
  delete: msg("Deleted"),
} as const

function deleteActionDone(
  proposal: WorkflowActionProposal,
  recipes: readonly { id: string }[] | undefined
): boolean {
  return !!recipes && !recipes.some((r) => r.id === proposal.recipeId)
}

function scheduleActionDone(
  proposal: WorkflowActionProposal,
  automations: readonly { id: string; enabled: boolean }[] | undefined
): boolean {
  const auto = automations?.find((a) => a.id === proposal.automationId)
  if (!auto) return false
  return proposal.action === "pause" ? !auto.enabled : auto.enabled
}

export const WorkflowActionProposalCard: Component<{
  proposal: WorkflowActionProposal
}> = (props) => {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const setEnabled = useSetAutomationEnabled()
  const delRecipe = useDeleteRecipe()
  const [local, setLocal] = createSignal<
    "pending" | "working" | "done" | "dismissed" | "error" | "partial"
  >(props.proposal.status === "applied" ? "done" : "pending")
  // An undecided card keeps watching the one list that says whether another
  // device decided it. Once that list shows the action done, it stops asking.
  const undecided = () => {
    const now = untrack(local)
    return now !== "done" && now !== "dismissed"
  }
  const automations = useAutomationsList({
    poll: (list) =>
      props.proposal.action !== "delete" &&
      undecided() &&
      !scheduleActionDone(props.proposal, list?.automations),
  })
  const recipes = useRecipesList({
    poll: (list) =>
      props.proposal.action === "delete" &&
      undecided() &&
      !deleteActionDone(props.proposal, list?.recipes),
  })
  // The agent may be waiting on this card; the decision resumes it (DITTO-2468).
  const reportOutcome = useCardOutcome()

  // A card outlives the click: after a reload, or on another device, the
  // proposal still reads "pending". Read the outcome from the workflow itself
  // so a done action never offers its button again. A schedule outside the
  // active workspace is unknown here, so its card keeps the button.
  const alreadyDone = createMemo(() => {
    const p = props.proposal
    return p.action === "delete"
      ? deleteActionDone(p, queryData(recipes)?.recipes)
      : scheduleActionDone(p, queryData(automations)?.automations)
  })
  const state = () =>
    local() === "pending" && alreadyDone() ? "done" : local()
  useWaiting(() => state() === "pending")
  const setState = setLocal

  const confirm = async () => {
    const p = props.proposal
    // A retry after a partial delete: the schedule is already gone.
    const scheduleGone = local() === "partial"
    setState("working")
    try {
      if (p.action === "delete") {
        // The schedule first, so a failure never leaves a schedule pointing
        // at a deleted workflow. Quietly: the workflow toast says it all.
        if (p.automationId && !scheduleGone) {
          const r = await deleteAutomation(user()!.uid, p.automationId)
          // Already gone is as good as deleted: carry on to the workflow.
          if (r.err && !hasErrorStatus(r.err, 404)) {
            notifyError(r.err, t, {
              operation: t(msg("Couldn't delete the workflow")),
              where: "Chat › workflow card",
            })
            throw r.err
          }
          void queryClient.invalidateQueries({ queryKey: ["automations"] })
        }
        try {
          await delRecipe.mutate(p.recipeId)
        } catch {
          // The schedule is already gone; say exactly what changed.
          setState(p.automationId ? "partial" : "error")
          return
        }
      } else {
        await setEnabled.mutate({
          id: p.automationId!,
          enabled: p.action === "resume",
        })
      }
      setState("done")
      reportOutcome("approved", p.name)
    } catch {
      // The hooks show the error with its reference; the card says it failed.
      setState("error")
    }
  }

  return (
    <div class="my-2 rounded-lg border border-border bg-card p-4">
      <div class="flex items-start gap-3">
        <Workflow size={18} class="mt-0.5 text-muted-foreground" />
        <div class="min-w-0 flex-1">
          <p class="text-xs uppercase tracking-wide text-muted-foreground">
            {t(LABEL[props.proposal.action])}
          </p>
          <h3 class="font-medium">{props.proposal.name}</h3>
          <p class="mt-1 text-sm text-muted-foreground">
            {props.proposal.summary}
          </p>

          <Show when={state() === "error"}>
            <p class="mt-2 text-xs text-destructive" role="alert">
              <T>That didn't go through. Nothing was changed.</T>
            </p>
          </Show>
          <Show when={state() === "partial"}>
            <p class="mt-2 text-xs text-destructive" role="alert">
              <T>
                The schedule was removed, but the workflow wasn't deleted. Try
                again.
              </T>
            </p>
          </Show>

          <div
            class="mt-3 flex flex-wrap items-center gap-2"
            aria-live="polite"
          >
            <Switch>
              <Match when={state() === "done"}>
                <span class="flex items-center gap-1 text-sm text-muted-foreground">
                  <Check size={14} />
                  {t(DONE[props.proposal.action])}
                </span>
                <Show when={props.proposal.action !== "delete"}>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      openWorkflowTarget({ recipeId: props.proposal.recipeId })
                    }
                  >
                    <T>Open workflow</T> <ArrowRight size={14} />
                  </Button>
                </Show>
              </Match>
              <Match when={state() === "dismissed"}>
                <span class="flex items-center gap-1 text-sm text-muted-foreground">
                  <X size={14} />
                  <T>Dismissed</T>
                </span>
              </Match>
              <Match when={true}>
                <Button
                  size="sm"
                  variant={
                    props.proposal.action === "delete"
                      ? "destructive"
                      : "default"
                  }
                  disabled={state() === "working"}
                  onClick={() => void confirm()}
                >
                  <Show when={state() === "working"}>
                    <Loader2 size={14} class="animate-spin" />
                  </Show>
                  {t(LABEL[props.proposal.action])}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={state() === "working"}
                  onClick={() => {
                    setState("dismissed")
                    reportOutcome("dismissed", props.proposal.name)
                  }}
                >
                  <T>Dismiss</T>
                </Button>
              </Match>
            </Switch>
          </div>
          <ProposalStandingApprovalBar
            eligible={() =>
              state() === "done" && props.proposal.action !== "delete"
            }
            kind="workflow_action_proposal"
            action={() => props.proposal.action}
            targetKind="workflow"
            targetValue={() => props.proposal.recipeId}
            targetLabel={() => props.proposal.name}
            actionLabel={() => t(LABEL[props.proposal.action])}
            appName="Workflows"
          />
        </div>
      </div>
    </div>
  )
}
