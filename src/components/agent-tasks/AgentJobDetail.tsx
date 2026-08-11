import {
  ArrowLeft,
  Clock,
  Compass,
  FileText,
  HelpCircle,
  Send,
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
import { cn } from "@/lib/utils"
import {
  rightSidebarOpen,
  setRightPaneTab,
  useArtifactViewer,
} from "@/hooks/useArtifactViewer"
import { requestFiles } from "@/hooks/useHomeScreen"
import { findDocxJobArtifact } from "@/lib/taskArtifacts"
import { queryClient } from "@/lib/queryClient"
import { AgentEventLog } from "./AgentEventLog"
import { AgentJobArtifacts } from "./AgentJobArtifacts"
import { JobQAPanel } from "./JobQAPanel"
import { harnessLabel } from "@/lib/harness"
import { DITTO_CATALOG_ID } from "@/a2ui"
import { agentJobToA2UI } from "@/a2ui/bridge/agentJobToA2UI"
import { A2UISurface } from "@/a2ui/render/A2UIRenderer"
import { createSurface } from "@/a2ui/runtime/surface"
import { useGenUIFileHost } from "@/components/chat-message/useGenUIFileHost"

interface AgentJobDetailProps {
  job: AgentJob
  canMutate: boolean
  onBack: () => void
  onApprove: (jobId: string) => Promise<void>
  /** Opens a delete confirmation; deletion + closing this view happen on confirm. */
  onDelete: (jobId: string) => Promise<void>
  onCancel: (jobId: string) => Promise<void>
}

// Friendly badge text for backend error codes. Unknown codes fall through to
// the raw value so new server-side codes still render something sensible.
const ERROR_CODE_LABELS: Record<string, string> = {
  EXECUTION_START_FAILED: "Couldn't start",
  EXECUTION_FAILED: "Execution failed",
  RUNNER_DIED: "Runner stopped",
  TIMEOUT: "Timed out",
  DISPATCH_FAILED: "Never started",
}

function errorCodeLabel(code: string): string {
  return ERROR_CODE_LABELS[code] ?? code
}

// Live countdown of the agent's remaining run time. The wall-clock timeout keeps
// ticking even while paused, so this always counts down for a running job.
function TimeRemaining(props: { startISO: string; timeoutSeconds: number }) {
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
      title="Time remaining"
    >
      <Clock class="h-3 w-3" />
      {label()} left
    </span>
  )
}

export function AgentJobDetail(props: AgentJobDetailProps) {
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
    "Task"
  const isRunning = () =>
    props.job.status === "running" || props.job.status === "pending"
  const isDocx = () => props.job.executionKind === "docx"
  const pipelineLabel = () =>
    isDocx() ? "DOCX Studio" : harnessLabel(props.job.harness)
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
      toast.error(err instanceof Error ? err.message : "Failed to pause/resume")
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
      toast.success(askMode() ? "Question sent" : "Guidance sent to the agent")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to send message")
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
  // Same resolver generated cards use, so any file reference this surface
  // renders fails closed on an artifact the viewer cannot access.
  const files = useGenUIFileHost()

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

  /** Opens the run's project in the Files surface, wherever Files currently is. */
  const openProjectInFiles = () => {
    queryClient.invalidateQueries({ queryKey: ["agent-artifacts"] })
    // Open the files view first, then set the filter once it has mounted.
    const filesInCenter = document.querySelector('[data-main-surface="files"]')
    if (filesInCenter) {
      window.dispatchEvent(
        new CustomEvent("ditto:set-files-tab", { detail: { tab: "files" } })
      )
    } else if (rightSidebarOpen()) {
      setRightPaneTab("files")
    } else {
      requestFiles()
    }
    setTimeout(() => {
      window.dispatchEvent(
        new CustomEvent("ditto:set-artifact-filter", {
          detail: { filter: "projects" },
        })
      )
    }, 100)
  }

  const handleApprove = async () => {
    if (!props.canMutate || acting()) return
    setActing(true)
    try {
      await props.onApprove(props.job.id)
    } catch (err) {
      // Approve has an expected failure mode: the backend only claims from
      // awaiting_approval, so losing the race (chat card / another device)
      // errors. Surface it; the hook invalidated queries so the pane re-resolves.
      toast.error(err instanceof Error ? err.message : "Failed to approve job")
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

  // --- A2UI surface for the job -------------------------------------------
  //
  // Actions are dispatched as EVENTS and handled here, so every mutation still
  // runs through the same guarded handlers as before — the bridge only decides
  // what is drawn, never what happens.
  const makeJobSurface = () =>
    createSurface({
      onEvent: (event) => {
        switch (event.name) {
          case "approve":
            void handleApprove()
            break
          case "pause":
          case "resume":
            void handlePauseResume()
            break
          case "stop":
            void handleCancel()
            break
          case "delete":
            void handleDelete()
            break
          case "openTask":
            setShowTask(true)
            break
          case "openFiles":
            openProjectInFiles()
            break
        }
      },
    })

  const headSurface = makeJobSurface()
  const footSurface = makeJobSurface()

  // Artifacts and activity stay native (see `agentJobToA2UI` for why), so they
  // are deliberately not passed to the bridge.
  const applyPart = (
    surface: ReturnType<typeof createSurface>,
    part: "head" | "foot"
  ) => {
    const bridged = agentJobToA2UI({
      part,
      job: {
        id: props.job.id,
        status: props.job.status,
        title: taskTitle(),
        prompt: props.job.prompt,
        pipelineLabel: pipelineLabel(),
        awaitingApproval: isAwaitingApproval(),
        paused: paused(),
        attempt: props.job.attempt ?? 1,
        maxAttempts: props.job.maxAttempts ?? 1,
        errorMessage: props.job.errorMessage,
        // Friendly text, not the raw server code — the bespoke error block
        // used to do this mapping and the bridge only renders what it is given.
        errorCode: props.job.errorCode
          ? errorCodeLabel(props.job.errorCode)
          : null,
        modelCalls: props.job.modelCalls,
        inputTokens: props.job.inputTokens,
        outputTokens: props.job.outputTokens,
        totalTokens: props.job.totalTokens,
        estimatedCostMillicents: props.job.estimatedCostMillicents,
        runtimeSeconds: props.job.runtimeSeconds,
      },
      capabilities: {
        canMutate: props.canMutate,
        canControlRun: !isDocx(),
      },
    })
    const surfaceId = `${props.job.id}:${part}`
    surface.apply({
      version: "v0.9",
      createSurface: { surfaceId, catalogId: DITTO_CATALOG_ID },
    })
    for (const [key, value] of Object.entries(bridged.data)) {
      surface.apply({
        version: "v0.9",
        updateDataModel: { surfaceId, path: `/${key}`, value },
      })
    }
    surface.apply({
      version: "v0.9",
      updateComponents: { surfaceId, components: bridged.components },
    })
  }

  createEffect(() => applyPart(headSurface, "head"))
  createEffect(() => applyPart(footSurface, "foot"))

  return (
    <div class="flex flex-col gap-4 p-4">
      {/* Back — navigation chrome stays native; it is not part of the job. */}
      <div class="flex items-start gap-3">
        <button
          type="button"
          onClick={props.onBack}
          aria-label="Back to tasks"
          class="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ArrowLeft class="h-4 w-4" />
        </button>
        <Show when={isLive()}>
          <TimeRemaining
            startISO={startISO()}
            timeoutSeconds={props.job.timeoutSeconds}
          />
        </Show>
      </div>

      {/* The job itself renders through A2UI — the same catalog and renderer
          that draw generated cards. Status, the task row, errors, usage and
          the action row all come from `agentJobToA2UI`, so this surface speaks
          one visual language with the rest of the product (and state is a
          glyph + label rather than a bespoke colour). */}
      <A2UISurface surface={headSurface} files={files} />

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
          {docxArtifacts.isPending
            ? "Finding document…"
            : completedDocx()
              ? "Open document"
              : "Document unavailable"}
        </button>
      </Show>

      {/* Per-run artifacts + manifest: every file this run produced, including
          ones that weren't saved (with a reason). */}
      <Show when={isTerminal()}>
        <AgentJobArtifacts jobId={props.job.id} enabled={isTerminal} />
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

      {/* Usage + the action row render BELOW the native panels, so the primary
          controls are the last thing on the screen rather than stranded in the
          middle of it. */}
      <A2UISurface surface={footSurface} files={files} />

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
                  ? "Ask — answered inline without changing the task"
                  : "Steer — redirects the agent's work"
              }
            >
              <Show when={askMode()} fallback={<Compass class="h-4 w-4" />}>
                <HelpCircle class="h-4 w-4" />
              </Show>
              {askMode() ? "Ask" : "Steer"}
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
                  ? "Agent is starting up…"
                  : askMode()
                    ? "Ask the agent a question…"
                    : "Message the agent to steer it…"
              }
              class="h-10 min-w-0 flex-1 rounded-lg border border-border bg-card px-3 text-[13px] outline-none focus-visible:ring-1 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-60"
            />
            <button
              type="button"
              onClick={handleSend}
              disabled={!agentReady() || sending() || !message().trim()}
              class="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground transition-opacity disabled:opacity-40"
              title={agentReady() ? "Send" : "Agent is still starting up"}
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
