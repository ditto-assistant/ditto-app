import {
  createEffect,
  createMemo,
  createSignal,
  For,
  on,
  onCleanup,
  Show,
} from "solid-js"
import type { AgentJobEvent } from "@/api/agentJobs"
import { msg, T, useT, Var } from "@/i18n"

interface AgentEventLogProps {
  events: AgentJobEvent[]
  isRunning: boolean
  /** Job id — resets the event accumulator on a real job switch. */
  jobId?: string
  /** ISO timestamp of when the job was created — drives startup phase text. */
  jobCreatedAt?: string
  /** Cloud Run execution status (PENDING/RUNNING) — drives the provisioning step. */
  cloudRunStatus?: string | null
  /** Stamped when the agent emits its first work event — marks "agent ready". */
  firstEventAt?: string | null
  /** Specialized Agent Tasks can replace coding-agent terminology/startup UI. */
  executionKind?: "agent" | "docx"
}

type StepKind =
  | "tool"
  | "code"
  | "output"
  | "status"
  | "thinking"
  | "iteration"
  | "user"

const STEP_STYLES: Record<
  StepKind,
  { color: string; bg: string; border: string; label: string }
> = {
  tool: {
    color: "text-[var(--v2-warning,var(--status-warning))]",
    bg: "bg-[var(--v2-warning,var(--status-warning))]/10",
    border: "border-[var(--v2-warning,var(--status-warning))]/20",
    label: msg("Tool"),
  },
  code: {
    color: "text-foreground",
    bg: "bg-muted",
    border: "border-border",
    label: msg("Code"),
  },
  output: {
    color: "text-[var(--v2-positive,var(--status-positive))]",
    bg: "bg-[var(--v2-positive,var(--status-positive))]/10",
    border: "border-[var(--v2-positive,var(--status-positive))]/20",
    label: msg("Output"),
  },
  status: {
    color: "text-[var(--v2-warning,var(--status-warning))]",
    bg: "bg-[var(--v2-warning,var(--status-warning))]/10",
    border: "border-[var(--v2-warning,var(--status-warning))]/20",
    label: msg("Status"),
  },
  thinking: {
    color: "text-foreground",
    bg: "bg-muted",
    border: "border-border",
    label: msg("Thinking"),
  },
  iteration: {
    color: "text-foreground",
    bg: "bg-muted",
    border: "border-border",
    label: msg("Step"),
  },
  user: {
    color: "text-foreground",
    bg: "bg-muted",
    border: "border-border",
    label: msg("You"),
  },
}

const NOISE_PATTERNS = [
  "No observation",
  "IMPORTANT: YOU SHOULD NEVER ASK FOR HUMAN RESPONSE",
  "Please continue on whatever approach you think is suitable",
  "please finish the interaction",
]

// Friendly, human-readable copy for lifecycle/system status changes. The
// `reason` values come from the backend reconciler (pkg/services/agentjobs/
// reconcile.go); keep them in sync. Anything unmapped falls back to a plain
// "from → to" summary so new reasons still render legibly.
const STATUS_CHANGE_REASONS: Record<string, string> = {
  relaunch_no_heartbeat: msg(
    "Runner didn't report progress in time — automatically relaunching the job."
  ),
  reaped_no_heartbeat: msg("Runner stopped responding and was marked failed."),
  reaped_timeout: msg("Reached its time limit and was stopped."),
  reaped_pending: msg("Job was never dispatched to a runner."),
  cloud_run_completed: msg("Confirmed completed via Cloud Run."),
  cloud_run_failed: msg("Cloud Run reported the run failed."),
  cloud_run_cancelled: msg("Cloud Run reported the run was cancelled."),
}

// statusChangeDisplay turns a status_change payload into a label + message.
// Handles both reconciler events ({from,to,reason,source}) and runner lifecycle
// events ({status,message}).
function statusChangeDisplay(
  p: Record<string, unknown>,
  t: ReturnType<typeof useT>
): {
  label: string
  text: string
} {
  const reason = typeof p.reason === "string" ? p.reason : ""
  const from = typeof p.from === "string" ? p.from : ""
  const to = typeof p.to === "string" ? p.to : ""
  const source = typeof p.source === "string" ? p.source : ""
  const message = typeof p.message === "string" ? p.message : ""
  const status = typeof p.status === "string" ? p.status : ""

  const isSystem = source === "reconciler"
  const label = isSystem ? t(msg("System")) : t(msg("Status"))

  if (reason && STATUS_CHANGE_REASONS[reason]) {
    return { label, text: t(STATUS_CHANGE_REASONS[reason]) }
  }
  if (from && to)
    return {
      label,
      text: t(msg("Status changed: {{from}} → {{to}}"), { from, to }),
    }
  if (message) return { label, text: message }
  if (status) return { label, text: t(msg("Status: {{status}}"), { status }) }
  return { label, text: t(msg("Status updated")) }
}

function isStatusChange(event: AgentJobEvent): boolean {
  return event.eventType === "status_change" || event.eventType === "status"
}

function isNoiseEvent(event: AgentJobEvent): boolean {
  if (event.eventType.startsWith("docx_")) return false
  // Status/lifecycle changes (job started, relaunched, reaped, completed) are
  // exactly the signals users need to understand what happened — never noise,
  // even though their payloads carry no `content` field.
  if (isStatusChange(event)) return false
  // The user's own steer/ask messages are never noise — they carry their text
  // in `message`, not `content`, so the empty-content check below would drop them.
  if (event.eventType === "user_message") return false
  // agent_answer is surfaced in the dedicated Q&A panel, not the raw activity log.
  if (event.eventType === "agent_answer") return true
  // startup_phase events drive the boot stepper (StartupProgress), not the log.
  if (event.eventType === "startup_phase") return true
  const p = event.payload as Record<string, unknown>
  const content = ((p?.content as string) ?? "").trim()
  const label = ((p?.label as string) ?? "").trim()
  if (label === "Null" || label === "null") return true
  if (label === "System" || label === "system") return true
  if (label === "Recall") return true
  if (!content || content === "null" || content === "No observation")
    return true
  for (const pattern of NOISE_PATTERNS) {
    if (content.includes(pattern)) return true
  }
  return false
}

/**
 * Collapse replayed tool starts without hiding intentional retries.
 *
 * Pi can persist the same agent_action twice before a single result even when
 * the runner's call-id guard is active (the replay rows have distinct database
 * ids). A real second execution is separated by its agent_observation, so only
 * adjacent, byte-identical action rows are safe to collapse here.
 */
export function collapseAdjacentDuplicateActions(
  events: AgentJobEvent[]
): AgentJobEvent[] {
  const collapsed: AgentJobEvent[] = []
  for (const event of events) {
    const previous = collapsed.at(-1)
    if (
      previous?.eventType === "agent_action" &&
      event.eventType === "agent_action" &&
      previous.payload.label === event.payload.label &&
      previous.payload.content === event.payload.content
    ) {
      continue
    }
    collapsed.push(event)
  }
  return collapsed
}

function classifyEvent(event: AgentJobEvent): StepKind {
  const type = event.eventType
  const label =
    ((event.payload as Record<string, unknown>)?.label as string) ?? ""
  const content =
    ((event.payload as Record<string, unknown>)?.content as string) ?? ""

  if (type === "iteration") return "iteration"
  if (type === "docx_completed") return "output"
  if (type === "docx_failed") return "status"
  if (type === "docx_progress") return "iteration"
  if (type === "user_message") return "user"
  if (type === "status_change" || type === "status") return "status"
  if (type === "agent_observation") return "output"
  if (type === "agent_action") {
    const lbl = label.toLowerCase()
    if (
      lbl.includes("terminal") ||
      lbl.includes("python") ||
      lbl.includes("browse")
    )
      return "tool"
    if (
      lbl.includes("edit") ||
      lbl.includes("write") ||
      lbl.includes("file") ||
      lbl.includes("read")
    )
      return "code"
    if (lbl.includes("think")) return "thinking"
    if (lbl.includes("finish")) return "status"
    if (lbl.includes("message")) return "thinking"
    if (content.includes("```")) return "code"
    return "tool"
  }
  if (type === "error") return "status"
  if (content.includes("```")) return "code"
  return "thinking"
}

function getEventContent(
  event: AgentJobEvent,
  t: ReturnType<typeof useT>
): string {
  const p = event.payload as Record<string, unknown>
  if (isStatusChange(event)) return statusChangeDisplay(p, t).text
  if (p.content && typeof p.content === "string") return p.content
  if (p.message && typeof p.message === "string") return p.message
  if (p.action && typeof p.action === "string") return p.action
  if (p.observation && typeof p.observation === "string") return p.observation
  if (p.status && typeof p.status === "string") return p.status
  if (p.error && typeof p.error === "string") return p.error
  const keys = Object.keys(p)
  if (keys.length === 0) return event.eventType
  return JSON.stringify(p)
}

function getEventLabel(
  event: AgentJobEvent,
  t: ReturnType<typeof useT>
): string {
  const p = event.payload as Record<string, unknown>
  if (isStatusChange(event)) return statusChangeDisplay(p, t).label
  if (event.eventType === "docx_completed") return t(msg("Document ready"))
  if (event.eventType === "docx_failed") return t(msg("Document failed"))
  if (event.eventType === "docx_progress") return t(msg("DOCX Studio"))
  if (p.label && typeof p.label === "string" && p.label.length > 0)
    return p.label
  const kind = classifyEvent(event)
  return t(STEP_STYLES[kind].label)
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
  } catch {
    return iso
  }
}

function StepIcon(props: { kind: StepKind }) {
  const cls = "w-3 h-3"
  return (
    <>
      {props.kind === "tool" && (
        <svg
          aria-hidden="true"
          class={cls}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          stroke-width={2}
        >
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.066 2.573c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.573 1.066c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.066-2.573c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
          />
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
          />
        </svg>
      )}
      {props.kind === "code" && (
        <svg
          aria-hidden="true"
          class={cls}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          stroke-width={2}
        >
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            d="M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4"
          />
        </svg>
      )}
      {props.kind === "output" && (
        <svg
          aria-hidden="true"
          class={cls}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          stroke-width={2}
        >
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            d="M8 9l3 3-3 3m5 0h3M5 20h14a2 2 0 002-2V6a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"
          />
        </svg>
      )}
      {props.kind === "status" && (
        <svg
          aria-hidden="true"
          class={cls}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          stroke-width={2}
        >
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
          />
        </svg>
      )}
      {props.kind === "iteration" && (
        <svg
          aria-hidden="true"
          class={cls}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          stroke-width={2}
        >
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
          />
        </svg>
      )}
      {props.kind === "thinking" && (
        <svg
          aria-hidden="true"
          class={cls}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          stroke-width={2}
        >
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            d="M7 8h10M7 12h4m1 8l-4-4H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-3l-4 4z"
          />
        </svg>
      )}
    </>
  )
}

const COLLAPSE_THRESHOLD = 300

function EventCard(props: {
  event: AgentJobEvent
  index: number
  total: number
}) {
  const t = useT()
  const kind = () => classifyEvent(props.event)
  const style = () => STEP_STYLES[kind()]
  const content = () => getEventContent(props.event, t)
  const label = () => getEventLabel(props.event, t)
  const isLast = () => props.index === props.total - 1
  const isLong = () => content().length > COLLAPSE_THRESHOLD
  const [expanded, setExpanded] = createSignal(false)
  const displayText = () =>
    expanded() || !isLong()
      ? content()
      : content().slice(0, COLLAPSE_THRESHOLD) + "..."

  return (
    <div class="flex gap-3">
      <div
        class="flex flex-col items-center shrink-0"
        style={{ width: "24px" }}
      >
        <div
          class={`w-6 h-6 rounded-full ${style().bg} border ${style().border} flex items-center justify-center ${style().color} shrink-0`}
        >
          <StepIcon kind={kind()} />
        </div>
        <Show when={!isLast()}>
          <div class="w-px flex-1 bg-linear-to-b from-border to-transparent mt-1 min-h-2" />
        </Show>
      </div>
      <div class="flex-1 min-w-0 pb-3">
        <div class="flex items-center gap-2 mb-1">
          <span
            class={`text-[10px] font-semibold uppercase tracking-wider ${style().color}`}
          >
            {label()}
          </span>
          <span class="text-[9px] text-muted-foreground tabular-nums">
            {formatTime(props.event.createdAt)}
          </span>
        </div>
        <div
          class={`rounded-lg border ${style().border} bg-card overflow-hidden`}
        >
          <pre class="px-3 py-2 text-[12px] text-foreground leading-relaxed whitespace-pre-wrap break-words font-mono">
            {displayText()}
          </pre>
          <Show when={isLong()}>
            <button
              type="button"
              onClick={() => setExpanded(!expanded())}
              class={`w-full px-3 py-1.5 text-[10px] ${style().color} hover:bg-muted transition-colors border-t ${style().border} flex items-center justify-center gap-1`}
            >
              <svg
                aria-hidden="true"
                class={`w-3 h-3 transition-transform ${expanded() ? "rotate-180" : ""}`}
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                stroke-width={2}
              >
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M19 9l-7 7-7-7"
                />
              </svg>
              {expanded() ? (
                <T>Collapse</T>
              ) : (
                <T>
                  Show all (<Var>{content().length.toLocaleString()}</Var>{" "}
                  chars)
                </T>
              )}
            </button>
          </Show>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Startup progress — shown while the job is booting but no agent work events
// have arrived yet. The 3-5 min wait is mostly Cloud Run cold-start (container
// scheduling + image pull) which happens *before* the runner executes, so the
// only signals across the whole window are: the job's cloudRunStatus
// (PENDING → RUNNING), the runner's `startup_phase` events once the container
// is live, firstEventAt (agent actually working), and elapsed time as a
// conservative fallback. An aurora background drawn from the active theme's
// colors makes the wait feel alive.
// ---------------------------------------------------------------------------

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

// Elapsed-seconds fallback → furthest step claimed from time alone. Capped
// below "ready": readiness is only ever shown from a real signal (firstEventAt
// or a `ready` event), never guessed from the clock.
const TIME_FALLBACK: { after: number; step: StartupStepId }[] = [
  { after: 0, step: "provisioning" },
  { after: 150, step: "container" },
  { after: 170, step: "workspace" },
  { after: 188, step: "runtime" },
]

function stepIndex(id: StartupStepId): number {
  return STARTUP_STEPS.findIndex((s) => s.id === id)
}

interface StartupProgressProps {
  createdAt: string
  cloudRunStatus?: string | null
  firstEventAt?: string | null
  /** Raw events for the job — `startup_phase` events drive the live stepper. */
  events: AgentJobEvent[]
}

function StartupProgress(props: StartupProgressProps) {
  const t = useT()
  const createdTime = new Date(props.createdAt).getTime()
  if (isNaN(createdTime)) {
    console.error("Invalid createdAt date:", props.createdAt)
    return null
  }

  const [elapsed, setElapsed] = createSignal(
    Math.max(0, (Date.now() - createdTime) / 1000)
  )
  const interval = setInterval(() => {
    setElapsed(Math.max(0, (Date.now() - createdTime) / 1000))
  }, 1000)
  onCleanup(() => clearInterval(interval))

  // Furthest step reached, taking the max over every available signal.
  const reached = createMemo(() => {
    let idx = stepIndex("queued") // a pending/running job is at least queued

    // Cloud Run status: RUNNING means the container is live (past provisioning).
    const crs = (props.cloudRunStatus ?? "").toUpperCase()
    idx = Math.max(
      idx,
      stepIndex(crs === "RUNNING" ? "container" : "provisioning")
    )

    // Runner startup_phase events (authoritative once the container is up).
    for (const ev of props.events) {
      if (ev.eventType !== "startup_phase") continue
      const phase = (ev.payload as Record<string, unknown>)?.phase
      const step = typeof phase === "string" ? PHASE_TO_STEP[phase] : undefined
      if (step) idx = Math.max(idx, stepIndex(step))
    }

    // Time-based forward motion so the stepper never looks frozen during the
    // long pre-container window where there are no events at all.
    const s = elapsed()
    for (const t of TIME_FALLBACK) {
      if (s >= t.after) idx = Math.max(idx, stepIndex(t.step))
    }

    // Real readiness signal wins outright.
    if (props.firstEventAt) idx = stepIndex("ready")
    return idx
  })

  const headline = createMemo(
    () => STARTUP_STEPS[reached()]?.label ?? msg("Loading")
  )
  const hint = createMemo(() => STARTUP_STEPS[reached()]?.hint)

  return (
    <div class="relative w-full overflow-hidden rounded-xl border border-border">
      {/* Theme-driven aurora background */}
      <div class="aurora" aria-hidden="true">
        <div class="aurora-blob aurora-blob-1" />
        <div class="aurora-blob aurora-blob-2" />
        <div class="aurora-blob aurora-blob-3" />
      </div>

      <div class="relative z-10 flex flex-col gap-5 px-5 py-7">
        <div class="flex flex-col items-center gap-1.5 text-center">
          <span class="text-[13px] font-medium text-foreground">
            {t(headline())}…
          </span>
          <span class="text-[10px] tabular-nums text-muted-foreground">
            <T>
              <Var>{Math.floor(elapsed())}</Var>s elapsed
            </T>
          </span>
          <Show when={hint()}>
            <span class="mt-0.5 max-w-[18rem] text-[10px] leading-relaxed text-muted-foreground">
              {t(hint() ?? "")}
            </span>
          </Show>
        </div>

        <ol class="mx-auto flex w-full max-w-[16rem] flex-col gap-2.5">
          <For each={STARTUP_STEPS}>
            {(step, i) => {
              const state = () =>
                i() < reached() ? "done" : i() === reached() ? "active" : "todo"
              return (
                <li class="flex items-center gap-2.5">
                  <span class="flex h-4 w-4 shrink-0 items-center justify-center">
                    <Show
                      when={state() === "done"}
                      fallback={
                        <Show
                          when={state() === "active"}
                          fallback={
                            <span class="h-1.5 w-1.5 rounded-full bg-muted-foreground/30" />
                          }
                        >
                          <span class="h-3.5 w-3.5 animate-spin rounded-full border-[1.5px] border-primary/30 border-t-primary" />
                        </Show>
                      }
                    >
                      <span class="flex h-4 w-4 items-center justify-center rounded-full bg-primary/20 text-primary">
                        <svg
                          aria-hidden="true"
                          class="h-2.5 w-2.5"
                          fill="none"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                          stroke-width={3}
                        >
                          <path
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            d="M5 13l4 4L19 7"
                          />
                        </svg>
                      </span>
                    </Show>
                  </span>
                  <span
                    class={`text-[12px] ${
                      state() === "active"
                        ? "font-medium text-foreground"
                        : "text-muted-foreground"
                    }`}
                  >
                    {t(step.label)}
                  </span>
                </li>
              )
            }}
          </For>
        </ol>
      </div>
    </div>
  )
}

export function AgentEventLog(props: AgentEventLogProps) {
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let containerRef: HTMLDivElement | undefined
  const [showScrollBtn, setShowScrollBtn] = createSignal(false)
  const [expanded, setExpanded] = createSignal(true)

  // Sticky, monotonic event accumulator. StartupProgress ("agent is loading") is
  // rendered as the *fallback* of `<Show when={filteredEvents().length > 0}>`, so
  // any moment the upstream feed reads empty — a blank poll, a refetch, a cursor
  // reset — the whole activity panel is swapped out for it. Merging incoming
  // events by id and never shrinking within a job keeps the rendered list growing
  // only, so the startup panel can show ONLY before the first event and can never
  // reappear over live activity.
  const [seenEvents, setSeenEvents] = createSignal<AgentJobEvent[]>([])

  // Reset only on a real job switch. props.jobId is read off props.job — a
  // fresh object on every poll — so memoize it; createMemo notifies only on a real
  // value change, avoiding a per-poll reset (the bug that defeated the earlier
  // attempt at this). Keyed on the job id, not createdAt: two jobs created in the
  // same instant share a createdAt and would otherwise bleed events into each other.
  const jobKey = createMemo(() => props.jobId)
  createEffect(on(jobKey, () => setSeenEvents([]), { defer: true }))

  // Merge each incoming batch by id, preserving id order. Empty batches are
  // ignored so the list never regresses to empty mid-run.
  createEffect(() => {
    const incoming = props.events
    if (incoming.length === 0) return
    setSeenEvents((prev) => {
      if (prev.length === 0) return [...incoming].sort((a, b) => a.id - b.id)
      const byId = new Map(prev.map((e) => [e.id, e]))
      let added = false
      for (const e of incoming) {
        if (!byId.has(e.id)) {
          byId.set(e.id, e)
          added = true
        }
      }
      if (!added) return prev
      return Array.from(byId.values()).sort((a, b) => a.id - b.id)
    })
  })

  const filteredEvents = createMemo(() =>
    collapseAdjacentDuplicateActions(
      seenEvents().filter((e) => !isNoiseEvent(e))
    )
  )

  // Snapped-to-bottom tracking: starts true, becomes false when user scrolls up,
  // re-engages when user scrolls back to bottom or clicks the snap button.
  const [snappedToBottom, setSnappedToBottom] = createSignal(true)

  const checkIsNearBottom = () => {
    if (!containerRef) return true
    return (
      containerRef.scrollHeight -
        containerRef.scrollTop -
        containerRef.clientHeight <
      80
    )
  }

  // Scroll to bottom on initial load
  let hasScrolledInitially = false
  createEffect(() => {
    if (
      !hasScrolledInitially &&
      expanded() &&
      filteredEvents().length > 0 &&
      containerRef
    ) {
      hasScrolledInitially = true
      requestAnimationFrame(() => {
        containerRef?.scrollTo({ top: containerRef.scrollHeight })
      })
    }
  })

  // Auto-scroll when new events arrive if snapped to bottom
  createEffect(
    on(
      () => filteredEvents().length,
      () => {
        if (containerRef && expanded() && snappedToBottom()) {
          requestAnimationFrame(() => {
            containerRef?.scrollTo({ top: containerRef.scrollHeight })
          })
        }
        if (containerRef && expanded() && !snappedToBottom()) {
          setShowScrollBtn(true)
        }
      }
    )
  )

  const handleScroll = () => {
    if (!containerRef) return
    const nearBottom = checkIsNearBottom()
    if (nearBottom) {
      setSnappedToBottom(true)
      setShowScrollBtn(false)
    } else {
      setSnappedToBottom(false)
      setShowScrollBtn(true)
    }
  }

  const scrollToBottom = () => {
    setSnappedToBottom(true)
    setShowScrollBtn(false)
    if (containerRef) {
      containerRef.scrollTo({
        top: containerRef.scrollHeight,
        behavior: "smooth",
      })
    }
  }

  return (
    <div class="relative rounded-xl border border-border bg-card">
      <button
        type="button"
        onClick={() => setExpanded(!expanded())}
        aria-expanded={expanded()}
        class="flex min-h-11 w-full items-center gap-2 border-b border-border px-4 py-2.5 text-left transition-colors hover:bg-muted"
      >
        <div
          class={`h-2 w-2 rounded-full ${props.isRunning ? "bg-[var(--v2-positive,var(--status-positive))] animate-pulse" : "bg-muted-foreground/40"}`}
        />
        <span class="text-[12px] font-medium text-muted-foreground">
          {props.executionKind === "docx" ? (
            <T>Document Activity</T>
          ) : (
            <T>Agent Activity</T>
          )}
        </span>
        <Show when={props.isRunning}>
          <span class="ml-auto text-[10px] text-[var(--v2-positive,var(--status-positive))] font-medium">
            <T>LIVE</T>
          </span>
        </Show>
        <Show when={!props.isRunning && filteredEvents().length > 0}>
          <span class="ml-auto text-[10px] text-muted-foreground">
            <T>
              <Var>{filteredEvents().length}</Var> events
            </T>
          </span>
        </Show>
        <svg
          aria-hidden="true"
          class={`h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 ${expanded() ? "rotate-180" : ""}`}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          stroke-width={2}
        >
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            d="M19 9l-7 7-7-7"
          />
        </svg>
      </button>
      <Show when={expanded()}>
        <div
          ref={containerRef}
          onScroll={handleScroll}
          class="max-h-[60vh] overflow-y-auto p-4"
        >
          <Show
            when={filteredEvents().length > 0}
            fallback={
              <div class="flex flex-col items-center justify-center py-8 text-muted-foreground gap-2">
                <Show
                  when={props.isRunning}
                  fallback={
                    <span class="text-sm">
                      <T>No events yet</T>
                    </span>
                  }
                >
                  <Show
                    when={props.jobCreatedAt}
                    fallback={
                      <div class="flex items-center gap-2">
                        <div class="h-1.5 w-1.5 rounded-full bg-[var(--v2-positive,var(--status-positive))] animate-pulse" />
                        <span class="text-sm">
                          <T>Waiting for agent output...</T>
                        </span>
                      </div>
                    }
                  >
                    {(createdAt) => (
                      <Show
                        when={props.executionKind === "docx"}
                        fallback={
                          <StartupProgress
                            createdAt={createdAt()}
                            cloudRunStatus={props.cloudRunStatus}
                            firstEventAt={props.firstEventAt}
                            events={seenEvents()}
                          />
                        }
                      >
                        <div class="flex items-center gap-2">
                          <div class="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--v2-positive,var(--status-positive))]" />
                          <span class="text-sm">
                            <T>Preparing the document pipeline…</T>
                          </span>
                        </div>
                      </Show>
                    )}
                  </Show>
                </Show>
              </div>
            }
          >
            <For each={filteredEvents()}>
              {(event, i) => (
                <EventCard
                  event={event}
                  index={i()}
                  total={filteredEvents().length}
                />
              )}
            </For>
          </Show>
        </div>
      </Show>

      {/* Scroll to bottom button */}
      <Show when={showScrollBtn()}>
        <button
          type="button"
          onClick={scrollToBottom}
          class="absolute bottom-4 right-4 flex h-8 w-8 items-center justify-center rounded-full border border-border bg-card text-muted-foreground shadow-lg transition-all hover:bg-muted hover:text-foreground"
        >
          <svg
            aria-hidden="true"
            class="h-4 w-4"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            stroke-width={2}
          >
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              d="M19 14l-7 7m0 0l-7-7m7 7V3"
            />
          </svg>
        </button>
      </Show>
    </div>
  )
}
