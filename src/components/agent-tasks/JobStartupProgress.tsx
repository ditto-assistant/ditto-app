import { createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import type { AgentJobEvent } from "@/api/agentJobs"
import { msg, T, useT, Var } from "@/i18n"

/**
 * The boot stepper a task shows until its agent emits its first work event:
 * queued → provisioning → container → workspace → runtime → ready, driven by
 * the provider's status and the runner's `startup_phase` events.
 */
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

function stepIndex(id: StartupStepId): number {
  return STARTUP_STEPS.findIndex((s) => s.id === id)
}

export function startupStepIndex(
  cloudRunStatus: string | null | undefined,
  firstEventAt: string | null | undefined,
  events: AgentJobEvent[]
): number {
  let idx = stepIndex("queued")

  // RUNNING is the first authoritative signal that the container is live.
  const crs = (cloudRunStatus ?? "").toUpperCase()
  idx = Math.max(
    idx,
    stepIndex(crs === "RUNNING" ? "container" : "provisioning")
  )

  for (const ev of events) {
    if (ev.eventType !== "startup_phase") continue
    const phase = (ev.payload as Record<string, unknown>)?.phase
    const step = typeof phase === "string" ? PHASE_TO_STEP[phase] : undefined
    if (step) idx = Math.max(idx, stepIndex(step))
  }

  if (firstEventAt) idx = stepIndex("ready")
  return idx
}

interface StartupProgressProps {
  createdAt: string
  cloudRunStatus?: string | null
  firstEventAt?: string | null
  /** Raw events for the job — `startup_phase` events drive the live stepper. */
  events: AgentJobEvent[]
}

export function JobStartupProgress(props: StartupProgressProps) {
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

  const reached = createMemo(() =>
    startupStepIndex(props.cloudRunStatus, props.firstEventAt, props.events)
  )

  const headline = createMemo(
    () => STARTUP_STEPS[reached()]?.label ?? msg("Loading")
  )
  const hint = createMemo(() =>
    reached() === stepIndex("provisioning") && elapsed() >= 90
      ? msg("Agent is still starting up")
      : STARTUP_STEPS[reached()]?.hint
  )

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
