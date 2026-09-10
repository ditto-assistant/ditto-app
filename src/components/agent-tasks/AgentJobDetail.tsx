import {
  AlertTriangle,
  ArrowLeft,
  Briefcase,
  Check,
  ChevronRight,
  Clock,
  Coins,
  Compass,
  Cpu,
  FileText,
  HelpCircle,
  Pause,
  Play,
  RefreshCw,
  Send,
  StopCircle,
  Trash2,
  X,
} from "lucide-solid"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import { createEffect, createSignal, on, onCleanup, Show } from "solid-js"
import { Portal } from "solid-js/web"
import { toast } from "sonner-solid"
import {
  type AgentJob,
  pauseAgentJob,
  resumeAgentJob,
  sendAgentJobMessage,
} from "@/api/agentJobs"
import { useAuth } from "@/hooks/useAuth"
import { useAgentJobArtifacts, useAgentJobEvents } from "@/hooks/useAgentJobs"
import { msg, T, useT, Var } from "@/i18n"
import { cn } from "@/lib/utils"
import {
  rightSidebarOpen,
  setRightPaneTab,
  useArtifactViewer,
} from "@/hooks/useArtifactViewer"
import { requestFiles } from "@/hooks/useHomeScreen"
import { setFilesSurfaceWorkspaceId } from "@/hooks/useFilesSurfaceSelection"
import { findDocxJobArtifact } from "@/lib/taskArtifacts"
import { queryClient } from "@/lib/queryClient"
import { StatusBadge } from "./StatusBadge"
import { CollapsibleSection } from "./CollapsibleSection"
import { AgentEventLog } from "./AgentEventLog"
import { AgentJobArtifacts } from "./AgentJobArtifacts"
import { JobQAPanel } from "./JobQAPanel"
import { harnessLabel } from "@/lib/harness"

interface AgentJobDetailProps {
  job: AgentJob
  canMutate: boolean
  onBack: () => void
  onApprove: (jobId: string) => Promise<void>
  /** Opens a delete confirmation; deletion + closing this view happen on confirm. */
  onDelete: (jobId: string) => Promise<void>
  onCancel: (jobId: string) => Promise<void>
}

function formatRuntime(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)}s`
  const m = Math.floor(seconds / 60)
  const s = Math.round(seconds % 60)
  return s > 0 ? `${m}m ${s}s` : `${m}m`
}

function formatCost(millicents: number): string {
  if (millicents === 0) return "$0.00"
  return `$${(millicents / 100_000).toFixed(4)}`
}

// Friendly badge text for backend error codes. Unknown codes fall through to
// the raw value so new server-side codes still render something sensible.
const ERROR_CODE_LABELS: Record<string, string> = {
  EXECUTION_START_FAILED: msg("Couldn't start"),
  EXECUTION_FAILED: msg("Execution failed"),
  RUNNER_DIED: msg("Runner stopped"),
  TIMEOUT: msg("Timed out"),
  DISPATCH_FAILED: msg("Never started"),
}

function errorCodeLabel(code: string): string {
  return ERROR_CODE_LABELS[code] ?? code
}

// Live countdown of the agent's remaining run time. The wall-clock timeout keeps
// ticking even while paused, so this always counts down for a running job.
function TimeRemaining(props: { startISO: string; timeoutSeconds: number }) {
  const t = useT()
  const [now, setNow] = createSignal(Date.now())
  const timer = setInterval(() => setNow(Date.now()), 1000)
  onCleanup(() => clearInterval(timer))
  const remaining = () =>
    Math.max(
      0,
      props.timeoutSeconds -
        Math.floor((now() - new Date(props.startISO).getTime()) / 1000)
    )
  const label = () => {
    const r = remaining()
    const m = Math.floor(r / 60)
    const s = r % 60
    return `${m}:${String(s).padStart(2, "0")}`
  }
  return (
    <span
      class={cn(
        "flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium tabular-nums",
        remaining() <= 60
          ? "bg-amber-400/15 text-amber-400"
          : "bg-muted text-muted-foreground"
      )}
      title={t(msg("Time remaining"))}
    >
      <Clock class="h-3 w-3" />
      <T>
        <Var>{label()}</Var> left
      </T>
    </span>
  )
}

export function AgentJobDetail(props: AgentJobDetailProps) {
  const t = useT()
  const { user } = useAuth()
  const [acting, setActing] = createSignal(false)
  const [paused, setPaused] = createSignal(false)
  const [message, setMessage] = createSignal("")
  const [askMode, setAskMode] = createSignal(false)
  const [sending, setSending] = createSignal(false)
  const [showTask, setShowTask] = createSignal(false)
  // Title chip text: the flash-lite title, falling back to the prompt's first
  // line while the title is still empty / generating.
  const taskTitle = () =>
    props.job.title?.trim() ||
    props.job.prompt.split("\n")[0].trim().slice(0, 60) ||
    t(msg("Task"))
  const isRunning = () =>
    props.job.status === "running" || props.job.status === "pending"
  const isDocx = () => props.job.executionKind === "docx"
  const pipelineLabel = () =>
    isDocx() ? t(msg("DOCX Studio")) : harnessLabel(props.job.harness)
  // Live controls (message/pause) need an actually-running agent.
  const isLive = () => props.job.status === "running"
  // The agent can only receive a steer/ask message once it has booted and
  // started producing events (its OpenHands event store exists). Before that,
  // firstEventAt is null and a message would be lost — so gate the input on it.
  const agentReady = () => isLive() && !isDocx() && !!props.job.firstEventAt
  const startISO = () => props.job.startedAt ?? props.job.createdAt
  const isAwaitingApproval = () => props.job.status === "awaiting_approval"
  // A run's files are uploaded when it ends (success, failure, or timeout-backup
  // on cancel), so only fetch the per-run artifact manifest once it's terminal.
  const isTerminal = () =>
    props.job.status === "completed" ||
    props.job.status === "failed" ||
    props.job.status === "cancelled"

  const handlePauseResume = async () => {
    const uid = user()?.uid
    if (!props.canMutate || !uid || acting()) return
    setActing(true)
    const next = !paused()
    try {
      if (next) await pauseAgentJob(uid, props.job.id)
      else await resumeAgentJob(uid, props.job.id)
      setPaused(next)
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : t(msg("Failed to pause/resume"))
      )
    } finally {
      setActing(false)
    }
  }

  const handleSend = async () => {
    const uid = user()?.uid
    const text = message().trim()
    if (!props.canMutate || !uid || !text || sending() || !agentReady()) return
    setSending(true)
    try {
      await sendAgentJobMessage(
        uid,
        props.job.id,
        text,
        askMode() ? "ask" : "steer"
      )
      setMessage("")
      toast.success(
        askMode()
          ? t(msg("Question sent"))
          : t(msg("Guidance sent to the agent"))
      )
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : t(msg("Failed to send message"))
      )
    } finally {
      setSending(false)
    }
  }

  const eventsQuery = useAgentJobEvents(
    () => props.job.id,
    () => props.job.kgId,
    isRunning
  )
  const docxArtifacts = useAgentJobArtifacts(
    () => props.job.id,
    () => isDocx() && props.job.status === "completed"
  )
  const completedDocx = () =>
    docxArtifacts.isPending
      ? undefined
      : findDocxJobArtifact(docxArtifacts.data?.artifacts ?? [])
  const { viewArtifact } = useArtifactViewer()

  const openCompletedDocx = () => {
    const artifact = completedDocx()
    if (!artifact) return
    queryClient.invalidateQueries({ queryKey: ["agent-artifacts"] })
    viewArtifact(artifact.id, artifact.agentId)
    if (typeof document === "undefined") return
    const filesInCenter = document.querySelector('[data-main-surface="files"]')
    if (filesInCenter) {
      window.dispatchEvent(
        new CustomEvent("ditto:set-files-tab", { detail: { tab: "files" } })
      )
    } else {
      setRightPaneTab("files")
    }
    window.setTimeout(() => {
      window.dispatchEvent(
        new CustomEvent("ditto:set-artifact-filter", {
          detail: {
            filter: "markdown",
            expandFolder: artifact.path.startsWith("reports/")
              ? "reports"
              : undefined,
          },
        })
      )
    }, 100)
  }

  createEffect(
    on(
      () => props.job.status,
      (status, prevStatus) => {
        if (
          prevStatus &&
          prevStatus !== status &&
          (status === "completed" ||
            status === "failed" ||
            status === "cancelled")
        ) {
          queryClient.invalidateQueries({ queryKey: ["agent-artifacts"] })
        }
      }
    )
  )

  const handleApprove = async () => {
    if (!props.canMutate || acting()) return
    setActing(true)
    try {
      await props.onApprove(props.job.id)
    } catch (err) {
      // Approve has an expected failure mode: the backend only claims from
      // awaiting_approval, so losing the race (chat card / another device)
      // errors. Surface it; the hook invalidated queries so the pane re-resolves.
      toast.error(
        err instanceof Error ? err.message : t(msg("Failed to approve job"))
      )
    } finally {
      setActing(false)
    }
  }

  const handleCancel = async () => {
    if (!props.canMutate || acting()) return
    setActing(true)
    try {
      await props.onCancel(props.job.id)
    } finally {
      setActing(false)
    }
  }

  const handleDelete = async () => {
    if (!props.canMutate || acting()) return
    setActing(true)
    try {
      // Opens the confirmation dialog and returns; the parent deletes and
      // closes this view only when the user confirms. Navigating here would
      // kick the user back to the list even when they cancel the dialog.
      await props.onDelete(props.job.id)
    } finally {
      setActing(false)
    }
  }

  return (
    <div class="flex flex-col gap-4 p-4">
      {/* Header */}
      <div
        data-testid="task-detail-header"
        class="flex flex-wrap items-start gap-3"
      >
        <button
          type="button"
          onClick={props.onBack}
          aria-label={t(msg("Back to tasks"))}
          class="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ArrowLeft class="h-4 w-4" />
        </button>
        <div class="flex min-h-11 min-w-0 flex-[1_1_180px] flex-wrap items-center gap-2">
          <StatusBadge status={props.job.status} />
          <span class="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
            {pipelineLabel()}
          </span>
          <Show when={isLive()}>
            <TimeRemaining
              startISO={startISO()}
              timeoutSeconds={props.job.timeoutSeconds}
            />
            <Show when={!isDocx() && paused()}>
              <span class="rounded-md bg-sky-400/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-400">
                <T>Paused</T>
              </span>
            </Show>
          </Show>
          {/* Shown only when the reconciler has auto-relaunched a startup
              failure, so a retry is never silent. */}
          <Show when={(props.job.attempt ?? 1) > 1}>
            <span
              class="flex items-center gap-1 rounded-md bg-blue-400/10 px-1.5 py-0.5 text-[10px] font-medium text-blue-400"
              title={t(
                msg(
                  "This job was automatically retried after its runner failed to start."
                )
              )}
            >
              <RefreshCw class="h-3 w-3" />
              <T>
                Attempt <Var>{props.job.attempt}</Var> of{" "}
                <Var>{props.job.maxAttempts}</Var>
              </T>
            </span>
          </Show>
        </div>
        <div
          data-testid="task-detail-actions"
          class="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2 max-sm:ml-0 max-sm:w-full max-sm:justify-start"
        >
          {/* Durable, refresh-proof approve for a job stuck awaiting approval —
              the same gate the inline chat card offers, but server-backed so it
              survives reload / a lost chat card. */}
          <Show when={props.canMutate && isAwaitingApproval()}>
            <button
              type="button"
              onClick={handleApprove}
              disabled={acting()}
              class="flex min-h-11 items-center gap-1.5 rounded-lg border border-green-400/30 bg-green-400/10 px-3 text-[11px] font-medium text-green-400 transition-colors hover:bg-green-400/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            >
              <Check class="h-3.5 w-3.5" />
              <T>Approve &amp; run</T>
            </button>
          </Show>
          <Show when={props.canMutate && isLive() && !isDocx()}>
            <button
              type="button"
              onClick={handlePauseResume}
              disabled={acting()}
              class="flex min-h-11 items-center gap-1.5 rounded-lg border border-sky-400/30 bg-sky-400/10 px-3 text-[11px] font-medium text-sky-400 transition-colors hover:bg-sky-400/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            >
              <Show when={paused()} fallback={<Pause class="h-3.5 w-3.5" />}>
                <Play class="h-3.5 w-3.5" />
              </Show>
              {paused() ? <T>Resume</T> : <T>Pause</T>}
            </button>
          </Show>
          <Show when={props.canMutate && (isRunning() || isAwaitingApproval())}>
            <button
              type="button"
              onClick={handleCancel}
              disabled={acting()}
              class="flex min-h-11 items-center gap-1.5 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 text-[11px] font-medium text-amber-400 transition-colors hover:bg-amber-400/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            >
              <StopCircle class="h-3.5 w-3.5" />
              {isAwaitingApproval() ? <T>Cancel</T> : <T>Stop</T>}
            </button>
          </Show>
          <Show when={props.canMutate}>
            <button
              type="button"
              onClick={handleDelete}
              disabled={acting()}
              class="flex min-h-11 items-center gap-1.5 rounded-lg border border-red-400/30 bg-red-400/10 px-3 text-[11px] font-medium text-red-400 transition-colors hover:bg-red-400/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            >
              <Trash2 class="h-3.5 w-3.5" />
              <T>Delete</T>
            </button>
          </Show>
        </div>
      </div>

      {/* Task chip — the task lives here now (not a separate card); click to
          read the full prompt rendered as markdown. */}
      <button
        type="button"
        onClick={() => setShowTask(true)}
        class="flex min-h-11 items-center gap-2 self-start rounded-lg border border-border bg-muted/30 px-3 py-2 text-left text-[12px] transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        title={t(msg("View full task"))}
      >
        <FileText class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <Show when={isLive()}>
          <span class="text-muted-foreground">
            <T>Working on</T>
          </span>
        </Show>
        <span class="font-medium text-foreground/90">{taskTitle()}</span>
        <ChevronRight class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      </button>

      {/* View in Files */}
      <Show when={props.job.status === "completed" && isDocx()}>
        <button
          type="button"
          onClick={openCompletedDocx}
          disabled={docxArtifacts.isPending || !completedDocx()}
          aria-busy={docxArtifacts.isPending}
          class="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-primary/30 bg-primary/10 px-4 py-3 text-[13px] font-medium text-primary transition-colors hover:bg-primary/20 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <FileText class="h-4 w-4" />
          {docxArtifacts.isPending ? (
            <T>Finding document…</T>
          ) : completedDocx() ? (
            <T>Open document</T>
          ) : (
            <T>Document unavailable</T>
          )}
        </button>
      </Show>
      <Show when={props.job.status === "completed" && !isDocx()}>
        <button
          type="button"
          onClick={() => {
            queryClient.invalidateQueries({ queryKey: ["agent-artifacts"] })
            setFilesSurfaceWorkspaceId(props.job.agentId || "main")
            // Open files view first, then set filter after it mounts
            const filesInCenter = document.querySelector(
              '[data-main-surface="files"]'
            )
            if (filesInCenter) {
              // Files already in center — switch its tab to files
              window.dispatchEvent(
                new CustomEvent("ditto:set-files-tab", {
                  detail: { tab: "files" },
                })
              )
            } else if (rightSidebarOpen()) {
              setRightPaneTab("files")
            } else {
              requestFiles({ workspaceId: props.job.agentId || "main" })
            }
            // Delay filter event so the Files view has time to mount
            setTimeout(() => {
              window.dispatchEvent(
                new CustomEvent("ditto:set-artifact-filter", {
                  detail: { filter: "projects" },
                })
              )
            }, 100)
          }}
          class="flex w-full items-center justify-center gap-2 rounded-xl border border-primary/30 bg-primary/10 px-4 py-3 text-[13px] font-medium text-primary transition-colors hover:bg-primary/20"
        >
          <Briefcase class="h-4 w-4" />
          <T>View project in Files</T>
        </button>
      </Show>

      {/* Per-run artifacts + manifest: every file this run produced, including
          ones that weren't saved (with a reason). */}
      <Show when={isTerminal()}>
        <AgentJobArtifacts
          jobId={props.job.id}
          executionKind={props.job.executionKind}
          enabled={isTerminal}
        />
      </Show>

      {/* Q&A — your /ask questions paired with the agent's answers */}
      <JobQAPanel events={eventsQuery.events()} />

      {/* Event Log */}
      <AgentEventLog
        events={eventsQuery.events()}
        isRunning={isRunning()}
        jobId={props.job.id}
        jobCreatedAt={props.job.createdAt}
        cloudRunStatus={props.job.cloudRunStatus}
        firstEventAt={props.job.firstEventAt}
        executionKind={props.job.executionKind}
      />

      {/* Error */}
      <Show when={props.job.errorMessage}>
        <div class="rounded-xl border border-red-400/20 bg-red-400/5 p-4">
          <div class="flex items-center gap-2 text-[13px] font-medium text-red-400">
            <AlertTriangle class="h-4 w-4" />
            <T>Error</T>
            <Show when={props.job.errorCode}>
              <span class="rounded bg-red-400/10 px-1.5 py-0.5 text-[10px]">
                {t(errorCodeLabel(props.job.errorCode!))}
              </span>
            </Show>
          </div>
          <p class="mt-2 whitespace-pre-wrap text-[13px] leading-relaxed text-red-300/85">
            {props.job.errorMessage}
          </p>
        </div>
      </Show>

      {/* Usage Stats */}
      <Show
        when={
          props.job.modelCalls > 0 ||
          props.job.totalTokens > 0 ||
          props.job.runtimeSeconds > 0
        }
      >
        <CollapsibleSection title={t(msg("Usage"))} defaultExpanded={false}>
          <div class="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <StatCard
              icon={<Cpu class="h-3.5 w-3.5" />}
              label={t(msg("Model Calls"))}
              value={String(props.job.modelCalls)}
            />
            <StatCard
              label={t(msg("Input Tokens"))}
              value={props.job.inputTokens.toLocaleString()}
            />
            <StatCard
              label={t(msg("Output Tokens"))}
              value={props.job.outputTokens.toLocaleString()}
            />
            <StatCard
              label={t(msg("Total Tokens"))}
              value={props.job.totalTokens.toLocaleString()}
            />
            <StatCard
              icon={<Coins class="h-3.5 w-3.5" />}
              label={t(msg("Est. Cost"))}
              value={formatCost(props.job.estimatedCostMillicents)}
            />
            <StatCard
              icon={<Clock class="h-3.5 w-3.5" />}
              label={t(msg("Runtime"))}
              value={formatRuntime(props.job.runtimeSeconds)}
            />
          </div>
        </CollapsibleSection>
      </Show>

      {/* Chat message bar — pinned to the bottom for a running agent */}
      <Show when={props.canMutate && isLive() && !isDocx()}>
        <div class="sticky bottom-0 z-10 -mx-4 mt-auto border-t border-border bg-background/95 px-4 pb-4 pt-3 backdrop-blur">
          <div class="mx-auto flex max-w-3xl items-center gap-1.5">
            <button
              type="button"
              onClick={() => setAskMode((v) => !v)}
              class={cn(
                "flex h-10 shrink-0 items-center gap-1 rounded-lg px-3 text-[12px] font-medium transition-colors",
                askMode()
                  ? "bg-primary/15 text-primary"
                  : "bg-muted text-muted-foreground hover:text-foreground"
              )}
              title={
                askMode()
                  ? t(msg("Ask — answered inline without changing the task"))
                  : t(msg("Steer — redirects the agent's work"))
              }
            >
              <Show when={askMode()} fallback={<Compass class="h-4 w-4" />}>
                <HelpCircle class="h-4 w-4" />
              </Show>
              {askMode() ? <T>Ask</T> : <T>Steer</T>}
            </button>
            <input
              type="text"
              value={message()}
              disabled={!agentReady()}
              onInput={(e) => setMessage(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleSend()
              }}
              placeholder={
                !agentReady()
                  ? t(msg("Agent is starting up…"))
                  : askMode()
                    ? t(msg("Ask the agent a question…"))
                    : t(msg("Message the agent to steer it…"))
              }
              class="h-10 min-w-0 flex-1 rounded-lg border border-border bg-card px-3 text-[13px] outline-none focus-visible:ring-1 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-60"
            />
            <button
              type="button"
              onClick={handleSend}
              disabled={!agentReady() || sending() || !message().trim()}
              class="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground transition-opacity disabled:opacity-40"
              title={
                agentReady()
                  ? t(msg("Send"))
                  : t(msg("Agent is still starting up"))
              }
            >
              <Send class="h-4 w-4" />
            </button>
          </div>
        </div>
      </Show>

      {/* Full task, rendered as markdown. Portalled to <body> so it isn't
          trapped behind the chat composer's stacking context. */}
      <Show when={showTask()}>
        <Portal>
          <div
            class="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 p-4"
            onClick={() => setShowTask(false)}
          >
            <div
              class="flex max-h-[80vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div class="flex items-center justify-between border-b border-border px-4 py-3">
                <div class="flex min-w-0 items-center gap-2 text-[13px] font-semibold text-foreground">
                  <FileText class="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span class="truncate">{taskTitle()}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowTask(false)}
                  class="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <X class="h-4 w-4" />
                </button>
              </div>
              <div class="overflow-auto px-4 py-3 text-[13px] leading-relaxed">
                <MarkdownRenderer>{props.job.prompt}</MarkdownRenderer>
              </div>
            </div>
          </div>
        </Portal>
      </Show>
    </div>
  )
}

function StatCard(props: { label: string; value: string; icon?: any }) {
  return (
    <div class="rounded-lg border border-border bg-muted/30 px-3 py-2">
      <div class="flex items-center gap-1.5 text-[10px] text-muted-foreground">
        <Show when={props.icon}>{props.icon}</Show>
        {props.label}
      </div>
      <div class="mt-0.5 text-[13px] font-medium text-foreground">
        {props.value}
      </div>
    </div>
  )
}
