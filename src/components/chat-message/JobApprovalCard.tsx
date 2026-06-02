import { Check, Loader2, Terminal, X } from "lucide-solid"
import { Component, createMemo, createSignal, onMount, Show } from "solid-js"
import { z } from "zod"
import { approveAgentJob } from "@/api/agentJobs"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"

/**
 * JobApprovalProposalSchema mirrors the JSON envelope the backend's
 * execute_agent_job tool emits when the user asks chat to start a coding /
 * automation task. The tool only PLANS — this card commits the job (which
 * dispatches Ditto Code) when the user clicks Apply. The approve endpoint is
 * intentionally NOT an LLM tool, so this click is the single structural gate
 * before Cloud Run spend.
 */
export const JobApprovalProposalSchema = z.object({
  kind: z.literal("job_approval_proposal"),
  status: z.string(),
  jobId: z.string(),
  workspaceId: z.string().optional(),
  prompt: z.string(),
  model: z.string().optional(),
  billingMode: z.string().optional(),
  timeoutSeconds: z.number().optional(),
  repoUrl: z.string().nullable().optional(),
  createdAt: z.string().optional(),
})

export type JobApprovalProposal = z.infer<typeof JobApprovalProposalSchema>

export function parseJobApprovalProposal(
  value: unknown
): JobApprovalProposal | null {
  const result = JobApprovalProposalSchema.safeParse(value)
  return result.success ? result.data : null
}

function formatTimeout(seconds: number | undefined): string {
  if (!seconds || seconds <= 0) return "45 min"
  const m = Math.round(seconds / 60)
  if (m >= 60) {
    const h = Math.floor(m / 60)
    const rem = m % 60
    return rem > 0 ? `${h}h ${rem}m` : `${h}h`
  }
  return `${m} min`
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
 * JobApprovalCard renders a planned single-agent job (Ditto Code coding task)
 * with prompt + model + timeout + Apply/Cancel controls. Apply POSTs to
 * /api/v2/users/{user_id}/agent/jobs/{job_id}/approve — the dedicated HTTP
 * endpoint that is the structural counterpart of the approval gate on the
 * chat tool surface.
 */
export const JobApprovalCard: Component<{ proposal: JobApprovalProposal }> = (
  props
) => {
  const { user } = useAuth()

  // Surface the Agent Tasks panel the moment this approval card is prompted,
  // so the user can watch the job once they approve. DesktopLayout listens.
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

  const promptPreview = createMemo(() => {
    const p = props.proposal.prompt
    if (p.length <= 280) return p
    return p.slice(0, 280) + "…"
  })

  const onApply = async () => {
    const uid = user()?.uid
    if (!uid) {
      setErrorMsg("Not signed in")
      setLocal("error")
      return
    }
    setLocal("applying")
    setErrorMsg("")
    try {
      await approveAgentJob(uid, props.proposal.jobId)
      setLocal("applied")
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to approve job")
      setLocal("error")
    }
  }

  const onCancel = () => setLocal("cancelled")

  return (
    <div class="rounded-md border border-amber-200 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/20">
      <div class="flex items-start gap-2 p-3">
        <Terminal size={16} class="mt-0.5 text-amber-600 dark:text-amber-400" />
        <div class="min-w-0 flex-1 text-left">
          <div class="text-sm font-medium text-amber-700 dark:text-amber-300">
            <Show when={local() === "applied"} fallback="Agent job">
              Agent dispatched
            </Show>
          </div>
          <div class="text-xs text-muted-foreground">
            <Show
              when={local() === "applied"}
              fallback="Ditto Code coding harness — review and approve to run"
            >
              Ditto Code is running this task
            </Show>
          </div>
        </div>
        <Show when={local() === "applied"}>
          <Check size={16} class="text-green-600 dark:text-green-400" />
        </Show>
      </div>

      <div class="border-t border-amber-100 px-3 py-2 dark:border-amber-900">
        <div class="text-xs font-medium text-muted-foreground">Task</div>
        <p class="mt-1 whitespace-pre-wrap text-[13px] leading-snug text-foreground">
          {promptPreview()}
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-amber-100 px-3 py-2 text-[11px] text-muted-foreground dark:border-amber-900">
        <Show when={props.proposal.repoUrl}>
          <span>
            repo:{" "}
            <span class="font-mono text-foreground">
              {props.proposal.repoUrl}
            </span>
          </span>
        </Show>
        <span>
          agent: <span class="font-mono text-foreground">Ditto Code</span>
        </span>
        <span>
          timeout:{" "}
          <span class="font-mono text-foreground">
            {formatTimeout(props.proposal.timeoutSeconds)}
          </span>
        </span>
        <Show when={props.proposal.billingMode}>
          <span>
            billing:{" "}
            <span class="font-mono text-foreground">
              {props.proposal.billingMode}
            </span>
          </span>
        </Show>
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
            Dispatching...
          </span>
        </Show>
        <Show when={local() === "applied"}>
          <span class="flex items-center gap-1.5 text-sm text-green-700 dark:text-green-400">
            <Check size={14} />
            Running — track progress in Agent Tasks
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
