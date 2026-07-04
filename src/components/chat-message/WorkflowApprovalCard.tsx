import { Check, Layers, Loader2, X } from "lucide-solid"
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

export function parseWorkflowApprovalProposal(
  value: unknown
): WorkflowApprovalProposal | null {
  const result = WorkflowApprovalProposalSchema.safeParse(value)
  return result.success ? result.data : null
}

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
  const { user } = useAuth()

  // Self-heal from live status when this card was left actionable (approved or
  // cancelled elsewhere since this history loaded). Server-authoritative.
  const live = useAgentWorkflowDetail(() =>
    props.proposal.status === "awaiting_approval"
      ? props.proposal.workflowId
      : undefined
  )
  const [override, setOverride] = createSignal<CardState | null>(null)
  const [errorMsg, setErrorMsg] = createSignal("")
  const local = createMemo<CardState>(() => {
    // Guard the .data read so an enabled+first-fetching query doesn't suspend
    // ChatFeed to the app-level skeleton; fall back to the envelope status.
    const liveStatus = live.isPending ? undefined : live.data?.status
    const serverState = statusToCardState(liveStatus ?? props.proposal.status)
    const o = override()
    // Optimistic states win; a sticky "error" yields once the server is decided.
    if (o && !(o === "error" && serverState !== "pending")) return o
    return serverState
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
      setErrorMsg("Not signed in")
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
  }

  const onCancel = async () => {
    const uid = user()?.uid
    if (!uid) {
      setErrorMsg("Not signed in")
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
  }

  return (
    <div class="rounded-md border border-(--chart-5)/25 bg-(--chart-5)/10 dark:border-(--chart-5)/25 dark:bg-(--chart-5)/10">
      <div class="flex items-start gap-2 p-3">
        <Layers size={16} class="mt-0.5 text-(--chart-5)" />
        <div class="min-w-0 flex-1 text-left">
          <div class="text-sm font-medium text-(--chart-5)">
            <Show when={local() === "applied"} fallback="Multi-agent workflow">
              Workflow approved
            </Show>
          </div>
          <div class="line-clamp-2 text-xs text-muted-foreground">
            {props.proposal.goal}
          </div>
          <div class="mt-0.5 text-[11px] text-muted-foreground">
            Agent: <span class="font-medium text-foreground">Ditto Code</span>
          </div>
        </div>
        <Show when={local() === "applied"}>
          <Check size={16} class="text-green-600 dark:text-green-400" />
        </Show>
      </div>

      <Show when={subtasks().length > 0}>
        <div class="space-y-1.5 border-t border-(--chart-5)/15 px-3 py-2 dark:border-(--chart-5)/15">
          <div class="text-xs font-medium text-muted-foreground">
            {subtasks().length} parallel sub-agent
            {subtasks().length === 1 ? "" : "s"}
          </div>
          <ul class="space-y-1">
            <For each={subtasks()}>
              {(st) => (
                <li class="flex items-start gap-2 text-sm">
                  <span class="rounded bg-(--chart-5)/15 px-1.5 py-0.5 font-mono text-[11px] text-(--chart-5) dark:bg-(--chart-5)/15 dark:text-(--chart-5)">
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

      <div class="flex items-center justify-between gap-2 border-t border-(--chart-5)/15 px-3 py-2 dark:border-(--chart-5)/15">
        <div class="text-sm">
          <span class="text-muted-foreground">Est. cost:</span>{" "}
          <span class="font-medium text-foreground">
            {formatCost(props.proposal.estimatedMillicents)}
          </span>
          <Show when={showRange()}>
            <span class="text-muted-foreground">
              {" "}
              (up to {formatCost(highCost())})
            </span>
          </Show>
        </div>
      </div>

      <div class="flex items-center gap-2 px-3 pb-3">
        <Show when={local() === "pending"}>
          <Button size="sm" onClick={onApply}>
            Approve &amp; run
          </Button>
          <Button size="sm" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
        </Show>
        <Show when={local() === "applying"}>
          <span class="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 size={14} class="animate-spin" />
            Starting workers...
          </span>
        </Show>
        <Show when={local() === "applied"}>
          <span class="flex items-center gap-1.5 text-sm text-green-700 dark:text-green-400">
            <Check size={14} />
            Workers dispatched
          </span>
        </Show>
        <Show when={local() === "cancelled"}>
          <span class="flex items-center gap-1.5 text-sm text-muted-foreground">
            <X size={14} />
            Dismissed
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
              Try again
            </Button>
          </div>
        </Show>
      </div>
    </div>
  )
}
