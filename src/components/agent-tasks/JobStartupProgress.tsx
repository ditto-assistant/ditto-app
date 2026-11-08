import { createMemo, createSignal, onSettled, Show } from "solid-js"
import type { AgentJobEvent } from "@/api/agentJobs"
import { msg, T, useT, Var } from "@/i18n"
import type { JSX } from "@solidjs/web"

// Startup progress, shown in place of the reply while a task boots. The
// 3-5 min wait is mostly Cloud Run cold start (scheduling + image pull) before
// the runner executes, so the only signals across the window are the job's
// cloudRunStatus (PENDING → RUNNING), the runner's `startup_phase` events once
// the container is live, and firstEventAt (agent working). Elapsed time is
// shown separately but never used to claim a milestone.

type StartupStepId =
  | "queued"
  | "provisioning"
  | "container"
  | "workspace"
  | "runtime"
  | "ready"

const STARTUP_STEPS: { id: StartupStepId; label: string; hint?: string }[] = [
  { id: "queued", label: msg("Queued") },
  {
    id: "provisioning",
    label: msg("Provisioning compute"),
    hint: msg(
      "First start spins up a fresh container — this is the longest step."
    ),
  },
  { id: "container", label: msg("Starting container") },
  { id: "workspace", label: msg("Preparing workspace") },
  { id: "runtime", label: msg("Initializing AI runtime") },
  { id: "ready", label: msg("Agent ready") },
]

// Runner `startup_phase` payload.phase → step id. Kept in sync with the
// post_event "startup_phase" calls in runner/entrypoint.sh.
const PHASE_TO_STEP: Record<string, StartupStepId> = {
  container_started: "container",
  preparing_workspace: "workspace",
  initializing_runtime: "runtime",
  ready: "ready",
}

const stepIndex = (id: StartupStepId) =>
  STARTUP_STEPS.findIndex((s) => s.id === id)

export function startupStepIndex(
  cloudRunStatus: string | null | undefined,
  firstEventAt: string | null | undefined,
  events: readonly AgentJobEvent[]
): number {
  // RUNNING is the first authoritative signal that the container is live.
  let idx = stepIndex(
    (cloudRunStatus ?? "").toUpperCase() === "RUNNING"
      ? "container"
      : "provisioning"
  )
  for (const ev of events) {
    if (ev.eventType !== "startup_phase") continue
    const phase = ev.payload?.phase
    const step = typeof phase === "string" ? PHASE_TO_STEP[phase] : undefined
    if (step) idx = Math.max(idx, stepIndex(step))
  }
  if (firstEventAt) idx = stepIndex("ready")
  return idx
}

/**
 * The task's boot, as one quiet line on the reply side of the chat (like a
 * chat reply's start line): the step it has reached and how long it has taken.
 */
export function JobStartupProgress(props: {
  createdAt: string
  cloudRunStatus?: string | null
  firstEventAt?: string | null
  events: readonly AgentJobEvent[]
}): JSX.Element {
  const t = useT()
  const createdTime = () => new Date(props.createdAt).getTime()
  const [now, setNow] = createSignal(Date.now())
  onSettled(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  })
  const elapsed = () =>
    Number.isFinite(createdTime())
      ? Math.max(0, Math.floor((now() - createdTime()) / 1000))
      : 0
  const reached = createMemo(() =>
    startupStepIndex(props.cloudRunStatus, props.firstEventAt, props.events)
  )
  const hint = () =>
    reached() === stepIndex("provisioning") && elapsed() >= 90
      ? msg("Agent is still starting up")
      : STARTUP_STEPS[reached()]?.hint

  return (
    <div
      class="code-task-startup"
      role="status"
      aria-live="polite"
      data-testid="job-startup-progress"
    >
      <p class="code-task-startup-line">
        <span class="code-task-spinner" aria-hidden="true" />
        <span>{t(STARTUP_STEPS[reached()]?.label ?? msg("Loading"))}…</span>
        <span class="code-task-startup-elapsed" aria-hidden="true">
          <T>
            <Var>{elapsed()}</Var>s
          </T>
        </span>
      </p>
      <Show when={hint()}>
        {(text) => <p class="code-task-startup-hint">{t(text())}</p>}
      </Show>
    </div>
  )
}
