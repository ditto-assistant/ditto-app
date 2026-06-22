import {
  Bot,
  Check,
  ChevronDown,
  Code2,
  Info,
  MessageSquare,
  Terminal,
  Wrench,
} from "lucide-solid"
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
import { cn } from "@/lib/utils"

interface AgentEventLogProps {
  events: AgentJobEvent[]
  isRunning: boolean
  jobId?: string
  jobCreatedAt?: string
  cloudRunStatus?: string | null
  firstEventAt?: string | null
}

type EventKind =
  | "tool"
  | "code"
  | "output"
  | "status"
  | "thinking"
  | "iteration"
  | "user"

const NOISE_PATTERNS = [
  "No observation",
  "IMPORTANT: YOU SHOULD NEVER ASK FOR HUMAN RESPONSE",
  "Please continue on whatever approach you think is suitable",
  "please finish the interaction",
]

const STATUS_CHANGE_REASONS: Record<string, string> = {
  relaunch_no_heartbeat:
    "Runner did not report progress in time. Ditto relaunched the job.",
  reaped_no_heartbeat: "Runner stopped responding and was marked failed.",
  reaped_timeout: "Reached its time limit and was stopped.",
  reaped_pending: "Job was never dispatched to a runner.",
  cloud_run_completed: "Confirmed completed via Cloud Run.",
  cloud_run_failed: "Cloud Run reported the run failed.",
  cloud_run_cancelled: "Cloud Run reported the run was cancelled.",
}

const STARTUP_STEPS = [
  { id: "queued", label: "Queued" },
  { id: "provisioning", label: "Provisioning compute" },
  { id: "container", label: "Starting container" },
  { id: "workspace", label: "Preparing workspace" },
  { id: "runtime", label: "Initializing runtime" },
  { id: "ready", label: "Agent ready" },
] as const

type StartupStepId = (typeof STARTUP_STEPS)[number]["id"]

const PHASE_TO_STEP: Record<string, StartupStepId> = {
  container_started: "container",
  preparing_workspace: "workspace",
  initializing_runtime: "runtime",
  ready: "ready",
}

const TIME_FALLBACK: { after: number; step: StartupStepId }[] = [
  { after: 0, step: "provisioning" },
  { after: 150, step: "container" },
  { after: 170, step: "workspace" },
  { after: 188, step: "runtime" },
]

function stepIndex(id: StartupStepId): number {
  return STARTUP_STEPS.findIndex((step) => step.id === id)
}

function statusChangeDisplay(payload: Record<string, unknown>): {
  label: string
  text: string
} {
  const reason = typeof payload.reason === "string" ? payload.reason : ""
  const from = typeof payload.from === "string" ? payload.from : ""
  const to = typeof payload.to === "string" ? payload.to : ""
  const source = typeof payload.source === "string" ? payload.source : ""
  const message =
    typeof payload.message === "string" ? payload.message.trim() : ""
  const status = typeof payload.status === "string" ? payload.status : ""

  const label = source === "reconciler" ? "System" : "Status"
  if (reason && STATUS_CHANGE_REASONS[reason]) {
    return { label, text: STATUS_CHANGE_REASONS[reason] }
  }
  if (from && to) return { label, text: `Status changed: ${from} to ${to}` }
  if (message) return { label, text: message }
  if (status) return { label, text: `Status: ${status}` }
  return { label, text: "Status updated" }
}

function isStatusChange(event: AgentJobEvent): boolean {
  return event.eventType === "status_change" || event.eventType === "status"
}

function isNoiseEvent(event: AgentJobEvent): boolean {
  if (isStatusChange(event)) return false
  if (event.eventType === "user_message") return false
  if (event.eventType === "agent_answer") return true
  if (event.eventType === "startup_phase") return true

  const payload = event.payload as Record<string, unknown>
  const content = (
    typeof payload.content === "string" ? payload.content : ""
  ).trim()
  const label = (typeof payload.label === "string" ? payload.label : "").trim()

  if (label === "Null" || label === "null") return true
  if (label === "System" || label === "system") return true
  if (label === "Recall") return true
  if (!content || content === "null" || content === "No observation")
    return true
  return NOISE_PATTERNS.some((pattern) => content.includes(pattern))
}

function classifyEvent(event: AgentJobEvent): EventKind {
  const payload = event.payload as Record<string, unknown>
  const label =
    typeof payload.label === "string" ? payload.label.toLowerCase() : ""
  const content =
    typeof payload.content === "string" ? payload.content.toLowerCase() : ""

  if (event.eventType === "iteration") return "iteration"
  if (event.eventType === "user_message") return "user"
  if (isStatusChange(event) || event.eventType === "error") return "status"
  if (event.eventType === "agent_observation") return "output"
  if (event.eventType === "agent_action") {
    if (
      label.includes("terminal") ||
      label.includes("python") ||
      label.includes("browse")
    ) {
      return "tool"
    }
    if (
      label.includes("edit") ||
      label.includes("write") ||
      label.includes("file") ||
      label.includes("read")
    ) {
      return "code"
    }
    if (label.includes("think") || label.includes("message")) return "thinking"
    if (label.includes("finish")) return "status"
    if (content.includes("```")) return "code"
    return "tool"
  }
  if (content.includes("```")) return "code"
  return "thinking"
}

function eventContent(event: AgentJobEvent): string {
  const payload = event.payload as Record<string, unknown>
  if (isStatusChange(event)) return statusChangeDisplay(payload).text
  if (typeof payload.content === "string" && payload.content.trim())
    return payload.content
  if (typeof payload.message === "string" && payload.message.trim())
    return payload.message
  if (typeof payload.action === "string" && payload.action.trim())
    return payload.action
  if (typeof payload.observation === "string" && payload.observation.trim())
    return payload.observation
  if (typeof payload.status === "string" && payload.status.trim())
    return payload.status
  if (typeof payload.error === "string" && payload.error.trim())
    return payload.error

  const keys = Object.keys(payload)
  return keys.length === 0 ? event.eventType : JSON.stringify(payload)
}

function eventLabel(event: AgentJobEvent): string {
  const payload = event.payload as Record<string, unknown>
  if (isStatusChange(event)) return statusChangeDisplay(payload).label
  if (typeof payload.label === "string" && payload.label.trim())
    return payload.label

  switch (classifyEvent(event)) {
    case "tool":
      return "Tool"
    case "code":
      return "Code"
    case "output":
      return "Output"
    case "status":
      return "Status"
    case "iteration":
      return "Step"
    case "user":
      return "You"
    default:
      return "Thinking"
  }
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

function EventIcon(props: { kind: EventKind }) {
  return <SwitchIcon kind={props.kind} />
}

function SwitchIcon(props: { kind: EventKind }) {
  switch (props.kind) {
    case "tool":
      return <Wrench class="h-3.5 w-3.5" />
    case "code":
      return <Code2 class="h-3.5 w-3.5" />
    case "output":
      return <Terminal class="h-3.5 w-3.5" />
    case "status":
      return <Info class="h-3.5 w-3.5" />
    case "iteration":
      return <Check class="h-3.5 w-3.5" />
    case "user":
      return <MessageSquare class="h-3.5 w-3.5" />
    default:
      return <Bot class="h-3.5 w-3.5" />
  }
}

function StartupProgress(props: {
  createdAt?: string
  cloudRunStatus?: string | null
  firstEventAt?: string | null
  events: AgentJobEvent[]
}) {
  const [elapsed, setElapsed] = createSignal(0)

  const updateElapsed = () => {
    const createdTime = props.createdAt
      ? new Date(props.createdAt).getTime()
      : Number.NaN
    setElapsed(
      Number.isFinite(createdTime)
        ? Math.max(0, (Date.now() - createdTime) / 1000)
        : 0
    )
  }

  updateElapsed()
  const interval = setInterval(updateElapsed, 1000)
  onCleanup(() => clearInterval(interval))

  const reached = createMemo(() => {
    let index = stepIndex("queued")
    const cloudRunStatus = (props.cloudRunStatus ?? "").toUpperCase()
    index = Math.max(
      index,
      stepIndex(cloudRunStatus === "RUNNING" ? "container" : "provisioning")
    )

    for (const event of props.events) {
      if (event.eventType !== "startup_phase") continue
      const phase = (event.payload as Record<string, unknown>).phase
      const step = typeof phase === "string" ? PHASE_TO_STEP[phase] : undefined
      if (step) index = Math.max(index, stepIndex(step))
    }

    for (const fallback of TIME_FALLBACK) {
      if (elapsed() >= fallback.after) {
        index = Math.max(index, stepIndex(fallback.step))
      }
    }

    if (props.firstEventAt) index = stepIndex("ready")
    return index
  })

  return (
    <div class="agent-event-log-startup">
      <div class="aurora agent-event-log-startup-aurora" aria-hidden="true">
        <div class="aurora-blob aurora-blob-1" />
        <div class="aurora-blob aurora-blob-2" />
        <div class="aurora-blob aurora-blob-3" />
      </div>
      <div class="agent-event-log-startup-content">
        <div class="agent-event-log-startup-title">
          <Bot class="h-4 w-4" />
          Agent is starting up
          <span>{Math.floor(elapsed())}s</span>
        </div>
        <ol class="agent-event-log-startup-list">
          <For each={STARTUP_STEPS}>
            {(step, index) => {
              const state = () =>
                index() < reached()
                  ? "done"
                  : index() === reached()
                    ? "active"
                    : "todo"
              return (
                <li class={`agent-event-log-startup-step is-${state()}`}>
                  <span aria-hidden="true" />
                  {step.label}
                </li>
              )
            }}
          </For>
        </ol>
      </div>
    </div>
  )
}

const COLLAPSE_THRESHOLD = 420

function EventRow(props: {
  event: AgentJobEvent
  index: number
  total: number
}) {
  const kind = () => classifyEvent(props.event)
  const content = () => eventContent(props.event)
  const isLong = () => content().length > COLLAPSE_THRESHOLD
  const isLast = () => props.index === props.total - 1
  const [expanded, setExpanded] = createSignal(false)
  const displayText = () =>
    expanded() || !isLong()
      ? content()
      : `${content().slice(0, COLLAPSE_THRESHOLD)}...`

  return (
    <li class="agent-event-log-row">
      <div class="agent-event-log-row-marker" aria-hidden="true">
        <span class={cn("agent-event-log-row-icon", `is-${kind()}`)}>
          <EventIcon kind={kind()} />
        </span>
        <Show when={!isLast()}>
          <span class="agent-event-log-row-line" />
        </Show>
      </div>
      <div class="agent-event-log-row-main">
        <div class="agent-event-log-row-meta">
          <span class={cn("agent-event-log-row-label", `is-${kind()}`)}>
            {eventLabel(props.event)}
          </span>
          <time>{formatTime(props.event.createdAt)}</time>
        </div>
        <pre class="agent-event-log-row-content">{displayText()}</pre>
        <Show when={isLong()}>
          <button
            type="button"
            class="agent-event-log-row-toggle"
            onClick={() => setExpanded((open) => !open)}
          >
            <ChevronDown
              class={cn("h-3.5 w-3.5", expanded() && "rotate-180")}
            />
            {expanded()
              ? "Collapse"
              : `Show all ${content().length.toLocaleString()} chars`}
          </button>
        </Show>
      </div>
    </li>
  )
}

export function AgentEventLog(props: AgentEventLogProps) {
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX.
  let containerRef: HTMLDivElement | undefined
  const [expanded, setExpanded] = createSignal(true)
  const [seenEvents, setSeenEvents] = createSignal<AgentJobEvent[]>([])
  const [snappedToBottom, setSnappedToBottom] = createSignal(true)
  const [showScrollButton, setShowScrollButton] = createSignal(false)

  const jobKey = createMemo(() => props.jobId)
  createEffect(on(jobKey, () => setSeenEvents([]), { defer: true }))

  createEffect(() => {
    const incoming = props.events
    if (incoming.length === 0) return
    setSeenEvents((previous) => {
      const byId = new Map(previous.map((event) => [event.id, event]))
      let changed = previous.length === 0
      for (const event of incoming) {
        if (!byId.has(event.id)) {
          byId.set(event.id, event)
          changed = true
        }
      }
      if (!changed) return previous
      return Array.from(byId.values()).sort((a, b) => a.id - b.id)
    })
  })

  const filteredEvents = createMemo(() =>
    seenEvents().filter((event) => !isNoiseEvent(event))
  )

  const isNearBottom = () => {
    if (!containerRef) return true
    return (
      containerRef.scrollHeight -
        containerRef.scrollTop -
        containerRef.clientHeight <
      80
    )
  }

  const scrollToBottom = (behavior: ScrollBehavior = "smooth") => {
    setSnappedToBottom(true)
    setShowScrollButton(false)
    requestAnimationFrame(() => {
      containerRef?.scrollTo({
        top: containerRef.scrollHeight,
        behavior,
      })
    })
  }

  createEffect(
    on(
      () => filteredEvents().length,
      () => {
        if (!expanded() || !containerRef) return
        if (snappedToBottom()) scrollToBottom("auto")
        else setShowScrollButton(true)
      }
    )
  )

  const handleScroll = () => {
    const nearBottom = isNearBottom()
    setSnappedToBottom(nearBottom)
    setShowScrollButton(!nearBottom)
  }

  return (
    <section
      class={cn("agent-event-log", !expanded() && "agent-event-log-collapsed")}
    >
      <div class="agent-event-log-ambient" aria-hidden="true">
        <span class="agent-event-log-ambient-field is-primary" />
        <span class="agent-event-log-ambient-field is-accent" />
        <span class="agent-event-log-ambient-field is-positive" />
      </div>
      <button
        type="button"
        class="agent-event-log-header"
        onClick={() => setExpanded((open) => !open)}
      >
        <span
          class={cn(
            "agent-event-log-live-dot",
            props.isRunning && "is-running"
          )}
          aria-hidden="true"
        />
        <span>Agent Activity</span>
        <Show when={props.isRunning}>
          <span class="agent-event-log-live-label">Live</span>
        </Show>
        <Show when={!props.isRunning && filteredEvents().length > 0}>
          <span class="agent-event-log-count">
            {filteredEvents().length} events
          </span>
        </Show>
        <ChevronDown
          class={cn("h-4 w-4", expanded() && "rotate-180")}
          aria-hidden="true"
        />
      </button>
      <Show when={expanded()}>
        <div
          ref={containerRef}
          class="agent-event-log-body"
          onScroll={handleScroll}
        >
          <Show
            when={filteredEvents().length > 0}
            fallback={
              <Show
                when={props.isRunning}
                fallback={
                  <div class="agent-event-log-empty">No events yet.</div>
                }
              >
                <StartupProgress
                  createdAt={props.jobCreatedAt}
                  cloudRunStatus={props.cloudRunStatus}
                  firstEventAt={props.firstEventAt}
                  events={seenEvents()}
                />
              </Show>
            }
          >
            <ol class="agent-event-log-list">
              <For each={filteredEvents()}>
                {(event, index) => (
                  <EventRow
                    event={event}
                    index={index()}
                    total={filteredEvents().length}
                  />
                )}
              </For>
            </ol>
          </Show>
        </div>
      </Show>
      <Show when={expanded() && showScrollButton()}>
        <button
          type="button"
          class="agent-event-log-scroll-button"
          onClick={() => scrollToBottom()}
          aria-label="Scroll to latest agent event"
        >
          <ChevronDown class="h-4 w-4" aria-hidden="true" />
        </button>
      </Show>
    </section>
  )
}
