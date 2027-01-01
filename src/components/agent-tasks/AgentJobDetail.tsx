import "@/components/code/Code.css"
import { queryData } from "@/lib/queryData"
import { CircleAlert, Compass, HelpCircle } from "lucide-solid"
import { codeTaskTitle } from "@/components/code/codeTasks"
import { TaskBarFrame } from "@/components/code/CodeTaskBar"
import { TaskRecoveryStatus } from "@/components/code/TaskRecoveryStatus"
import ChatScroller from "@/components/chat/ChatScroller"
import { BrandIcon } from "@/components/shell/Brand"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  createEffect,
  createMemo,
  createSignal,
  onSettled,
  Show,
} from "solid-js"
import { toast } from "@/lib/toast"
import {
  type AgentJob,
  pauseAgentJob,
  resumeAgentJob,
  sendAgentJobMessage,
} from "@/api/agentJobs"
import { useAuth } from "@/hooks/useAuth"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useRecentProjects } from "@/hooks/useAgentArtifacts"
import {
  useAgentJobArtifacts,
  useAgentJobArtifactsInfinite,
  useAgentJobEvents,
} from "@/hooks/useAgentJobs"
import { msg, T, useT, Var } from "@/i18n"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { requestFiles } from "@/hooks/useHomeScreen"
import { findDocxJobArtifact, jobHasProject } from "@/lib/taskArtifacts"
import { queryClient } from "@/lib/queryClient"
import { AgentJobArtifacts } from "./AgentJobArtifacts"
import { jobErrorLabel } from "./jobErrorLabel"
import { JobTranscript } from "./JobTranscript"
import { jobTokenUsage } from "./jobTranscriptModel"
import { harnessLabel } from "@/lib/harness"
import { usageCostLabel } from "@/components/chat-message/usageCostLabel"

interface AgentJobDetailProps {
  job: AgentJob
  canMutate: boolean
  onBack: () => void
  /** Where Back leads, when that isn't the task list. */
  backLabel?: string
  onApprove: (jobId: string) => Promise<void>
  /** Opens a delete confirmation; deletion + closing this view happen on confirm. */
  onDelete: (jobId: string) => Promise<void>
  onCancel: (jobId: string) => Promise<void>
  /**
   * Fill a height-bounded parent and scroll the run inside it, like a chat
   * (Code). Off where the view sits in a scrolling page (Files › Tasks).
   */
  fill?: boolean
}

function formatRuntime(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)}s`
  const m = Math.floor(seconds / 60)
  const s = Math.round(seconds % 60)
  return s > 0 ? `${m}m ${s}s` : `${m}m`
}

// Live countdown of the agent's remaining run time. The wall-clock timeout keeps
// ticking even while paused, so this always counts down for a running job.
function TimeRemaining(props: { startISO: string; timeoutSeconds: number }) {
  const [now, setNow] = createSignal(Date.now())
  onSettled(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  })
  const remaining = () =>
    Math.max(
      0,
      props.timeoutSeconds -
        Math.floor((now() - new Date(props.startISO).getTime()) / 1000)
    )
  const label = () => {
    const r = remaining()
    return `${Math.floor(r / 60)}:${String(r % 60).padStart(2, "0")}`
  }
  return (
    <span
      class={["tabular-nums", { "code-task-bar-warning": remaining() <= 60 }]}
    >
      <T>
        <Var>{label()}</Var> left
      </T>
    </span>
  )
}

/**
 * A task's run, read like a chat: the task bar (status, where, controls)
 * above the conversation — the prompt and every steer as your messages, the
 * agent's reasoning, tool calls and answer as its reply, in the chat's own
 * components — and, while it runs, a composer to steer it.
 */
export function AgentJobDetail(props: AgentJobDetailProps) {
  const t = useT()
  const { user } = useAuth()
  const [acting, setActing] = createSignal(false)
  const [paused, setPaused] = createSignal(false)
  const [message, setMessage] = createSignal("")
  const [askMode, setAskMode] = createSignal(false)
  const [sending, setSending] = createSignal(false)
  const isRunning = () =>
    props.job.status === "running" || props.job.status === "pending"
  const isDocx = () => props.job.executionKind === "docx"
  // Live controls (message/pause) need an actually-running agent.
  const isLive = () => props.job.status === "running"
  const isAwaitingApproval = () => props.job.status === "awaiting_approval"
  // A run's files are uploaded when it ends (success, failure, or timeout-backup
  // on cancel), so only fetch the per-run artifact manifest once it's terminal.
  const isTerminal = () =>
    props.job.status === "completed" ||
    props.job.status === "failed" ||
    props.job.status === "cancelled"
  // Pause and Steer drive the runner directly; a Router task's thread has its
  // own composer and Stop.
  const canSteer = () =>
    props.canMutate && isLive() && !isDocx() && !props.job.threadId

  const eventsQuery = useAgentJobEvents(
    () => props.job.id,
    () => props.job.kgId,
    isRunning
  )
  // The agent can only receive a steer/ask message once it has booted and
  // started producing events. The events are polled faster than the job, so a
  // recorded work event counts too: the composer must not say "starting up"
  // under the agent's first reply.
  // Once seen, a work event stays seen for this job: a blank poll must not
  // put the composer back to "starting up".
  const sawWork = createMemo((previous?: { jobId: string; seen: boolean }) => ({
    jobId: props.job.id,
    seen:
      (previous?.jobId === props.job.id && previous.seen) ||
      eventsQuery
        .events()
        .some((event) => event.eventType.startsWith("agent_")),
  }))
  const agentReady = () =>
    isLive() && !isDocx() && (!!props.job.firstEventAt || sawWork().seen)
  const usage = createMemo(() => jobTokenUsage(props.job))
  const roomy = useMediaQuery("(min-width: 640px)")

  const docxArtifacts = useAgentJobArtifacts(
    () => props.job.id,
    () => isDocx() && props.job.status === "completed",
    () => props.job.kgId
  )
  const completedDocx = () =>
    docxArtifacts.isPending
      ? undefined
      : findDocxJobArtifact(queryData(docxArtifacts)?.artifacts ?? [])
  // Files only has a project to show when the run saved files into one. The
  // files are the ones "Files produced" lists, so both share one request.
  const madeCode = () => !isDocx() && props.job.status === "completed"
  const runFiles = useAgentJobArtifactsInfinite(() => props.job.id, madeCode)
  const filesProjects = useRecentProjects({ enabled: madeCode })
  const hasProject = createMemo(
    () =>
      madeCode() &&
      jobHasProject(
        props.job.agentId,
        queryData(filesProjects) ?? [],
        (queryData(runFiles)?.pages ?? []).flatMap((page) => page.artifacts)
      )
  )
  // A project list read just before this run ended doesn't have its project.
  createEffect(
    () => props.job.status,
    (status, previous) => {
      if (previous && previous !== status && status === "completed")
        void queryClient.invalidateQueries({ queryKey: ["agent-projects"] })
    }
  )
  const { viewArtifact } = useArtifactViewer()
  const openCompletedDocx = () => {
    const artifact = completedDocx()
    if (!artifact) return
    queryClient.invalidateQueries({ queryKey: ["agent-artifacts"] })
    queryClient.invalidateQueries({ queryKey: ["agent-artifact"] })
    viewArtifact(artifact.id, artifact.agentId)
  }

  createEffect(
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
        queryClient.invalidateQueries({ queryKey: ["agent-artifact"] })
        queryClient.invalidateQueries({ queryKey: ["agent-job-artifacts"] })
        // The task lists (the Code panel's row) poll slowly; this view saw
        // the run end, so they should not keep saying Running.
        queryClient.invalidateQueries({ queryKey: ["agent-jobs"] })
      }
    }
  )

  const act = async (run: () => Promise<void>, failure: string) => {
    if (!props.canMutate || acting()) return
    setActing(true)
    try {
      await run()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t(failure))
    } finally {
      setActing(false)
    }
  }
  const handlePauseResume = () =>
    act(async () => {
      const uid = user()?.uid
      if (!uid) return
      const next = !paused()
      if (next) await pauseAgentJob(uid, props.job.id)
      else await resumeAgentJob(uid, props.job.id)
      setPaused(next)
    }, msg("Failed to pause/resume"))
  // Approve has an expected failure mode: the backend only claims from
  // awaiting_approval, so losing the race (chat card / another device) errors.
  // Surface it; the hook invalidated queries so the view re-resolves.
  const handleApprove = () =>
    act(() => props.onApprove(props.job.id), msg("Failed to approve job"))
  const handleCancel = () =>
    act(() => props.onCancel(props.job.id), msg("Couldn't stop the task"))
  // Opens the confirmation dialog and returns; the parent deletes and closes
  // this view only when the user confirms.
  const handleDelete = () =>
    act(() => props.onDelete(props.job.id), msg("Couldn't delete the task"))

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

  return (
    <section
      class={["code-task", { "is-fill": props.fill }]}
      data-testid="task-detail"
    >
      <TaskBarFrame
        job={props.job}
        title={codeTaskTitle(props.job, t(msg("Task")))}
        backLabel={props.backLabel ?? t(msg("Back to tasks"))}
        onBack={props.onBack}
        below={
          <Show when={props.job.threadId}>
            <TaskRecoveryStatus job={props.job} canMutate={props.canMutate} />
          </Show>
        }
        meta={
          <>
            {/* The least needed fact gives way on a phone. Not rendered
                there (rather than hidden), so no separator is left over. */}
            <Show when={roomy()}>
              <span>
                {isDocx()
                  ? t(msg("DOCX Studio"))
                  : harnessLabel(props.job.harness)}
              </span>
            </Show>
            <Show
              when={isLive()}
              fallback={
                <Show when={props.job.runtimeSeconds > 0}>
                  <span class="tabular-nums">
                    {formatRuntime(props.job.runtimeSeconds)}
                  </span>
                </Show>
              }
            >
              <TimeRemaining
                startISO={props.job.startedAt ?? props.job.createdAt}
                timeoutSeconds={props.job.timeoutSeconds}
              />
              <Show when={!isDocx() && paused()}>
                <span>
                  <T>Paused</T>
                </span>
              </Show>
            </Show>
            {/* A run that recorded no cost here says so in its reply's menu. */}
            <Show when={usage()?.costCredits ? usage() : undefined}>
              {(spent) => <span>{usageCostLabel(spent(), t)}</span>}
            </Show>
            {/* Only when the reconciler auto-relaunched a startup failure, so
                a retry is never silent. */}
            <Show when={(props.job.attempt ?? 1) > 1}>
              <span
                title={t(
                  msg(
                    "This job was automatically retried after its runner failed to start."
                  )
                )}
              >
                <T>
                  Attempt <Var>{props.job.attempt}</Var> of{" "}
                  <Var>{props.job.maxAttempts}</Var>
                </T>
              </span>
            </Show>
          </>
        }
      >
        {/* Durable, refresh-proof approve for a job stuck awaiting approval —
            the same gate the inline chat card offers. */}
        <Show when={props.canMutate && isAwaitingApproval()}>
          <button
            type="button"
            class="code-task-bar-button is-primary"
            onClick={() => void handleApprove()}
            disabled={acting()}
          >
            <BrandIcon name="check" size={14} />
            <span class="max-sm:sr-only">
              <T>Approve &amp; run</T>
            </span>
          </button>
        </Show>
        <Show when={props.canMutate && (isRunning() || isAwaitingApproval())}>
          <button
            type="button"
            class="code-task-bar-button"
            onClick={() => void handleCancel()}
            disabled={acting()}
          >
            <BrandIcon name="stop" size={14} />
            <span class="max-sm:sr-only">
              {isAwaitingApproval() ? <T>Cancel</T> : <T>Stop</T>}
            </span>
          </button>
        </Show>
        <Show when={props.canMutate}>
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger
              class="studio-icon-button"
              aria-label={t(msg("Task actions"))}
              title={t(msg("Task actions"))}
            >
              <BrandIcon name="more" />
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <Show when={canSteer()}>
                <DropdownMenuItem
                  disabled={acting()}
                  onSelect={() => void handlePauseResume()}
                >
                  <BrandIcon name={paused() ? "play" : "pause"} />
                  {paused() ? <T>Resume</T> : <T>Pause</T>}
                </DropdownMenuItem>
              </Show>
              <DropdownMenuItem
                variant="destructive"
                disabled={acting()}
                onSelect={() => void handleDelete()}
              >
                <BrandIcon name="trash" />
                <T>Delete</T>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </Show>
      </TaskBarFrame>

      <ChatScroller
        class="code-task-feed"
        scrollViewClassName="code-task-scroll"
        resetKey={props.job.id}
        isStreaming={isRunning()}
        role="log"
        aria-label={t(msg("Task activity"))}
      >
        <JobTranscript
          jobId={props.job.id}
          prompt={props.job.prompt}
          createdAt={props.job.createdAt}
          output={props.job.output}
          usage={usage()}
          events={eventsQuery.events()}
          isRunning={isRunning()}
          cloudRunStatus={props.job.cloudRunStatus}
          firstEventAt={props.job.firstEventAt}
          executionKind={props.job.executionKind}
        />
        {/* The run's results come after it, so they appear at completion
            without pushing the conversation down. */}
        <div class="messages-list code-task-after">
          <Show when={props.job.errorMessage}>
            <div class="chat-reply-interrupted" role="alert">
              <CircleAlert size={16} aria-hidden="true" />
              <p>
                <Show when={props.job.errorCode}>
                  {(code) => (
                    <strong>
                      {t(jobErrorLabel(code()))}
                      {". "}
                    </strong>
                  )}
                </Show>
                {props.job.errorMessage}
              </p>
            </div>
          </Show>
          <Show
            when={props.job.status === "cancelled" && !props.job.errorMessage}
          >
            <div class="chat-reply-interrupted" role="status">
              <p>
                <T>This task was stopped.</T>
              </p>
            </div>
          </Show>
          <Show
            when={
              props.job.status === "completed" && (isDocx() || hasProject())
            }
          >
            <div class="code-task-results">
              <Show
                when={isDocx()}
                fallback={
                  <button
                    type="button"
                    class="chat-reply-interrupted__retry"
                    onClick={() => {
                      queryClient.invalidateQueries({
                        queryKey: ["agent-artifacts"],
                      })
                      requestFiles({
                        workspaceId: props.job.agentId || "main",
                        view: "projects",
                      })
                    }}
                  >
                    <BrandIcon name="projects-folder" size={14} />
                    <T>View project in Files</T>
                  </button>
                }
              >
                <button
                  type="button"
                  class="chat-reply-interrupted__retry"
                  onClick={openCompletedDocx}
                  disabled={docxArtifacts.isPending || !completedDocx()}
                  aria-busy={docxArtifacts.isPending ? "true" : "false"}
                >
                  <BrandIcon name="file-doc" size={14} />
                  {docxArtifacts.isPending ? (
                    <T>Finding document…</T>
                  ) : completedDocx() ? (
                    <T>Open document</T>
                  ) : (
                    <T>Document unavailable</T>
                  )}
                </button>
              </Show>
            </div>
          </Show>
          {/* Every file this run produced, including ones that weren't saved
              (with a reason). */}
          <Show when={isTerminal()}>
            <AgentJobArtifacts
              jobId={props.job.id}
              executionKind={props.job.executionKind}
              enabled={isTerminal}
            />
          </Show>
        </div>
      </ChatScroller>

      {/* The chat composer's shape, for steering a running agent. */}
      <Show when={canSteer()}>
        <form
          class="code-task-steer"
          onSubmit={(event) => {
            event.preventDefault()
            void handleSend()
          }}
        >
          <button
            type="button"
            class="code-task-steer-mode"
            aria-pressed={askMode() ? "true" : "false"}
            onClick={() => setAskMode((v) => !v)}
            title={
              askMode()
                ? t(msg("Ask — answered inline without changing the task"))
                : t(msg("Steer — redirects the agent's work"))
            }
          >
            <Show when={askMode()} fallback={<Compass size={16} />}>
              <HelpCircle size={16} />
            </Show>
            {askMode() ? <T>Ask</T> : <T>Steer</T>}
          </button>
          <textarea
            rows={1}
            value={message()}
            disabled={!agentReady()}
            onInput={(e) => setMessage(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
                e.preventDefault()
                void handleSend()
              }
            }}
            aria-label={
              askMode()
                ? t(msg("Ask the agent a question…"))
                : t(msg("Message the agent to steer it…"))
            }
            placeholder={
              !agentReady()
                ? t(msg("Agent is starting up…"))
                : askMode()
                  ? t(msg("Ask the agent a question…"))
                  : t(msg("Message the agent to steer it…"))
            }
          />
          <button
            type="submit"
            class="code-task-steer-send"
            disabled={!agentReady() || sending() || !message().trim()}
            aria-label={
              agentReady()
                ? t(msg("Send"))
                : t(msg("Agent is still starting up"))
            }
          >
            <BrandIcon name="send" />
          </button>
        </form>
      </Show>
    </section>
  )
}
