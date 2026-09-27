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
      payload: { status: "running", message: "Sandbox ready — cloning repo." },
      createdAt: T0,
    },
    {
      id: 2,
      jobId: "sim-job-001",
      eventType: "agent_action",
      payload: {
        label: "Read",
        content:
          "AgentJobsList.tsx — traced how the list falls back when the jobs query errors.",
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
          "CombinedListView — ordered <Switch>: error → loading → empty → content, with a retry action on the error branch.",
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
          "bunx vitest run src/components/agent-tasks — 14 tests, 14 passed.",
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
          "src/api/billingWebhook.ts — mapped the verify, decode, and apply paths and where they interleave.",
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
          "billingWebhook.test.ts — table-driven tests covering all three stages plus the replayed-event case.",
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
          "bunx vitest run src/api/billingWebhook.test.ts — 11 tests, 11 passed.",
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
        content: "bunx knip — 23 unused exports across 11 files.",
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
        content: "bunx knip && bun run typecheck — both clean.",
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
          "reports/release-notes-draft.md — grouped into Features / Fixes / Performance with user-facing notes.",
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

function codeFixturesEnabled(): boolean {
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
    harness: "claude-code",
    firstEventAt: ago(8),
    completedAt: null,
  }),
  codeTask("sim-code-app-2", 95, {
    title: "Fix the flaky sidebar drag test",
    prompt: "The mobile sidebar drag test fails one run in five. Find out why.",
    repoUrl: "https://github.com/omniaura/ditto-app.git",
    output:
      "The drag settled on a stale animation frame. Awaited the transition end in the helper; 50 consecutive runs pass.",
  }),
  codeTask("sim-code-app-3", 60 * 26, {
    status: "cancelled",
    title: "Try Tailwind v4 container queries",
    prompt: "Prototype container queries for the files grid.",
    repoUrl: "https://github.com/omniaura/ditto-app",
  }),
  codeTask("sim-code-backend-1", 12, {
    status: "awaiting_approval",
    title: "Record the Ditto Code installation",
    prompt:
      "Add GET /github/installation that resolves the Ditto Code app installation and stores it.",
    repoUrl: "https://github.com/omniaura/backend",
    harness: "codex",
    startedAt: null,
    completedAt: null,
  }),
  codeTask("sim-code-backend-2", 60 * 5, {
    title: "Paginate agent jobs past 50",
    prompt: "The jobs list stops at 50 rows. Add cursor pagination.",
    repoUrl: "https://github.com/omniaura/backend",
    output:
      "Added a created_at/id cursor and a next token; tests cover the boundary rows.",
  }),
  codeTask("sim-code-infra-1", 40, {
    status: "failed",
    title: "Rotate Caddy certificates on prod-2",
    prompt: "Rotate the Caddy certificates on prod-2 and validate the config.",
    repoUrl: "https://github.com/omniaura/infra",
    errorMessage: "caddy validate failed: unknown directive 'tls_internal'",
  }),
  codeTask("sim-code-scratch-1", 60 * 30, {
    title: "Prototype a terminal spinner",
    prompt: "Write a tiny dependency-free terminal spinner in TypeScript.",
    repoUrl: null,
  }),
]

const SIMULATOR_CODE_TASK_EVENTS: Record<string, AgentJobEvent[]> = {
  "sim-code-app-1": [
    {
      id: 1,
      jobId: "sim-code-app-1",
      eventType: "status_change",
      payload: { status: "running", message: "Sandbox ready, cloning repo." },
      createdAt: ago(8),
    },
    {
      id: 2,
      jobId: "sim-code-app-1",
      eventType: "agent_action",
      payload: {
        label: "Read",
        content: "src/lib/v2Shell.ts: primary destinations and surface map.",
      },
      createdAt: ago(6),
    },
    {
      id: 3,
      jobId: "sim-code-app-1",
      eventType: "agent_action",
      payload: {
        label: "Edit",
        content: "src/components/code/codeTasks.ts: group tasks by repository.",
      },
      createdAt: ago(4),
    },
    {
      id: 4,
      jobId: "sim-code-app-1",
      eventType: "agent_action",
      payload: {
        label: "Run",
        content: "bunx vitest run src/components/code: 29 passed.",
      },
      createdAt: ago(2),
    },
  ],
}

// Tasks started from the simulator's own composer, newest first.
const createdJobs: AgentJob[] = []

function allJobs(): AgentJob[] {
  return [
    ...createdJobs,
    ...(codeFixturesEnabled() ? SIMULATOR_CODE_TASKS : []),
    ...SIMULATOR_AGENT_JOBS,
  ]
}

export const simulatorAgentJobList = (): AgentJobListResponse => {
  const jobs = allJobs()
  return { jobs: jobs.map((j) => ({ ...j })), total: jobs.length }
}

export const simulatorAgentJobById = (id: string): AgentJob | undefined => {
  const job = allJobs().find((j) => j.id === id)
  return job ? { ...job } : undefined
}

export const simulatorAgentJobEvents = (jobId: string): AgentJobEvent[] =>
  (
    SIMULATOR_AGENT_JOB_EVENTS[jobId] ??
    SIMULATOR_CODE_TASK_EVENTS[jobId] ??
    []
  ).map((e) => ({ ...e }))

/** `POST …/agent/jobs`: a direct run starts as a pending job. */
export function createSimulatorAgentJob(body: unknown): AgentJob {
  const input = (body ?? {}) as {
    prompt?: string
    repoUrl?: string
    kgID?: string
    billingMode?: string
  }
  const now = new Date().toISOString()
  const job: AgentJob = {
    ...baseJob,
    id: `sim-created-${createdJobs.length + 1}-${Date.now().toString(36)}`,
    kgId: input.kgID ?? "",
    status: "pending",
    harness: "",
    prompt: input.prompt ?? "",
    repoUrl: input.repoUrl ?? null,
    billingMode: input.billingMode ?? "ditto_tokens",
    modelCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    estimatedCostMillicents: 0,
    runtimeSeconds: 0,
    createdAt: now,
    startedAt: null,
    completedAt: null,
    updatedAt: now,
  }
  createdJobs.unshift(job)
  return { ...job }
}

// Workflows are empty in the baseline scenario — the standalone jobs above are
// enough to exercise the list. Tests that need a populated workflow can inject
// one via a 200 override on the workflows endpoint.
export const simulatorAgentWorkflowList = (): AgentWorkflowListResponse => ({
  workflows: [],
  total: 0,
})

export const simulatorAgentWorkflowById = (
  _id: string
): AgentWorkflow | undefined => undefined
