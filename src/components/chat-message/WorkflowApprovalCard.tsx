import { Check, Layers, Loader2, X } from "lucide-solid"
import {
  Component,
  createMemo,
  createSignal,
  For,
  onMount,
  Show,
} from "solid-js"
import { z } from "zod"
import { approveAgentWorkflow, WorkflowPlanSchema } from "@/api/agentWorkflows"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"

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

// A proposal is "fresh" only when it was just emitted in the live turn. Used to
// avoid yanking the Agent Tasks panel open every time a historical approval
// card re-mounts (e.g. scrolling back to an old thread).
function isFreshProposal(createdAt?: string): boolean {
  if (!createdAt) return false
  const t = Date.parse(createdAt)
  return !Number.isNaN(t) && Date.now() - t < 30_000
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

  // Surface the Agent Tasks panel the moment this approval card is prompted,
  // so the user can watch the workers once they approve. DesktopLayout listens.
  // Only for a freshly-prompted proposal — re-mounting a historical card must
  // not force the panel open.
  onMount(() => {
    if (isFreshProposal(props.proposal.createdAt)) {
      window.dispatchEvent(new CustomEvent("ditto:open-agent-tasks"))
    }
  })

  const [local, setLocal] = createSignal<
    "pending" | "applying" | "applied" | "cancelled" | "error"
  >("pending")
  const [errorMsg, setErrorMsg] = createSignal("")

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
      setLocal("error")
      return
    }
    setLocal("applying")
    setErrorMsg("")
    const result = await approveAgentWorkflow(uid, props.proposal.workflowId)
    if (result.err) {
      setErrorMsg(result.err.message)
      setLocal("error")
      return
    }
    setLocal("applied")
  }

  const onCancel = () => setLocal("cancelled")

  return (
    <div class="rounded-md border border-blue-200 bg-blue-50 dark:border-blue-800 dark:bg-blue-950/20">
      <div class="flex items-start gap-2 p-3">
        <Layers size={16} class="mt-0.5 text-blue-600 dark:text-blue-400" />
        <div class="min-w-0 flex-1 text-left">
          <div class="text-sm font-medium text-blue-700 dark:text-blue-300">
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
        <div class="space-y-1.5 border-t border-blue-100 px-3 py-2 dark:border-blue-900">
          <div class="text-xs font-medium text-muted-foreground">
            {subtasks().length} parallel sub-agent
            {subtasks().length === 1 ? "" : "s"}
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
            <Button size="sm" variant="outline" onClick={onApply}>
              Retry
            </Button>
          </div>
        </Show>
      </div>
    </div>
  )
}
