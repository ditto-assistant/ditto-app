/**
 * Agent tasks (Ditto Code jobs), multi-agent workflows, DOCX edit proposals
 * and published project apps. List/detail/events reads stay in the legacy
 * handlers (mockFetchDittoAPI.ts); every write here goes through the shared
 * state in simulatorAgentData.ts so those reads reflect it.
 */
import type { AgentJob, DocxEditProposal } from "@/api/agentJobs"
import type { AgentWorkflow, WorkflowPlan } from "@/api/agentWorkflows"
import {
  simulatorArtifactsSnapshot,
  updateSimulatorArtifacts,
} from "../mockFetchDittoAPI"
import {
  addSimulatorAgentJob,
  addSimulatorAgentWorkflow,
  appendSimulatorAgentJobEvent,
  cancelSimulatorAgentJob,
  makeSimulatorAgentJob,
  pauseSimulatorAgentJob,
  removeSimulatorAgentJob,
  resumeSimulatorAgentJob,
  runSimulatorAgentJob,
  SIMULATOR_CREATED_JOB_PREFIX,
  simulatorAgentJobById,
  type SimulatorAgentJobStep,
  simulatorAgentWorkflowById,
  updateSimulatorAgentJob,
  updateSimulatorAgentWorkflow,
} from "../simulatorAgentData"
import { SIMULATOR_USER_ID } from "../simulatorConfig"
import { getDittoScenarioSim } from "../scenarioSim"
import { cancelSimulatorRouterRun } from "../scenarios/agentChat"
import {
  createSimulatorCodeTaskThread,
  simulatorCodeRouterEnabled,
} from "../simulatorCodeRouter"
import { resolveSimulatorProject } from "./agentsProjects"
import { failure, reply, route, type SimulatorRoute } from "./router"

const USER = "/api/v2/users/:userId"
let jobCounter = 0
let workflowCounter = 0

const text = (value: unknown) => (typeof value === "string" ? value : "")
const nowISO = () => new Date().toISOString()

/** First words of a prompt, the way the task header's generated title reads. */
export function simulatorTaskTitle(prompt: string): string {
  const words = prompt.trim().split(/\s+/).filter(Boolean)
  const title = words
    .slice(0, 7)
    .join(" ")
    .replace(/[.!?:;,]+$/, "")
  if (!title) return "New task"
  return title.charAt(0).toUpperCase() + title.slice(1)
}

const clip = (value: string, max: number) =>
  value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value

function taskPlan(prompt: string, harness = "") {
  const tool =
    harness === "claude-code"
      ? "Claude Code"
      : harness === "codex"
        ? "Codex"
        : "Ditto Code"
  return {
    durationMs: 9_000,
    firstStep: {
      label: "Read",
      content: `${tool} is reading the repository and notes relevant to the task.`,
    },
    steps: [
      {
        label: "Edit",
        content:
          "Made the changes the task asked for and kept the diff focused.",
      },
      {
        label: "Run",
        content: "bun run test: 18 tests, 18 passed. Typecheck is clean.",
      },
    ] satisfies SimulatorAgentJobStep[],
    output: `Done: ${clip(prompt.trim(), 120)}. The changes are saved with this task and the checks pass.`,
  }
}

const docxPlan = (title: string) => ({
  durationMs: 7_000,
  firstStep: {
    label: "Read",
    content: `Opened ${title} and matched the edit to its headings and styles.`,
  },
  steps: [
    {
      label: "Edit",
      content: "Rewrote the requested sections and kept the document styles.",
    },
  ],
  output: `Updated ${title}. Tracked changes are ready to review in the document.`,
})

function createTask(fields: {
  prompt: string
  kgId?: string
  model?: string
  harness?: string
  repoUrl?: string
  repoUrls?: string[]
  projectId?: string
  agentId?: string
  executionKind?: AgentJob["executionKind"]
  title?: string
  status?: AgentJob["status"]
}): AgentJob {
  jobCounter += 1
  return addSimulatorAgentJob(
    makeSimulatorAgentJob({
      id: `${SIMULATOR_CREATED_JOB_PREFIX}${jobCounter}`,
      prompt: fields.prompt,
      title: fields.title ?? simulatorTaskTitle(fields.prompt),
      kgId: fields.kgId ?? "",
      agentId: fields.agentId,
      model: fields.model || "gpt-5.4-mini",
      harness: fields.harness ?? "",
      repoUrl: fields.repoUrl || null,
      repoUrls: fields.repoUrls?.length ? fields.repoUrls : null,
      projectId: fields.projectId || null,
      executionKind: fields.executionKind,
      status: fields.status ?? "pending",
    })
  )
}

function workflowPlan(goal: string): WorkflowPlan {
  const subTask = (label: string, prompt: string) => ({
    label,
    prompt,
    estimate: {
      inputTokens: 16_000,
      outputTokens: 3_600,
      costMillicents: 1_150,
      confidenceLowMillicents: 800,
      confidenceHighMillicents: 1_600,
    },
  })
  return {
    goal,
    rationale:
      "Three independent passes run faster in parallel: gather context, draft, then review against the goal.",
    synthesisPrompt: `Merge the three worker reports into one answer for: ${goal}`,
    synthesizerModel: "gpt-5.4-mini",
    subTasks: [
      subTask(
        "Gather context",
        `Collect the notes, files and past decisions that bear on: ${goal}`
      ),
      subTask("Draft the work", `Produce a first complete version of: ${goal}`),
      subTask(
        "Review and tighten",
        `Check the draft for gaps, risks and unclear wording against: ${goal}`
      ),
    ],
    estimate: {
      inputTokens: 48_000,
      outputTokens: 10_800,
      costMillicents: 3_450,
      confidenceLowMillicents: 2_400,
      confidenceHighMillicents: 4_800,
    },
    plannerCost: { inputTokens: 2_100, outputTokens: 640, costMillicents: 90 },
  }
}

/**
 * Stable twelve-hex service suffix, so the Unpublish path can parse it back.
 * Twelve hex digits is what the backend names its Cloud Run services with, and
 * the Live App view only accepts that shape (deployedAppFrameURL).
 */
function serviceSuffix(projectDir: string): string {
  let hash = 0x811c9dc5
  for (const char of projectDir) {
    hash ^= char.charCodeAt(0)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(12, "0")
}

const projectDirOf = (metadata: Record<string, unknown> | undefined) =>
  typeof metadata?.projectDir === "string" ? metadata.projectDir : ""

export const agentJobRoutes: SimulatorRoute[] = [
  // Direct New Agent launch: explicit intent, so no approval gate.
  route("POST", `${USER}/agent/jobs`, ({ body }) => {
    const prompt = text(body.prompt).trim()
    if (!prompt) return failure(400, "Describe the task first.")
    // Like the backend: a task with repositories joins the project for that
    // exact set (or the one it names).
    const repoUrls = Array.isArray(body.repoUrls)
      ? body.repoUrls.filter(
          (entry): entry is string => typeof entry === "string"
        )
      : text(body.repoUrl)
        ? [text(body.repoUrl)]
        : []
    const projectId =
      text(body.projectId) ||
      (repoUrls.length ? resolveSimulatorProject(repoUrls).id : "")
    const job = createTask({
      prompt,
      kgId: text(body.kgID),
      model: text(body.model),
      harness: text(body.harness),
      repoUrl: text(body.repoUrl),
      repoUrls,
      projectId,
    })
    // ?simCodeRouter=1: the task runs on Ditto Router, so it is a chat thread.
    if (simulatorCodeRouterEnabled()) {
      const thread = createSimulatorCodeTaskThread({
        jobId: job.id,
        prompt,
        repoUrls,
        projectId,
      })
      return (
        updateSimulatorAgentJob(job.id, {
          ...thread,
          harness: "pi",
          status: "running",
          firstEventAt: new Date().toISOString(),
        }) ?? job
      )
    }
    return (
      runSimulatorAgentJob(job.id, taskPlan(prompt, text(body.harness))) ?? job
    )
  }),

  route("DELETE", `${USER}/agent/jobs/:jobId`, ({ params }) =>
    removeSimulatorAgentJob(params.jobId)
      ? { status: "deleted" }
      : failure(404, "This task no longer exists.")
  ),

  route("POST", `${USER}/agent/jobs/:jobId/approve`, ({ params, body }) => {
    const job = simulatorAgentJobById(params.jobId)
    if (!job) return failure(404, "This task no longer exists.")
    if (job.status !== "awaiting_approval")
      return failure(409, "This task was already approved.")
    const harness = text(body.harness) || job.harness || ""
    updateSimulatorAgentJob(job.id, { harness })
    const plan =
      job.executionKind === "docx"
        ? docxPlan(job.title || "the document")
        : taskPlan(job.prompt, harness)
    const started = runSimulatorAgentJob(job.id, plan)
    return {
      jobId: job.id,
      status: started?.status ?? "running",
      projectAction: null,
      projectType: null,
      projectName: null,
      projectFolder: null,
    }
  }),

  route("POST", `${USER}/agent/jobs/:jobId/cancel`, ({ params }) => {
    const before = simulatorAgentJobById(params.jobId)
    const wasActive =
      before?.status === "running" || before?.status === "pending"
    // A run that already ended stays as it ended, as on the backend: the
    // cancel is a successful no-op.
    const ended =
      before?.status === "completed" ||
      before?.status === "failed" ||
      before?.status === "cancelled"
    const job = ended ? before : cancelSimulatorAgentJob(params.jobId)
    // ?simCodeRouter=1: the task's run streams on its thread from Ditto
    // Router; stopping the job ends that run (and its follow-up's queue row).
    if (wasActive && job?.threadId)
      cancelSimulatorRouterRun(job.threadId, job.id)
    return job
      ? { status: job.status }
      : failure(404, "This task no longer exists.")
  }),

  route("POST", `${USER}/agent/jobs/:jobId/message`, ({ params, body }) => {
    const job = simulatorAgentJobById(params.jobId)
    if (!job) return failure(404, "This task no longer exists.")
    if (job.status !== "running")
      return failure(409, "This task has finished. Start a new task instead.")
    const message = text(body.message).trim()
    if (!message) return failure(400, "Write a message first.")
    const kind = body.kind === "ask" ? "ask" : "steer"
    appendSimulatorAgentJobEvent(job.id, "user_message", {
      message,
      kind,
      label: kind === "ask" ? "User Question" : "User Guidance",
    })
    appendSimulatorAgentJobEvent(
      job.id,
      kind === "ask" ? "agent_answer" : "agent_action",
      kind === "ask"
        ? {
            answer:
              "I'm partway through: the context is read and I'm making the edits now. I'll run the checks before finishing.",
          }
        : {
            label: "Plan",
            content: `Adjusted the plan to follow your guidance: ${clip(message, 140)}`,
          }
    )
    return { status: "sent" }
  }),

  route("POST", `${USER}/agent/jobs/:jobId/pause`, ({ params }) =>
    pauseSimulatorAgentJob(params.jobId)
      ? { status: "paused" }
      : failure(409, "Only a running task can be paused.")
  ),

  route("POST", `${USER}/agent/jobs/:jobId/resume`, ({ params }) => {
    const job = simulatorAgentJobById(params.jobId)
    if (job?.threadId) {
      const resumed = simulatorAgentJobById(`${job.id}-resume`)
      if (resumed) return resumed
      if (
        !job.canResume ||
        (job.status !== "failed" && job.status !== "cancelled")
      )
        return failure(409, "No saved session is available.")
      const at = nowISO()
      const next = addSimulatorAgentJob({
        ...job,
        id: `${job.id}-resume`,
        parentJobId: job.id,
        status: "pending",
        canResume: false,
        createdAt: at,
        updatedAt: at,
        startedAt: null,
        firstEventAt: null,
        completedAt: null,
        output: null,
        errorCode: null,
        errorMessage: null,
        recoveryIssue: undefined,
        cloudRunStatus: null,
        modelCalls: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        estimatedCostMillicents: 0,
        runtimeSeconds: 0,
      })
      const installed = getDittoScenarioSim()
      if (!installed) {
        updateSimulatorAgentJob(next.id, {
          status: "failed",
          completedAt: at,
          updatedAt: at,
          canResume: true,
          errorCode: "SCENARIO_UNAVAILABLE",
          errorMessage: "The scenario engine is unavailable.",
        })
        return failure(503, "The scenario engine is unavailable.")
      }
      const run =
        installed.sim.getRun(installed.runId) ??
        installed.sim.createRun(installed.runId, installed.sim.defaultScenario)
      // The new row above claims Resume before scheduling; repeated requests
      // return that row and cannot launch another paid task or Router turn.
      void run
        .action("routerTurn", {
          threadID: job.threadId,
          jobID: next.id,
          prompt: job.prompt,
        })
        .catch(() => {
          updateSimulatorAgentJob(next.id, {
            status: "failed",
            completedAt: nowISO(),
            updatedAt: nowISO(),
            canResume: true,
            errorCode: "ROUTER_TURN_FAILED",
            errorMessage: "The Router turn failed. Resume the task to retry.",
          })
        })
      return next
    }
    return resumeSimulatorAgentJob(params.jobId)
      ? { status: "running" }
      : failure(409, "This task is not paused.")
  }),
  route("GET", `${USER}/agent/jobs/:jobId/workspace/download`, () =>
    failure(404, "Recovery archives are available on hosted previews.")
  ),

  route("GET", `${USER}/agent/jobs/:jobId/scope`, ({ params }) => {
    const job = simulatorAgentJobById(params.jobId)
    return job
      ? { jobId: job.id, kgID: job.kgId }
      : failure(404, "This task no longer exists.")
  }),

  // Word edit proposal: the artifact assistant approves it right after, so a
  // follow-up edit reuses the document's task instead of starting another.
  route("POST", `${USER}/agent/docx/proposals`, ({ body }) => {
    const prompt = text(body.prompt).trim()
    if (!prompt) return failure(400, "Describe the edit first.")
    const title = text(body.title) || "Document"
    const existing = text(body.jobId)
      ? simulatorAgentJobById(text(body.jobId))
      : undefined
    const job =
      existing && existing.status !== "running"
        ? updateSimulatorAgentJob(existing.id, {
            prompt,
            status: "awaiting_approval",
            completedAt: null,
            output: null,
          })!
        : createTask({
            prompt,
            title: `Edit ${title}`,
            kgId: text(body.kgID),
            agentId: text(body.agentId) || "main",
            executionKind: "docx",
            status: "awaiting_approval",
          })
    const proposal: DocxEditProposal = {
      kind: "job_approval_proposal",
      executionKind: "docx",
      status: "awaiting_approval",
      jobId: job.id,
      workspaceId: job.workspaceId,
      prompt,
      model: job.model,
      billingMode: job.billingMode,
      timeoutSeconds: job.timeoutSeconds,
      createdAt: job.createdAt,
      sourceArtifactId: text(body.artifactId),
      sourcePath: text(body.path),
      baseRevision: Math.max(1, Number(body.baseRevision) || 1),
      kgID: text(body.kgID),
    }
    return proposal
  }),

  route("POST", `${USER}/agent/workflows`, ({ body }) => {
    const goal = text(body.goal).trim()
    if (!goal) return failure(400, "Describe the goal first.")
    workflowCounter += 1
    const plan = workflowPlan(goal)
    const createdAt = nowISO()
    const workflow: AgentWorkflow = {
      id: `sim-agent-workflow-${workflowCounter}`,
      userId: SIMULATOR_USER_ID,
      parentChatId: null,
      kgId: text(body.kgID),
      goal,
      status: "awaiting_approval",
      plan,
      jobIds: [],
      estimatedMillicents: plan.estimate?.costMillicents ?? 0,
      actualMillicents: 0,
      actualInputTokens: 0,
      actualOutputTokens: 0,
      synthesisOutput: null,
      errorMessage: null,
      billingMode: text(body.billingMode) || "ditto_tokens",
      createdAt,
      approvedAt: null,
      completedAt: null,
      updatedAt: createdAt,
    }
    return addSimulatorAgentWorkflow(
      workflow,
      `All three workers finished. For "${clip(goal, 90)}": the context is gathered, a first draft is written, and the review pass left two follow-ups for you to confirm.`
    )
  }),

  route("POST", `${USER}/agent/workflows/:workflowId/approve`, ({ params }) => {
    const workflow = simulatorAgentWorkflowById(params.workflowId)
    if (!workflow) return failure(404, "This workflow no longer exists.")
    if (workflow.status !== "awaiting_approval")
      return failure(409, "This workflow was already approved.")
    const jobIds = (workflow.plan?.subTasks ?? []).map((subTask, index) => {
      const job = createTask({
        prompt: subTask.prompt,
        title: subTask.label,
        kgId: workflow.kgId,
      })
      runSimulatorAgentJob(job.id, {
        ...taskPlan(subTask.prompt),
        durationMs: 8_000 + index * 2_000,
        output: `${subTask.label}: finished and reported back to the workflow.`,
      })
      return job.id
    })
    const approvedAt = nowISO()
    updateSimulatorAgentWorkflow(workflow.id, {
      status: "running",
      jobIds,
      approvedAt,
    })
    return {
      workflowId: workflow.id,
      status: "running",
      approvedAt,
      estimatedMillicents: workflow.estimatedMillicents,
    }
  }),

  route("POST", `${USER}/agent/workflows/:workflowId/cancel`, ({ params }) => {
    const workflow = simulatorAgentWorkflowById(params.workflowId)
    if (!workflow) return failure(404, "This workflow no longer exists.")
    if (["completed", "failed", "cancelled"].includes(workflow.status))
      return { workflowId: workflow.id, status: workflow.status }
    for (const jobId of workflow.jobIds) cancelSimulatorAgentJob(jobId)
    updateSimulatorAgentWorkflow(workflow.id, {
      status: "cancelled",
      completedAt: nowISO(),
    })
    return { workflowId: workflow.id, status: "cancelled" }
  }),

  // Publish a project: the "deployed" URL is written onto the project's files,
  // so the Live badge and Unpublish both read it back from the Files feed.
  route("POST", `${USER}/agent/apps/:projectDir/redeploy`, ({ params }) => {
    const projectDir = params.projectDir
    const inProject = simulatorArtifactsSnapshot().filter(
      (artifact) => projectDirOf(artifact.metadata) === projectDir
    )
    if (inProject.length === 0)
      return failure(404, "This project has no files to publish.")
    const serviceName = `ditto-app-${serviceSuffix(projectDir)}`
    // A Cloud Run-shaped URL, or the Live App view treats it as forged
    // metadata and falls back to the inline preview (DITTO-400).
    const serviceUrl = `https://${serviceName}-uc.a.run.app`
    const updatedAt = nowISO()
    updateSimulatorArtifacts((artifacts) =>
      artifacts.map((artifact) =>
        projectDirOf(artifact.metadata) === projectDir
          ? {
              ...artifact,
              metadata: { ...artifact.metadata, serviceUrl },
              updatedAt,
            }
          : artifact
      )
    )
    return { status: "deployed", serviceName, serviceUrl }
  }),

  route("DELETE", `${USER}/agent/apps/:serviceName`, ({ params }) => {
    updateSimulatorArtifacts((artifacts) =>
      artifacts.map((artifact) => {
        const serviceUrl = artifact.metadata?.serviceUrl
        if (
          typeof serviceUrl !== "string" ||
          !serviceUrl.includes(params.serviceName)
        )
          return artifact
        const { serviceUrl: _removed, ...metadata } = artifact.metadata
        return { ...artifact, metadata }
      })
    )
    return reply({ status: "deleted", serviceName: params.serviceName })
  }),

  // Workspace snapshots live in the runner's bucket; nothing to keep locally.
  route("DELETE", `${USER}/agent/snapshots/:projectDir`, ({ params }) => ({
    status: "deleted",
    projectDir: params.projectDir,
  })),
]
