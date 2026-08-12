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
    prompt: "Add retry + error states to the agent tasks list and write tests.",
    repoUrl: "https://github.com/ditto-assistant/ditto-app",
    output:
      "Implemented an ordered <Switch> (error → loading → empty → content) in CombinedListView and added simulator error-injection coverage.",
    completedAt: T1,
  },
  {
    ...baseJob,
    id: "sim-job-002",
    status: "failed",
    prompt: "Migrate the legacy billing webhook to the v2 encryption flow.",
    errorMessage: "Sandbox exited 1: missing STRIPE_WEBHOOK_SECRET in env.",
    errorCode: "sandbox_error",
    output: null,
    runtimeSeconds: 41,
    completedAt: "2026-06-07T18:01:11.000Z",
  },
  // The job list previously held only terminal states, so the running and
  // approval paths of Agent Tasks — and every card that depends on them —
  // could not be exercised at all.
  {
    ...baseJob,
    id: "sim-job-003",
    status: "running",
    prompt: "Refactor the settings registry and add reversibility tests.",
    output: null,
    completedAt: null,
  },
  {
    ...baseJob,
    id: "sim-job-004",
    status: "awaiting_approval",
    prompt: "Delete the three stale draft documents in reports/.",
    output: null,
    completedAt: null,
  },
]

const SIMULATOR_AGENT_JOB_EVENTS: Record<string, AgentJobEvent[]> = {
  "sim-job-001": [
    {
      id: 1,
      jobId: "sim-job-001",
      eventType: "job_started",
      payload: { model: "gpt-5.4-mini" },
      createdAt: T0,
    },
    {
      id: 2,
      jobId: "sim-job-001",
      eventType: "tool_call",
      payload: {
        tool: "write_file",
        path: "src/components/agent-tasks/AgentJobsList.tsx",
      },
      createdAt: "2026-06-07T18:02:00.000Z",
    },
    {
      id: 3,
      jobId: "sim-job-001",
      eventType: "job_completed",
      payload: { exitCode: 0 },
      createdAt: T1,
    },
  ],
}

/**
 * The job list, honouring the `status` filter the real endpoint supports.
 *
 * Ignoring it made every filtered query return the whole list, so callers that
 * sum two filtered totals — `useRunningJobCount` asks for `running` AND
 * `pending` — double-counted and the UI reported 8 jobs when there were 4.
 */
export const simulatorAgentJobList = (
  status?: string | null
): AgentJobListResponse => {
  const jobs = status
    ? SIMULATOR_AGENT_JOBS.filter((j) => j.status === status)
    : SIMULATOR_AGENT_JOBS
  return { jobs: jobs.map((j) => ({ ...j })), total: jobs.length }
}

export const simulatorAgentJobById = (id: string): AgentJob | undefined => {
  const job = SIMULATOR_AGENT_JOBS.find((j) => j.id === id)
  return job ? { ...job } : undefined
}

export const simulatorAgentJobEvents = (jobId: string): AgentJobEvent[] =>
  (SIMULATOR_AGENT_JOB_EVENTS[jobId] ?? []).map((e) => ({ ...e }))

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
