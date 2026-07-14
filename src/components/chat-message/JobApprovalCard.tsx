import {
  AlertTriangle,
  Check,
  FileText,
  Loader2,
  Terminal,
  X,
} from "lucide-solid"
import { Component, createMemo, createSignal, Show } from "solid-js"
import { z } from "zod"
import { approveAgentJob, cancelAgentJob } from "@/api/agentJobs"
import { Button } from "@/components/ui/button"
import {
  invalidateAgentJobScope,
  useAgentJobDetail,
  useAgentJobScope,
} from "@/hooks/useAgentJobs"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { requestAgentTask } from "@/hooks/useAgentTaskNavigation"
import { useAuth } from "@/hooks/useAuth"
import { docxProposalMatchesActiveGraph } from "@/lib/docxProposalScope"

type CardState = "pending" | "applying" | "applied" | "cancelled" | "error"

// statusToCardState maps the durable job status (from the persisted envelope or
// a live fetch) onto the card's rendered state. The backend now writes the
// approve/cancel decision back into the conversation envelope, so this is
// server-authoritative and refresh/cross-device-proof — no localStorage.
function statusToCardState(status: string | undefined): CardState {
  if (!status || status === "awaiting_approval") return "pending"
  if (status === "cancelled") return "cancelled"
  return "applied" // pending/running/completed/failed → dispatched
}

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
  executionKind: z.enum(["agent", "docx"]).optional(),
  model: z.string().optional(),
  billingMode: z.string().optional(),
  timeoutSeconds: z.number().optional(),
  repoUrl: z.string().nullable().optional(),
  createdAt: z.string().optional(),
  sourceArtifactId: z.string().optional(),
  sourcePath: z.string().optional(),
  baseRevision: z.number().int().positive().optional(),
  kgID: z.string().optional(),
})

export type JobApprovalProposal = z.infer<typeof JobApprovalProposalSchema>

export function parseJobApprovalProposal(
  value: unknown
): JobApprovalProposal | null {
  const result = JobApprovalProposalSchema.safeParse(value)
  return result.success ? result.data : null
}

export function parseJobApprovalProposalOutput(
  output: string
): JobApprovalProposal | null {
  try {
    return parseJobApprovalProposal(JSON.parse(output))
  } catch {
    return null
  }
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
  const activeGraph = useActiveGraphState()
  const isDocx = () => props.proposal.executionKind === "docx"
  const agentLabel = () => (isDocx() ? "DOCX Studio" : "Ditto Code")
  const legacyScope = useAgentJobScope(() =>
    isDocx() && props.proposal.kgID === undefined
      ? props.proposal.jobId
      : undefined
  )
  const proposalKgID = () =>
    props.proposal.kgID ??
    (isDocx()
      ? legacyScope.isSuccess
        ? legacyScope.data?.kgID
        : undefined
      : activeGraph().kgID)
  const scopeReady = () => {
    const graph = activeGraph()
    const kgID = proposalKgID()
    return isDocx()
      ? docxProposalMatchesActiveGraph(graph, kgID)
      : graph.ready && kgID !== undefined && graph.kgID === kgID
  }

  // Self-heal from live status when this card was left actionable: if the job
  // was approved/cancelled elsewhere (jobs pane, another device) since this
  // history loaded, reflect that instead of showing a stale Approve button.
  const live = useAgentJobDetail(() =>
    props.proposal.status === "awaiting_approval" && scopeReady()
      ? props.proposal.jobId
      : undefined
  )
  // Optimistic override for the in-flight click; null = derive from server.
  const [override, setOverride] = createSignal<CardState | null>(null)
  const [errorMsg, setErrorMsg] = createSignal("")
  const local = createMemo<CardState>(() => {
    // Guard the .data read: an unguarded read while the query is enabled and
    // first-fetching suspends ChatFeed up to the app-level skeleton. Falling
    // back to the envelope status (what an awaiting card yields anyway) until
    // the live fetch lands avoids that.
    const liveStatus = live.isPending ? undefined : live.data?.status
    const serverState = statusToCardState(liveStatus ?? props.proposal.status)
    const o = override()
    // Optimistic post-click states win for instant feedback; but a sticky
    // "error" (e.g. approved on another device first) must yield once the server
    // shows a decided status, so the card resolves to the truth instead of
    // showing a raw error + Retry forever while the live poll already knows.
    if (o && !(o === "error" && serverState !== "pending")) return o
    return serverState
  })

  // #1734: flag a card whose underlying job was UPDATED after this card was
  // rendered. When the instructions are revised, an older card can linger in the
  // history alongside the corrected one; without a marker a user can approve the
  // stale one. The live fetch is server-authoritative — if the job is still
  // awaiting approval but its prompt no longer matches the snapshot this envelope
  // captured, the card is showing outdated instructions. Only meaningful while
  // the card is still actionable (a decided card can't be mis-approved).
  const isStale = createMemo(() => {
    if (local() !== "pending") return false
    if (live.isPending) return false
    const liveJob = live.data
    if (!liveJob || liveJob.status !== "awaiting_approval") return false
    return liveJob.prompt.trim() !== props.proposal.prompt.trim()
  })
  // Prefer the live (latest) prompt when the card is stale so what the user reads
  // and approves matches what will actually run (approve targets the job by id).
  const latestPrompt = createMemo(() =>
    isStale() && !live.isPending ? (live.data?.prompt ?? "") : ""
  )

  const promptPreview = createMemo(() => {
    const p = latestPrompt() || props.proposal.prompt
    if (p.length <= 280) return p
    return p.slice(0, 280) + "…"
  })

  const onApply = async () => {
    const uid = user()?.uid
    if (!uid) {
      setErrorMsg("Not signed in")
      setOverride("error")
      return
    }
    const kgID = proposalKgID()
    if (!scopeReady() || kgID === undefined) {
      setErrorMsg("Open the task's workspace before approving")
      setOverride("error")
      return
    }
    setOverride("applying")
    setErrorMsg("")
    try {
      await approveAgentJob(uid, props.proposal.jobId)
      setOverride("applied")
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to approve job")
      setOverride("error")
    } finally {
      invalidateAgentJobScope(uid, kgID, props.proposal.jobId)
    }
  }

  const openExactTask = () => {
    const uid = user()?.uid
    const kgID = proposalKgID()
    if (!uid || !scopeReady() || kgID === undefined) return
    requestAgentTask({
      jobId: props.proposal.jobId,
      userId: uid,
      kgID,
    })
  }

  const onCancel = async () => {
    const uid = user()?.uid
    if (!uid) {
      setErrorMsg("Not signed in")
      setOverride("error")
      return
    }
    const kgID = proposalKgID()
    if (!scopeReady() || kgID === undefined) {
      setErrorMsg("Open the task's workspace before cancelling")
      setOverride("error")
      return
    }
    setOverride("applying")
    setErrorMsg("")
    try {
      await cancelAgentJob(uid, props.proposal.jobId)
      setOverride("cancelled")
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to cancel job")
      setOverride("error")
    } finally {
      invalidateAgentJobScope(uid, kgID, props.proposal.jobId)
    }
  }

  return (
    <div class="rounded-md border border-amber-200 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/20">
      <div class="flex items-start gap-2 p-3">
        <Show
          when={isDocx()}
          fallback={
            <Terminal
              size={16}
              class="mt-0.5 text-amber-600 dark:text-amber-400"
            />
          }
        >
          <FileText
            size={16}
            class="mt-0.5 text-amber-600 dark:text-amber-400"
          />
        </Show>
        <div class="min-w-0 flex-1 text-left">
          <div class="text-sm font-medium text-amber-700 dark:text-amber-300">
            <Show
              when={local() === "applied"}
              fallback={isDocx() ? "Word document" : "Agent job"}
            >
              {isDocx() ? "Document queued" : "Agent dispatched"}
            </Show>
          </div>
          <div class="text-xs text-muted-foreground">
            <Show
              when={local() === "applied"}
              fallback={
                isDocx()
                  ? "Design, compile, render, and visually inspect a real DOCX"
                  : "Ditto Code coding harness — review and approve to run"
              }
            >
              {isDocx()
                ? "DOCX Studio is building and checking this document"
                : "Ditto Code is working on this task"}
            </Show>
          </div>
        </div>
        <Show when={isStale()}>
          <span
            class="flex shrink-0 items-center gap-1 rounded-full border border-amber-400 bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-700 dark:border-amber-600 dark:bg-amber-900/40 dark:text-amber-300"
            title="These instructions were updated after this card. The task below shows the latest version."
          >
            <AlertTriangle size={11} />
            Updated
          </span>
        </Show>
        <Show when={local() === "applied"}>
          <Check size={16} class="text-green-600 dark:text-green-400" />
        </Show>
      </div>

      <div class="border-t border-amber-100 px-3 py-2 dark:border-amber-900">
        <div class="flex items-center gap-1.5">
          <div class="text-xs font-medium text-muted-foreground">Task</div>
          <Show when={isStale()}>
            <span class="text-[10px] font-medium text-amber-600 dark:text-amber-400">
              · latest
            </span>
          </Show>
        </div>
        <p class="mt-1 whitespace-pre-wrap text-[13px] leading-snug text-foreground">
          {promptPreview()}
        </p>
        <Show when={isStale()}>
          <p class="mt-1.5 text-[11px] text-amber-700 dark:text-amber-400">
            The instructions for this task were updated after this card was
            posted. You&apos;re approving the latest version shown above.
          </p>
        </Show>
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
          pipeline:{" "}
          <span class="font-mono text-foreground">{agentLabel()}</span>
        </span>
        <Show when={props.proposal.model}>
          <span>
            model:{" "}
            <span class="font-mono text-foreground">
              {props.proposal.model}
            </span>
          </span>
        </Show>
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
          <Button
            size="sm"
            onClick={onApply}
            disabled={!scopeReady()}
            title={
              !scopeReady()
                ? "Open this task's workspace to approve"
                : undefined
            }
          >
            Approve &amp; run
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={onCancel}
            disabled={!scopeReady()}
            title={
              !scopeReady() ? "Open this task's workspace to cancel" : undefined
            }
          >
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
          <Button
            size="sm"
            variant="outline"
            onClick={openExactTask}
            disabled={!scopeReady()}
            title={
              !scopeReady()
                ? "Open this task's workspace to track it"
                : undefined
            }
            class="min-h-11 gap-1.5 border-green-600/30 text-green-700 dark:text-green-400"
            aria-label={`Track task ${props.proposal.jobId} in Tasks`}
          >
            <Check size={14} />
            Track progress in Tasks
          </Button>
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
                // Re-offer both Approve and Cancel rather than blindly retrying
                // the failed action — retrying a failed *cancel* with onApply
                // would dispatch the job the user was trying to dismiss.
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
