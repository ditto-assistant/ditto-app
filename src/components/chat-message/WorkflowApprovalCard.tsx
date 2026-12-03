import { queryData } from "@/lib/queryData"
import {
  AlertTriangle,
  Check,
  Layers,
  Loader2,
  X,
} from "@/components/shell/AppIcons"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import { z } from "zod"
import {
  approveAgentWorkflow,
  cancelAgentWorkflow,
  WorkflowPlanSchema,
} from "@/api/agentWorkflows"
import { Button } from "@/components/ui/button"
import { useAgentWorkflowDetail } from "@/hooks/useAgentWorkflows"
import { useAuth } from "@/hooks/useAuth"
import { msg, Plural, T, useT, Var } from "@/i18n"
import { hydratedCardState, workflowApprovalCardKey } from "@/lib/chatCardState"
import { queryClient } from "@/lib/queryClient"
import { useCardOutcome } from "./cardOutcome"
import {
  createApprovalCollapse,
  DecidedApprovalShell,
} from "./CollapsibleApprovalCard"

type CardState = "pending" | "applying" | "applied" | "cancelled" | "error"

// statusToCardState maps the durable workflow status onto the card's rendered
// state. Server-authoritative (the backend writes the decision back into the
// conversation envelope), so no localStorage / refresh fragility.
function statusToCardState(status: string | undefined): CardState {
  if (!status || status === "awaiting_approval") return "pending"
  if (status === "cancelled") return "cancelled"
  return "applied" // fanning_out/running/synthesizing/completed/failed → launched
}

/**
 * WorkflowApprovalProposalSchema mirrors the JSON envelope the backend's
 * execute_agent_workflow tool emits (pkg/api/v2/chatv2-tools.go). The tool
 * only PLANS — this card commits the plan when the user clicks Apply. The
 * approve endpoint is intentionally NOT an LLM tool, so this click is the
 * single structural gate before workers run.
 */
export const WorkflowApprovalProposalSchema = z.object({
  kind: z.literal("workflow_approval_proposal"),
  status: z.string(),
  workflowId: z.string(),
  goal: z.string(),
  plan: WorkflowPlanSchema.nullable().optional(),
  estimatedMillicents: z.number(),
  billingMode: z.string().optional(),
  createdAt: z.string().optional(),
})

export type WorkflowApprovalProposal = z.infer<
  typeof WorkflowApprovalProposalSchema
>

function formatCost(millicents: number): string {
  if (!Number.isFinite(millicents) || millicents <= 0) return "$0.00"
  return `$${(millicents / 100_000).toFixed(4)}`
}

/**
 * WorkflowApprovalCard renders a planned multi-agent fan-out with cost
 * estimate and per-subtask breakdown, plus Apply / Cancel controls. Apply
 * POSTs to /api/v2/users/{user_id}/agent/workflows/{workflow_id}/approve —
 * the dedicated HTTP endpoint that is the structural counterpart of the
 * approval gate on the backend tool surface.
 */
export const WorkflowApprovalCard: Component<{
  proposal: WorkflowApprovalProposal
}> = (props) => {
  const t = useT()
  const { user } = useAuth()

  // Hydrate status from history/WS `cardStates` with zero GET polling. Keep the
  // non-polling detail fetch enabled while the workflow is still actionable so
  // `isStale` can detect a re-planned goal or cost estimate.
  const hydrated = () =>
    hydratedCardState(
      user()?.uid,
      workflowApprovalCardKey(props.proposal.workflowId)
    )
  const live = useAgentWorkflowDetail(
    () => {
      if (props.proposal.status !== "awaiting_approval") return undefined
      const h = hydrated()
      if (h && h.status !== "awaiting_approval") return undefined
      return props.proposal.workflowId
    },
    { poll: false }
  )
  const [override, setOverride] = createSignal<CardState | null>(null)
  const [errorMsg, setErrorMsg] = createSignal("")
  // The agent may be waiting on this card; the decision resumes it (DITTO-2468).
  const reportOutcome = useCardOutcome()
  const local = createMemo<CardState>(() => {
    // Guard the .data read so an enabled+first-fetching query doesn't suspend
    // ChatFeed to the app-level skeleton; fall back to the envelope status.
    const liveStatus =
      hydrated()?.status ??
      (live.isPending ? undefined : queryData(live)?.status)
    const serverState = statusToCardState(liveStatus ?? props.proposal.status)
    const o = override()
    // Optimistic states win; a sticky "error" yields once the server is decided.
    if (o && !(o === "error" && serverState !== "pending")) return o
    return serverState
  })

  // #1734: flag a card whose workflow was RE-PLANNED after this card rendered.
  // When a user revises the goal/instructions, an older approval card can linger
  // beside the corrected one; without a marker the stale one can be approved by
  // mistake. Server-authoritative via the live fetch: if the workflow is still
  // awaiting approval but its goal or cost estimate no longer matches the snapshot
  // this envelope captured, the card is showing an outdated plan. Only meaningful
  // while still actionable.
  const isStale = createMemo(() => {
    if (local() !== "pending") return false
    if (live.isPending) return false
    const liveWf = queryData(live)
    if (!liveWf || liveWf.status !== "awaiting_approval") return false
    return (
      liveWf.goal.trim() !== props.proposal.goal.trim() ||
      liveWf.estimatedMillicents !== props.proposal.estimatedMillicents
    )
  })

  const subtasks = createMemo(() => props.proposal.plan?.subTasks ?? [])
  const highCost = createMemo(
    () => props.proposal.plan?.estimate?.confidenceHighMillicents ?? 0
  )
  const showRange = createMemo(
    () => highCost() > 0 && highCost() > props.proposal.estimatedMillicents
  )

  const onApply = async () => {
    const uid = user()?.uid
    if (!uid) {
      setErrorMsg(t(msg("Not signed in")))
      setOverride("error")
      return
    }
    setOverride("applying")
    setErrorMsg("")
    const result = await approveAgentWorkflow(uid, props.proposal.workflowId)
    if (result.err) {
      setErrorMsg(result.err.message)
      setOverride("error")
      return
    }
    setOverride("applied")
    void queryClient.invalidateQueries({ queryKey: ["agent-workflows"] })
    void queryClient.invalidateQueries({ queryKey: ["agent-jobs"] })
    reportOutcome("approved", props.proposal.goal)
  }

  const onCancel = async () => {
    const uid = user()?.uid
    if (!uid) {
      setErrorMsg(t(msg("Not signed in")))
      setOverride("error")
      return
    }
    setOverride("applying")
    setErrorMsg("")
    const result = await cancelAgentWorkflow(uid, props.proposal.workflowId)
    if (result.err) {
      setErrorMsg(result.err.message)
      setOverride("error")
      return
    }
    setOverride("cancelled")
    void queryClient.invalidateQueries({ queryKey: ["agent-workflows"] })
    void queryClient.invalidateQueries({ queryKey: ["agent-jobs"] })
    reportOutcome("rejected", props.proposal.goal)
  }

  const canCollapse = createMemo(
    () => local() === "applied" || local() === "cancelled"
  )
  const collapse = createApprovalCollapse(
    canCollapse,
    () => props.proposal.workflowId
  )

  const decidedView = () => (
    <DecidedApprovalShell
      expanded={collapse.expanded}
      onToggle={collapse.toggle}
      icon={
        <Show
          when={local() === "applied"}
          fallback={
            <X size={16} class="text-muted-foreground" aria-hidden="true" />
          }
        >
          <Check
            size={16}
            class="text-green-600 dark:text-green-400"
            aria-hidden="true"
          />
        </Show>
      }
      title={props.proposal.goal}
      outcome={
        <Show when={local() === "applied"} fallback={<T>Dismissed</T>}>
          <span>
            <T>Plan approved</T>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <T>Started. Follow it in Tasks.</T>
          </span>
        </Show>
      }
    >
      <div class="text-xs text-muted-foreground">
        <T>Done by:</T>{" "}
        <span class="font-medium text-foreground">Ditto Code</span>
      </div>

      <Show when={subtasks().length > 0}>
        <div class="mt-2.5 space-y-1.5 border-t border-border pt-2.5">
          <div class="text-xs font-medium text-muted-foreground">
            <Plural
              n={subtasks().length}
              one="1 part"
              other="{n} parts, worked on at the same time"
            />
          </div>
          <ul class="space-y-1">
            <For each={subtasks()}>
              {(st) => (
                <li class="flex items-start gap-2 text-sm">
                  <span class="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                    {st.label}
                  </span>
                  <span class="line-clamp-1 flex-1 text-foreground">
                    {st.prompt}
                  </span>
                  <Show when={st.estimate?.costMillicents != null}>
                    <span class="shrink-0 text-xs text-muted-foreground">
                      {formatCost(st.estimate?.costMillicents ?? 0)}
                    </span>
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </div>
      </Show>

      <div class="mt-2.5 border-t border-border pt-2.5 text-sm">
        <span class="text-muted-foreground">
          <T>Estimated cost:</T>
        </span>{" "}
        <span class="font-medium text-foreground">
          {formatCost(props.proposal.estimatedMillicents)}
        </span>
        <Show when={showRange()}>
          <span class="text-muted-foreground">
            {" "}
            <T>
              (up to <Var>{formatCost(highCost())}</Var>)
            </T>
          </span>
        </Show>
      </div>
    </DecidedApprovalShell>
  )

  return (
    <Show when={!collapse.collapsible()} fallback={decidedView()}>
      <div class="not-prose w-full min-w-0 max-w-full overflow-hidden rounded-md border border-blue-200 bg-blue-50 dark:border-blue-800 dark:bg-blue-950/20">
        <div class="flex min-w-0 items-start gap-2 p-3">
          <Layers
            size={16}
            class="mt-0.5 shrink-0 text-blue-600 dark:text-blue-400"
          />
          <div class="min-w-0 flex-1 text-left">
            <div class="text-sm font-medium text-blue-700 dark:text-blue-300">
              <Show
                when={local() === "applied"}
                fallback={<T>Plan to do this in parts</T>}
              >
                <T>Plan approved</T>
              </Show>
            </div>
            <div class="line-clamp-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">
              {props.proposal.goal}
            </div>
            <div class="mt-0.5 text-[11px] text-muted-foreground">
              <T>Done by:</T>{" "}
              <span class="font-medium text-foreground">Ditto Code</span>
            </div>
          </div>
          <Show when={isStale()}>
            <span
              class="flex shrink-0 items-center gap-1 rounded-full border border-amber-400 bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-700 dark:border-amber-600 dark:bg-amber-900/40 dark:text-amber-300"
              title={t(
                msg(
                  "This plan was updated after this card. Open Tasks to review the latest version before approving."
                )
              )}
            >
              <AlertTriangle size={11} />
              <T>Updated</T>
            </span>
          </Show>
          <Show when={local() === "applied"}>
            <Check size={16} class="text-green-600 dark:text-green-400" />
          </Show>
        </div>

        <Show when={isStale()}>
          <div class="border-t border-amber-100 px-3 py-2 text-[11px] text-amber-700 dark:border-amber-900 dark:text-amber-400">
            <T>
              This plan was updated after this card was posted. Open Tasks to
              review the latest version before approving.
            </T>
          </div>
        </Show>

        <Show when={subtasks().length > 0}>
          <div class="space-y-1.5 border-t border-blue-100 px-3 py-2 dark:border-blue-900">
            <div class="text-xs font-medium text-muted-foreground">
              <Plural
                n={subtasks().length}
                one="1 part"
                other="{n} parts, worked on at the same time"
              />
            </div>
            <ul class="space-y-1">
              <For each={subtasks()}>
                {(st) => (
                  <li class="flex items-start gap-2 text-sm">
                    <span class="rounded bg-blue-100 px-1.5 py-0.5 font-mono text-[10px] text-blue-700 dark:bg-blue-900/40 dark:text-blue-300">
                      {st.label}
                    </span>
                    <span class="line-clamp-1 flex-1 text-foreground">
                      {st.prompt}
                    </span>
                    <Show when={st.estimate?.costMillicents != null}>
                      <span class="shrink-0 text-xs text-muted-foreground">
                        {formatCost(st.estimate?.costMillicents ?? 0)}
                      </span>
                    </Show>
                  </li>
                )}
              </For>
            </ul>
          </div>
        </Show>

        <div class="flex items-center justify-between gap-2 border-t border-blue-100 px-3 py-2 dark:border-blue-900">
          <div class="text-sm">
            <span class="text-muted-foreground">
              <T>Estimated cost:</T>
            </span>{" "}
            <span class="font-medium text-foreground">
              {formatCost(props.proposal.estimatedMillicents)}
            </span>
            <Show when={showRange()}>
              <span class="text-muted-foreground">
                {" "}
                <T>
                  (up to <Var>{formatCost(highCost())}</Var>)
                </T>
              </span>
            </Show>
          </div>
        </div>

        <div class="flex items-center gap-2 px-3 pb-3">
          <Show when={local() === "pending"}>
            <Button size="sm" onClick={onApply}>
              <T>Approve &amp; run</T>
            </Button>
            <Button size="sm" variant="outline" onClick={onCancel}>
              <T>Cancel</T>
            </Button>
          </Show>
          <Show when={local() === "applying"}>
            <span class="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 size={14} class="animate-spin" />
              <T>Starting…</T>
            </span>
          </Show>
          <Show when={local() === "applied"}>
            <span class="flex items-center gap-1.5 text-sm text-green-700 dark:text-green-400">
              <Check size={14} />
              <T>Started. Follow it in Tasks.</T>
            </span>
          </Show>
          <Show when={local() === "cancelled"}>
            <span class="flex items-center gap-1.5 text-sm text-muted-foreground">
              <X size={14} />
              <T>Dismissed</T>
            </span>
          </Show>
          <Show when={local() === "error"}>
            <div class="flex items-center gap-2">
              <span class="text-sm text-red-600 dark:text-red-400">
                {errorMsg()}
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  // Re-offer both actions rather than blindly re-approving — a
                  // failed cancel retried via onApply would launch the workflow.
                  setErrorMsg("")
                  setOverride(null)
                }}
              >
                <T>Try again</T>
              </Button>
            </div>
          </Show>
        </div>
      </div>
    </Show>
  )
}
