/**
 * Success-scenario data for the agent-tasks surface (jobs + workflows).
 *
 * Kept deliberately small and terminal-state: the two standalone jobs are
 * `completed`/`failed` (not `running`/`pending`) so `AgentJobsList`'s
 * auto-select-running-job effect doesn't pull the UI into the detail view —
 * the list stays rendered, which is what most simulator tests exercise.
 */

import type {
  AgentJob,
  AgentJobEvent,
  AgentJobListResponse,
} from "@/api/agentJobs"
import type {
  AgentWorkflow,
  AgentWorkflowListResponse,
} from "@/api/agentWorkflows"
import { SIMULATOR_USER_ID } from "./simulatorConfig"

const T0 = "2026-06-07T18:00:00.000Z"
const T1 = "2026-06-07T18:04:30.000Z"

const baseJob = {
  userId: SIMULATOR_USER_ID,
  kgId: "",
  workspaceId: "sim-workspace-001",
  model: "gpt-5.4-mini",
  billingMode: "subscription",
  timeoutSeconds: 900,
  tools: ["read_file", "write_file", "run_command"],
  modelCalls: 12,
  inputTokens: 18_400,
  outputTokens: 5_200,
  totalTokens: 23_600,
  estimatedCostMillicents: 420,
  runtimeSeconds: 268,
  attempt: 1,
  maxAttempts: 3,
  createdAt: T0,
  startedAt: T0,
  updatedAt: T1,
} satisfies Partial<AgentJob>

const SIMULATOR_AGENT_JOBS: AgentJob[] = [
  {
    ...baseJob,
    id: "sim-job-001",
    status: "completed",
    harness: "",
    prompt: "Add retry + error states to the agent tasks list and write tests.",
    repoUrl: "https://github.com/ditto-assistant/ditto-app",
    output:
      "Implemented an ordered <Switch> (error → loading → empty → content) in CombinedListView and added simulator error-injection coverage. 14 new tests, all passing.",
    completedAt: T1,
  },
  {
    ...baseJob,
    id: "sim-job-002",
    status: "completed",
    harness: "claude-code",
    model: "claude-sonnet-5",
    prompt: "Refactor the billing webhook handler and bring it under test.",
    repoUrl: "https://github.com/ditto-assistant/ditto-app",
    output:
      "Split the webhook handler into verify → decode → apply stages, added idempotency on the event id, and covered all three stages with table-driven tests.",
    modelCalls: 21,
    inputTokens: 44_800,
    outputTokens: 9_100,
    totalTokens: 53_900,
    runtimeSeconds: 412,
    createdAt: "2026-06-07T17:20:00.000Z",
    startedAt: "2026-06-07T17:20:00.000Z",
    updatedAt: "2026-06-07T17:26:52.000Z",
    completedAt: "2026-06-07T17:26:52.000Z",
  },
  {
    ...baseJob,
    id: "sim-job-003",
    status: "completed",
    harness: "codex",
    model: "gpt-5.5-codex",
    prompt: "Sweep the API client for unused exports and dead fetch paths.",
    repoUrl: "https://github.com/ditto-assistant/ditto-app",
    output:
      "Removed 23 unused exports across 11 files and deleted two dead fetch wrappers; knip and typecheck both come back clean.",
    modelCalls: 9,
    inputTokens: 31_500,
    outputTokens: 3_800,
    totalTokens: 35_300,
    runtimeSeconds: 197,
    createdAt: "2026-06-07T16:40:00.000Z",
    startedAt: "2026-06-07T16:40:00.000Z",
    updatedAt: "2026-06-07T16:43:17.000Z",
    completedAt: "2026-06-07T16:43:17.000Z",
  },
  {
    ...baseJob,
    id: "sim-job-004",
    status: "completed",
    harness: "antigravity",
    model: "gemini-3-pro",
    prompt: "Draft release notes from the last twelve merged PRs.",
    repoUrl: "https://github.com/ditto-assistant/ditto-app",
    output:
      "Grouped the twelve PRs into Features / Fixes / Performance, wrote user-facing notes for each, and saved the draft to reports/release-notes-draft.md.",
    modelCalls: 6,
    inputTokens: 22_100,
    outputTokens: 4_400,
    totalTokens: 26_500,
    runtimeSeconds: 121,
    createdAt: "2026-06-07T15:55:00.000Z",
    startedAt: "2026-06-07T15:55:00.000Z",
    updatedAt: "2026-06-07T15:57:01.000Z",
    completedAt: "2026-06-07T15:57:01.000Z",
  },
]

const SIMULATOR_AGENT_JOB_EVENTS: Record<string, AgentJobEvent[]> = {
  "sim-job-001": [
    {
      id: 1,
      jobId: "sim-job-001",
      eventType: "status_change",
      payload: { status: "running", message: "Sandbox ready. Cloning repo." },
      createdAt: T0,
    },
    {
      id: 2,
      jobId: "sim-job-001",
      eventType: "agent_action",
      payload: {
        label: "Read",
        content:
          "AgentJobsList.tsx: traced how the list falls back when the jobs query errors.",
      },
      createdAt: "2026-06-07T18:00:40.000Z",
    },
    {
      id: 3,
      jobId: "sim-job-001",
      eventType: "agent_action",
      payload: {
        label: "Edit",
        content:
          "CombinedListView: ordered <Switch>: error → loading → empty → content, with a retry action on the error branch.",
      },
      createdAt: "2026-06-07T18:02:00.000Z",
    },
    {
      id: 4,
      jobId: "sim-job-001",
      eventType: "agent_action",
      payload: {
        label: "Run",
        content:
          "bunx vitest run src/components/agent-tasks: 14 tests, 14 passed.",
      },
      createdAt: "2026-06-07T18:03:30.000Z",
    },
    {
      id: 5,
      jobId: "sim-job-001",
      eventType: "status_change",
      payload: { from: "running", to: "completed" },
      createdAt: T1,
    },
  ],
  "sim-job-002": [
    {
      id: 1,
      jobId: "sim-job-002",
      eventType: "status_change",
      payload: {
        status: "running",
        message: "Claude Code session started on your Anthropic key.",
      },
      createdAt: "2026-06-07T17:20:00.000Z",
    },
    {
      id: 2,
      jobId: "sim-job-002",
      eventType: "agent_action",
      payload: {
        label: "Read",
        content:
          "src/api/billingWebhook.ts: mapped the verify, decode, and apply paths and where they interleave.",
      },
      createdAt: "2026-06-07T17:20:35.000Z",
    },
    {
      id: 3,
      jobId: "sim-job-002",
      eventType: "agent_action",
      payload: {
        label: "Edit",
        content:
          "Split the handler into verify → decode → apply stages and added idempotency keyed on the event id.",
      },
      createdAt: "2026-06-07T17:23:10.000Z",
    },
    {
      id: 4,
      jobId: "sim-job-002",
      eventType: "agent_action",
      payload: {
        label: "Edit",
        content:
          "billingWebhook.test.ts: table-driven tests covering all three stages plus the replayed-event case.",
      },
      createdAt: "2026-06-07T17:25:05.000Z",
    },
    {
      id: 5,
      jobId: "sim-job-002",
      eventType: "agent_action",
      payload: {
        label: "Run",
        content:
          "bunx vitest run src/api/billingWebhook.test.ts: 11 tests, 11 passed.",
      },
      createdAt: "2026-06-07T17:26:20.000Z",
    },
    {
      id: 6,
      jobId: "sim-job-002",
      eventType: "status_change",
      payload: { from: "running", to: "completed" },
      createdAt: "2026-06-07T17:26:52.000Z",
    },
  ],
  "sim-job-003": [
    {
      id: 1,
      jobId: "sim-job-003",
      eventType: "status_change",
      payload: {
        status: "running",
        message: "Codex session started on your OpenAI key.",
      },
      createdAt: "2026-06-07T16:40:00.000Z",
    },
    {
      id: 2,
      jobId: "sim-job-003",
      eventType: "agent_action",
      payload: {
        label: "Run",
        content: "bunx knip: 23 unused exports across 11 files.",
      },
      createdAt: "2026-06-07T16:40:45.000Z",
    },
    {
      id: 3,
      jobId: "sim-job-003",
      eventType: "agent_action",
      payload: {
        label: "Edit",
        content:
          "Removed the unused exports and deleted two dead fetch wrappers in src/api.",
      },
      createdAt: "2026-06-07T16:42:10.000Z",
    },
    {
      id: 4,
      jobId: "sim-job-003",
      eventType: "agent_action",
      payload: {
        label: "Run",
        content: "bunx knip && bun run typecheck: both clean.",
      },
      createdAt: "2026-06-07T16:43:05.000Z",
    },
    {
      id: 5,
      jobId: "sim-job-003",
      eventType: "status_change",
      payload: { from: "running", to: "completed" },
      createdAt: "2026-06-07T16:43:17.000Z",
    },
  ],
  "sim-job-004": [
    {
      id: 1,
      jobId: "sim-job-004",
      eventType: "status_change",
      payload: {
        status: "running",
        message: "Antigravity session started on your Google AI Studio key.",
      },
      createdAt: "2026-06-07T15:55:00.000Z",
    },
    {
      id: 2,
      jobId: "sim-job-004",
      eventType: "agent_action",
      payload: {
        label: "Read",
        content: "Collected the last twelve merged PRs and their descriptions.",
      },
      createdAt: "2026-06-07T15:55:30.000Z",
    },
    {
      id: 3,
      jobId: "sim-job-004",
      eventType: "agent_action",
      payload: {
        label: "Edit",
        content:
          "reports/release-notes-draft.md: grouped into Features / Fixes / Performance with user-facing notes.",
      },
      createdAt: "2026-06-07T15:56:40.000Z",
    },
    {
      id: 4,
      jobId: "sim-job-004",
      eventType: "status_change",
      payload: { from: "running", to: "completed" },
      createdAt: "2026-06-07T15:57:01.000Z",
    },
  ],
}

// --- Code mode fixtures (opt-in) ---------------------------------------
//
// `?simCodeTasks=1` adds code tasks across three repositories plus one with no
// repository, in every state Code mode renders (running, starting, awaiting
// approval, failed, completed). They are opt-in because a running job pulls the
// older Tasks folder into its detail view, which the existing harness
// scenarios do not expect. Times are relative to boot so ages read naturally.

export function codeFixturesEnabled(): boolean {
  if (typeof window === "undefined") return false
  try {
    const flag = new URLSearchParams(window.location.search).get("simCodeTasks")
    if (flag === "1") sessionStorage.setItem("ditto-sim-code-tasks", "1")
    if (flag === "0") sessionStorage.removeItem("ditto-sim-code-tasks")
    return sessionStorage.getItem("ditto-sim-code-tasks") === "1"
  } catch {
    return false
  }
}

const BOOT = Date.now()
const ago = (minutes: number) => new Date(BOOT - minutes * 60_000).toISOString()

function codeTask(
  id: string,
  minutesAgo: number,
  partial: Partial<AgentJob>
): AgentJob {
  return {
    ...baseJob,
    id,
    status: "completed",
    harness: "",
    prompt: "",
    createdAt: ago(minutesAgo + 6),
    startedAt: ago(minutesAgo + 6),
    updatedAt: ago(minutesAgo),
    completedAt: ago(minutesAgo),
    ...partial,
  }
}

const SIMULATOR_CODE_TASKS: AgentJob[] = [
  codeTask("sim-code-app-1", 2, {
    status: "running",
    title: "Add Code mode to the V2 shell",
    prompt:
      "Add a Code page to the V2 shell: tasks grouped by repository, a repo picker and a start-a-task composer.",
    repoUrl: "https://github.com/omniaura/ditto-app",
    projectId: "sim-project-app",
    // Its events below are a pi run, which is what Ditto Code runs.
    harness: "ditto-code",
    firstEventAt: ago(8),
    updatedAt: ago(1),
    completedAt: null,
  }),
  codeTask("sim-code-app-2", 95, {
    title: "Fix the flaky sidebar drag test",
    prompt: "The mobile sidebar drag test fails one run in five. Find out why.",
    repoUrl: "https://github.com/omniaura/ditto-app.git",
    projectId: "sim-project-app",
    output:
      "The drag settled on a stale animation frame. Awaited the transition end in the helper; 50 consecutive runs pass.",
  }),
  codeTask("sim-code-app-3", 60 * 26, {
    status: "cancelled",
    title: "Try Tailwind v4 container queries",
    prompt: "Prototype container queries for the files grid.",
    repoUrl: "https://github.com/omniaura/ditto-app",
    projectId: "sim-project-app",
  }),
  codeTask("sim-code-backend-1", 12, {
    status: "awaiting_approval",
    title: "Record the Ditto Code installation",
    prompt:
      "Add GET /github/installation that resolves the Ditto Code app installation and stores it.",
    repoUrl: "https://github.com/omniaura/backend",
    projectId: "sim-project-backend",
    harness: "codex",
    startedAt: null,
    completedAt: null,
  }),
  codeTask("sim-code-backend-2", 60 * 5, {
    title: "Paginate agent jobs past 50",
    prompt: "The jobs list stops at 50 rows. Add cursor pagination.",
    repoUrl: "https://github.com/omniaura/backend",
    projectId: "sim-project-backend",
    output:
      "Added a created_at/id cursor and a next token; tests cover the boundary rows.",
  }),
  codeTask("sim-code-infra-1", 40, {
    status: "failed",
    title: "Rotate Caddy certificates on prod-2",
    prompt: "Rotate the Caddy certificates on prod-2 and validate the config.",
    repoUrl: "https://github.com/omniaura/infra",
    projectId: "sim-project-infra",
    errorMessage: "caddy validate failed: unknown directive 'tls_internal'",
  }),
  codeTask("sim-code-scratch-1", 60 * 30, {
    title: "Prototype a terminal spinner",
    prompt: "Write a tiny dependency-free terminal spinner in TypeScript.",
    repoUrl: null,
  }),
]

// A pi run as the backend records it: `Reasoning` and `Assistant` fragments
// as agent_action rows, each tool call an agent_action followed by its
// agent_observation, a steer as user_message, and lifecycle rows the task
// view drops.
let codeEventId = 0
const codeEvent = (
  jobId: string,
  minutesAgo: number,
  eventType: string,
  payload: Record<string, unknown>
): AgentJobEvent => ({
  id: ++codeEventId,
  jobId,
  eventType,
  payload,
  createdAt: ago(minutesAgo),
})
const bash = (command: string) => JSON.stringify({ command }, null, 2)

const SIMULATOR_CODE_TASK_EVENTS: Record<string, AgentJobEvent[]> = {
  "sim-code-app-1": [
    codeEvent("sim-code-app-1", 8, "status_change", {
      status: "running",
      message: "Sandbox ready, cloning repo.",
    }),
    codeEvent("sim-code-app-1", 7.5, "agent_action", {
      label: "Reasoning",
      content:
        "**Finding the shell's destinations**\n\nCode needs a rail entry and a surface. The destinations and the surface map live in src/lib/shell.ts, so I'll read that first.",
    }),
    codeEvent("sim-code-app-1", 7, "agent_action", {
      label: "bash",
      content: bash('rg -n "PrimaryDestination" src/lib/shell.ts | head'),
    }),
    codeEvent("sim-code-app-1", 7, "agent_observation", {
      label: "bash",
      content:
        '12:export type PrimaryDestination =\n13:  | "chat"\n14:  | "files"\n15:  | "agents"\n41:export const PRIMARY_DESTINATIONS: PrimaryDestination[] = [',
    }),
    codeEvent("sim-code-app-1", 6, "agent_action", {
      label: "edit",
      content: JSON.stringify(
        {
          path: "src/components/code/codeTasks.ts",
          oldText: "export function groupTasks(",
          newText: "export function groupTasksByRepository(",
        },
        null,
        2
      ),
    }),
    codeEvent("sim-code-app-1", 6, "agent_observation", {
      label: "edit",
      content: "Edited src/components/code/codeTasks.ts (1 replacement).",
    }),
    codeEvent("sim-code-app-1", 5, "user_message", {
      message: "Keep the no-repository tasks in their own group, last.",
    }),
    codeEvent("sim-code-app-1", 4, "agent_action", {
      label: "Reasoning",
      content:
        "**Ordering the groups**\n\nTasks without a repository go in a final bucket, after every project.",
    }),
    codeEvent("sim-code-app-1", 3, "agent_action", {
      label: "bash",
      content: bash("bunx vitest run src/components/code"),
    }),
    codeEvent("sim-code-app-1", 2, "agent_observation", {
      label: "bash",
      content:
        " ✓ src/components/code/codeTasks.test.ts (14 tests)\n ✓ src/components/code/CodeTaskBar.test.tsx (3 tests)\n\n Test Files  9 passed (9)\n      Tests  29 passed (29)",
    }),
    codeEvent("sim-code-app-1", 1, "agent_action", {
      label: "Assistant",
      content:
        "Tasks are grouped by repository now, with tasks that have no repository in their own group at the end. All 29 Code tests pass; next I'll add the start-a-task composer.",
    }),
  ],
}

/** Demo-started jobs (routes/agentsJobs.ts) carry this id prefix. */
export const SIMULATOR_CREATED_JOB_PREFIX = "sim-created-job-"

/** Created jobs first, then the opt-in code tasks, then the seeded jobs. */
function allJobs(): AgentJob[] {
  const created = SIMULATOR_AGENT_JOBS.filter((j) =>
    j.id.startsWith(SIMULATOR_CREATED_JOB_PREFIX)
  )
  const seeded = SIMULATOR_AGENT_JOBS.filter(
    (j) => !j.id.startsWith(SIMULATOR_CREATED_JOB_PREFIX)
  )
  return [
    ...created,
    ...(codeFixturesEnabled() ? SIMULATOR_CODE_TASKS : []),
    ...seeded,
  ]
}

/** The stored job a write should change, including visible code tasks. */
const storedJob = (id: string): AgentJob | undefined =>
  allJobs().find((j) => j.id === id)

// --- Demo writes -------------------------------------------------------------
// Jobs the demo starts (New Agent, an approval card, a workflow worker) run on
// a short schedule: they read as `running` until their finish time and settle
// on the next read, so the list and detail tick over without a timer. Handlers
// live in src/simulator/routes/agentsJobs.ts.

export interface SimulatorAgentJobStep {
  label: string
  content: string
}

interface SimulatorAgentJobPlan {
  finishAt: number
  /** Set while paused: the time left on the run when it was paused. */
  pausedRemainingMs: number | null
  output: string
  steps: SimulatorAgentJobStep[]
}

const SIMULATOR_AGENT_WORKFLOWS: AgentWorkflow[] = []
const plannedJobs = new Map<string, SimulatorAgentJobPlan>()
const workflowSyntheses = new Map<string, string>()
let nextEventId = 100

const nowISO = () => new Date().toISOString()

export const makeSimulatorAgentJob = (
  fields: Pick<AgentJob, "id" | "prompt"> & Partial<AgentJob>
): AgentJob => {
  const createdAt = fields.createdAt ?? nowISO()
  return {
    ...baseJob,
    status: "pending",
    harness: "",
    modelCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    estimatedCostMillicents: 0,
    runtimeSeconds: 0,
    attempt: 1,
    startedAt: null,
    completedAt: null,
    createdAt,
    updatedAt: createdAt,
    ...fields,
  }
}

export function addSimulatorAgentJob(job: AgentJob): AgentJob {
  SIMULATOR_AGENT_JOBS.unshift(job)
  return { ...job }
}

export function updateSimulatorAgentJob(
  id: string,
  patch: Partial<AgentJob>
): AgentJob | undefined {
  const job = storedJob(id)
  if (!job) return undefined
  Object.assign(job, patch, { updatedAt: nowISO() })
  return { ...job }
}

export function removeSimulatorAgentJob(id: string): boolean {
  const store = SIMULATOR_AGENT_JOBS.some((j) => j.id === id)
    ? SIMULATOR_AGENT_JOBS
    : SIMULATOR_CODE_TASKS
  const index = store.findIndex((j) => j.id === id)
  if (index < 0) return false
  store.splice(index, 1)
  plannedJobs.delete(id)
  delete SIMULATOR_AGENT_JOB_EVENTS[id]
  return true
}

export function appendSimulatorAgentJobEvent(
  jobId: string,
  eventType: string,
  payload: Record<string, unknown>,
  createdAt = nowISO()
): AgentJobEvent {
  const event: AgentJobEvent = {
    id: nextEventId++,
    jobId,
    eventType,
    payload,
    createdAt,
  }
  ;(SIMULATOR_AGENT_JOB_EVENTS[jobId] ??= []).push(event)
  return { ...event }
}

/** Starts a job now and schedules its finish `durationMs` later. */
export function runSimulatorAgentJob(
  id: string,
  plan: {
    durationMs: number
    output: string
    firstStep: SimulatorAgentJobStep
    steps: SimulatorAgentJobStep[]
  }
): AgentJob | undefined {
  const startedAt = nowISO()
  const job = updateSimulatorAgentJob(id, {
    status: "running",
    startedAt,
    firstEventAt: startedAt,
    cloudRunStatus: "RUNNING",
  })
  if (!job) return undefined
  appendSimulatorAgentJobEvent(id, "status_change", {
    status: "running",
    message: "Sandbox ready. Starting the task.",
  })
  appendSimulatorAgentJobEvent(id, "agent_action", { ...plan.firstStep })
  plannedJobs.set(id, {
    finishAt: Date.now() + plan.durationMs,
    pausedRemainingMs: null,
    output: plan.output,
    steps: plan.steps,
  })
  return job
}

export function pauseSimulatorAgentJob(id: string): boolean {
  const plan = plannedJobs.get(id)
  if (!plan || plan.pausedRemainingMs !== null) return false
  plan.pausedRemainingMs = Math.max(0, plan.finishAt - Date.now())
  appendSimulatorAgentJobEvent(id, "status", { label: "Paused" })
  return true
}

export function resumeSimulatorAgentJob(id: string): boolean {
  const plan = plannedJobs.get(id)
  if (!plan || plan.pausedRemainingMs === null) return false
  plan.finishAt = Date.now() + plan.pausedRemainingMs
  plan.pausedRemainingMs = null
  appendSimulatorAgentJobEvent(id, "status", { label: "Resumed" })
  return true
}

export function cancelSimulatorAgentJob(id: string): AgentJob | undefined {
  const job = storedJob(id)
  if (!job) return undefined
  plannedJobs.delete(id)
  if (job.status === "cancelled") return { ...job }
  const at = nowISO()
  appendSimulatorAgentJobEvent(id, "status_change", {
    from: job.status,
    to: "cancelled",
  })
  return updateSimulatorAgentJob(id, {
    status: "cancelled",
    completedAt: at,
    cloudRunStatus: null,
  })
}

/** Finishes every scheduled job whose time has come. Reads call this first. */
export function settleSimulatorAgentJobs(now = Date.now()) {
  for (const [id, plan] of plannedJobs) {
    if (plan.pausedRemainingMs !== null || now < plan.finishAt) continue
    plannedJobs.delete(id)
    const job = storedJob(id)
    if (!job || job.status !== "running") continue
    const finishedAt = new Date(plan.finishAt).toISOString()
    for (const step of plan.steps)
      appendSimulatorAgentJobEvent(id, "agent_action", { ...step }, finishedAt)
    appendSimulatorAgentJobEvent(
      id,
      "status_change",
      { from: "running", to: "completed" },
      finishedAt
    )
    const calls = 4 + plan.steps.length * 2
    Object.assign(job, {
      status: "completed",
      output: plan.output,
      cloudRunStatus: "SUCCEEDED",
      completedAt: finishedAt,
      updatedAt: finishedAt,
      runtimeSeconds: Math.max(
        1,
        Math.round(
          (plan.finishAt - Date.parse(job.startedAt ?? job.createdAt)) / 1000
        )
      ),
      modelCalls: calls,
      inputTokens: calls * 1_800,
      outputTokens: calls * 420,
      totalTokens: calls * 2_220,
      estimatedCostMillicents: calls * 35,
    } satisfies Partial<AgentJob>)
  }
  for (const workflow of SIMULATOR_AGENT_WORKFLOWS) {
    if (workflow.status !== "running" || workflow.jobIds.length === 0) continue
    const jobs = workflow.jobIds.map((id) => storedJob(id))
    if (!jobs.every((job) => job && job.status === "completed")) continue
    const finishedAt = jobs
      .map((job) => job?.completedAt ?? "")
      .sort()
      .at(-1)
    Object.assign(workflow, {
      status: "completed",
      synthesisOutput: workflowSyntheses.get(workflow.id) ?? "",
      actualMillicents: jobs.reduce(
        (sum, job) => sum + (job?.estimatedCostMillicents ?? 0),
        0
      ),
      actualInputTokens: jobs.reduce(
        (sum, job) => sum + (job?.inputTokens ?? 0),
        0
      ),
      actualOutputTokens: jobs.reduce(
        (sum, job) => sum + (job?.outputTokens ?? 0),
        0
      ),
      completedAt: finishedAt,
      updatedAt: finishedAt ?? workflow.updatedAt,
    } satisfies Partial<AgentWorkflow>)
  }
}

export const simulatorAgentJobList = (): AgentJobListResponse => {
  settleSimulatorAgentJobs()
  const jobs = allJobs()
  return { jobs: jobs.map((j) => ({ ...j })), total: jobs.length }
}

export const simulatorAgentJobById = (id: string): AgentJob | undefined => {
  settleSimulatorAgentJobs()
  const job = storedJob(id)
  return job ? { ...job } : undefined
}

export const simulatorAgentJobEvents = (jobId: string): AgentJobEvent[] => {
  settleSimulatorAgentJobs()
  return (
    SIMULATOR_AGENT_JOB_EVENTS[jobId] ??
    SIMULATOR_CODE_TASK_EVENTS[jobId] ??
    []
  ).map((e) => ({ ...e }))
}

// Workflows are empty in the baseline scenario: the standalone jobs above are
// enough to exercise the list. The New Agent modal's multi-agent plan adds one
// (routes/agentsJobs.ts), and tests that need a populated workflow can still
// inject one via a 200 override on the workflows endpoint.
export const simulatorAgentWorkflowList = (): AgentWorkflowListResponse => {
  settleSimulatorAgentJobs()
  return {
    workflows: SIMULATOR_AGENT_WORKFLOWS.map((w) => ({ ...w })),
    total: SIMULATOR_AGENT_WORKFLOWS.length,
  }
}

export const simulatorAgentWorkflowById = (
  id: string
): AgentWorkflow | undefined => {
  settleSimulatorAgentJobs()
  const workflow = SIMULATOR_AGENT_WORKFLOWS.find((w) => w.id === id)
  if (!workflow) return undefined
  const jobs = workflow.jobIds.flatMap((jobId, i) => {
    const job = storedJob(jobId)
    if (!job) return []
    return {
      id: jobId,
      label: workflow.plan?.subTasks[i]?.label ?? "",
      status: job.status,
      actualMillicents: job.estimatedCostMillicents,
    }
  })
  return { ...workflow, jobs }
}

export function addSimulatorAgentWorkflow(
  workflow: AgentWorkflow,
  synthesisOutput: string
): AgentWorkflow {
  SIMULATOR_AGENT_WORKFLOWS.unshift(workflow)
  workflowSyntheses.set(workflow.id, synthesisOutput)
  return { ...workflow }
}

export function updateSimulatorAgentWorkflow(
  id: string,
  patch: Partial<AgentWorkflow>
): AgentWorkflow | undefined {
  const workflow = SIMULATOR_AGENT_WORKFLOWS.find((w) => w.id === id)
  if (!workflow) return undefined
  Object.assign(workflow, patch, { updatedAt: nowISO() })
  return { ...workflow }
}
