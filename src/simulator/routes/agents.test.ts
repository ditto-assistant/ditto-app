import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"

// Run the real API modules against the simulator dispatchers, exactly as the
// simulator build aliases them, so every response goes through the schema the
// app parses with. The factories forward lazily because simulator modules
// import @/api modules themselves.
const sim = vi.hoisted(() => {
  type Table = Record<string, (...args: never[]) => unknown>
  const api: Table = {}
  const fetch: Table = {}
  const forward =
    (table: Table, name: string) =>
    (...args: never[]) =>
      table[name]!(...args)
  return { api, fetch, forward }
})
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: sim.forward(sim.api, "fetchDittoAPI"),
  fetchDittoAPIOrThrow: sim.forward(sim.api, "fetchDittoAPIOrThrow"),
  parseDittoErrorResponse: sim.forward(sim.api, "parseDittoErrorResponse"),
}))
vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeaders: sim.forward(sim.fetch, "fetchWithDittoHeaders"),
  fetchWithDittoHeadersForUser: sim.forward(
    sim.fetch,
    "fetchWithDittoHeadersForUser"
  ),
  fetchPresignedUpload: sim.forward(sim.fetch, "fetchPresignedUpload"),
  waitForAuthReady: sim.forward(sim.fetch, "waitForAuthReady"),
}))

import {
  getAgentThreads,
  listAgentAccounts,
  pauseAgentAccount,
  resumeAgentAccount,
  revokeAgentAccount,
  setAgentThreads,
  updateAgentAccount,
} from "@/api/agentAccounts"
import {
  AgentProjectsResponseSchema,
  deleteAgentProject,
  fetchAgentArtifactContent,
} from "@/api/agentArtifacts"
import {
  getAgentArtifactShareState,
  publishAgentArtifactShare,
  unpublishAgentArtifactShare,
} from "@/api/artifactShares"
import {
  approveAgentJob,
  cancelAgentJob,
  createAgentJob,
  createDocxEditProposal,
  deleteAgentJob,
  getAgentJob,
  getAgentJobScope,
  listAgentJobEvents,
  listAgentJobs,
  pauseAgentJob,
  resumeAgentJob,
  sendAgentJobMessage,
} from "@/api/agentJobs"
import { createAgentShare, deleteAgentShare } from "@/api/agentShares"
import {
  approveAgentWorkflow,
  cancelAgentWorkflow,
  createAgentWorkflow,
  getAgentWorkflow,
  listAgentWorkflows,
} from "@/api/agentWorkflows"
import {
  applyAutomationAction,
  completeCodeModeScript,
  createAutomation,
  deleteAutomation,
  getAutomationRun,
  listAutomationRuns,
  listAutomations,
  pauseAutomation,
  rejectAutomationAction,
  resumeAutomation,
  runAutomationNow,
  synthesizeAutomation,
  synthesizeCodeModeScript,
  updateAutomation,
  validateCodeModeScript,
} from "@/api/automations"
import {
  activateBrowserTab,
  confirmBrowserAction,
  createBrowserSession,
  listBrowserTabs,
  transferBrowserClipboard,
} from "@/api/browserSessions"
import {
  acceptAgentTransfer,
  cancelAgentTransfer,
  ChatAgentsResponseSchema,
  createAgentTransfer,
  declineAgentTransfer,
  getAgentTransfer,
  mergeChatAgents,
  moveChatAgent,
} from "@/api/chatAgents"
import { ChatCommandError, executeChatCommandREST } from "@/api/chatSocket"
import {
  approveComposioActionProposal,
  denyComposioActionProposal,
  getComposioActionProposal,
} from "@/api/composio"
import { backfillWhatsAppThread } from "@/api/connectors"
import {
  applyRecipeAction,
  briefRecipe,
  checkRecipe,
  createRecipe,
  getRecipe,
  getRecipeRun,
  listPendingRecipeActions,
  listRecipeRuns,
  preauthorizeRecipeStep,
  rejectRecipeAction,
  runRecipeNow,
  setChatCardStatus,
  synthesizeRecipe,
} from "@/api/recipes"
import { approveToolApproval, rejectToolApproval } from "@/api/toolApprovals"
import { AgentConnectionAccessRequestSchema } from "@/api/agentTools"
import { deployedAppFrameURL } from "@/lib/artifactTypes"
import { getErrorStatus } from "@/types/errors"
import * as simulatorFetch from "../mockFetch"
import * as simulatorFetchDittoAPI from "../mockFetchDittoAPI"
import { SIMULATOR_USER_ID } from "../simulatorConfig"

Object.assign(sim.api, simulatorFetchDittoAPI)
Object.assign(sim.fetch, simulatorFetch)
const { fetchDittoAPI } = simulatorFetchDittoAPI
const { fetchWithDittoHeadersForUser } = simulatorFetch
const uid = SIMULATOR_USER_ID
const principal = {
  uid,
  email: "maya@northstar.example",
  getIdToken: async () => "simulator-token",
}
const statusOf = (error: unknown) => getErrorStatus(error)

let network: ReturnType<typeof vi.fn>

beforeEach(() => {
  network = vi.fn().mockRejectedValue(new Error("Network escaped"))
  vi.stubGlobal("fetch", network)
})

afterEach(() => {
  expect(network).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe("agent task routes", () => {
  it("pages the actual job list API to an exhausted offset while preserving total", async () => {
    const all = await listAgentJobs(uid)
    expect(all.jobs.length).toBeGreaterThan(2)
    const first = await listAgentJobs(uid, { limit: 2 })
    const next = await listAgentJobs(uid, { limit: 2, offset: 2 })
    const exhausted = await listAgentJobs(uid, { limit: 2, offset: all.total })
    expect(first.jobs).toEqual(all.jobs.slice(0, 2))
    expect(next.jobs).toEqual(all.jobs.slice(2, 4))
    expect(exhausted.jobs).toEqual([])
    expect(first.total).toBe(all.total)
    expect(next.total).toBe(all.total)
    expect(exhausted.total).toBe(all.total)
  })
  it("starts a task, steers it, then settles it as completed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-09-26T10:00:00.000Z"))
    const job = await createAgentJob(uid, {
      prompt: "Add a loading skeleton to the Files grid",
      kgID: "",
    })
    expect(job.status).toBe("running")
    expect((await listAgentJobs(uid)).jobs[0].id).toBe(job.id)
    expect(await getAgentJobScope(uid, job.id)).toEqual({
      jobId: job.id,
      kgID: "",
    })

    await sendAgentJobMessage(uid, job.id, "How far along are you?", "ask")
    await pauseAgentJob(uid, job.id)
    vi.setSystemTime(new Date("2026-09-26T10:05:00.000Z"))
    expect((await getAgentJob(uid, job.id)).status).toBe("running")
    await resumeAgentJob(uid, job.id)
    vi.setSystemTime(new Date("2026-09-26T10:05:30.000Z"))

    const done = await getAgentJob(uid, job.id)
    expect(done.status).toBe("completed")
    expect(done.output).toContain("loading skeleton")
    const { events } = await listAgentJobEvents(uid, job.id)
    const types = events.map((event) => event.eventType)
    expect(types).toContain("user_message")
    expect(types).toContain("agent_answer")
    expect(types.at(-1)).toBe("status_change")
    await expect(pauseAgentJob(uid, job.id)).rejects.toSatisfy(
      (error) => statusOf(error) === 409
    )
  })

  it("cancels and deletes tasks the list shows", async () => {
    const job = await createAgentJob(uid, { prompt: "Audit the sidebar" })
    await cancelAgentJob(uid, job.id)
    expect((await getAgentJob(uid, job.id)).status).toBe("cancelled")
    await deleteAgentJob(uid, job.id)
    expect((await listAgentJobs(uid)).jobs.map((j) => j.id)).not.toContain(
      job.id
    )
    await deleteAgentJob(uid, "sim-job-004")
    await expect(getAgentJob(uid, "sim-job-004")).rejects.toSatisfy(
      (error) => statusOf(error) === 404
    )
  })

  it("plans a Word edit and runs it once approved", async () => {
    const proposal = await createDocxEditProposal(uid, {
      prompt: "Tighten the executive summary",
      agentId: "main",
      title: "Q3 board memo",
      artifactId: "sim-artifact-markdown",
      path: "reports/q3-board-memo.docx",
      baseRevision: 3,
      kgID: "",
    })
    expect(proposal.status).toBe("awaiting_approval")
    expect((await getAgentJob(uid, proposal.jobId)).executionKind).toBe("docx")
    const approved = await approveAgentJob(uid, proposal.jobId)
    expect(approved.status).toBe("running")
    await expect(approveAgentJob(uid, proposal.jobId)).rejects.toSatisfy(
      (error) => statusOf(error) === 409
    )
  })

  it("plans, approves and completes a multi-agent workflow", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-09-26T11:00:00.000Z"))
    const planned = await createAgentWorkflow(uid, {
      goal: "Prepare the launch partner briefing",
      kgID: "",
    })
    const workflow = planned.ok!
    expect(workflow.status).toBe("awaiting_approval")
    expect(workflow.plan?.subTasks).toHaveLength(3)

    const approved = await approveAgentWorkflow(uid, workflow.id)
    expect(approved.ok?.status).toBe("running")
    const running = (await getAgentWorkflow(uid, workflow.id)).ok!
    expect(running.jobIds).toHaveLength(3)
    const standalone = (await listAgentJobs(uid)).jobs.map((job) => job.id)
    expect(standalone).toEqual(expect.arrayContaining(running.jobIds))

    vi.setSystemTime(new Date("2026-09-26T11:01:00.000Z"))
    const listed = (await listAgentWorkflows(uid)).ok!.workflows.find(
      (row) => row.id === workflow.id
    )
    expect(listed?.status).toBe("completed")
    expect(listed?.synthesisOutput).toContain("launch partner briefing")

    const discarded = (
      await createAgentWorkflow(uid, { goal: "Draft a hiring plan" })
    ).ok!
    expect((await cancelAgentWorkflow(uid, discarded.id)).ok?.status).toBe(
      "cancelled"
    )
    expect((await getAgentWorkflow(uid, discarded.id)).ok?.status).toBe(
      "cancelled"
    )
  })
})

describe("automation routes", () => {
  it("creates, edits, pauses and deletes a workflow the list shows", async () => {
    const created = (
      await createAutomation(uid, {
        name: "Friday wrap-up",
        triggerType: "cron",
        cronExpr: "0 16 * * 5",
        executionMode: "agentic",
        goal: "Summarize the week's decisions",
      })
    ).ok!
    const listed = () =>
      listAutomations(uid).then((res) =>
        res.ok!.automations.find((row) => row.id === created.id)
      )
    expect((await listed())?.name).toBe("Friday wrap-up")

    await updateAutomation(uid, created.id, {
      name: "Friday wrap-up for the team",
      triggerType: "cron",
      executionMode: "agentic",
    })
    expect((await listed())?.name).toBe("Friday wrap-up for the team")
    expect((await pauseAutomation(uid, created.id)).ok?.enabled).toBe(false)
    expect((await listed())?.enabled).toBe(false)
    expect((await resumeAutomation(uid, created.id)).ok?.enabled).toBe(true)

    expect((await deleteAutomation(uid, created.id)).ok?.deleted).toBe(true)
    expect(await listed()).toBeUndefined()
  })

  it("parks an outbound email for approval and finishes the run on apply", async () => {
    const seeded = (await listAutomationRuns(uid, "sim-workflow-4")).ok!.runs
    expect(seeded).toHaveLength(3)

    const created = (
      await createAutomation(uid, {
        name: "Partner digest",
        triggerType: "cron",
        cronExpr: "0 9 * * 1",
        executionMode: "agentic",
        goal: "Email Priya the partner digest",
        allowedTools: ["search_memories", "send_email"],
      })
    ).ok!
    const run = (await runAutomationNow(uid, created.id)).ok!
    expect(run.status).toBe("awaiting_approval")
    const detail = (await getAutomationRun(uid, run.id)).ok!
    expect(detail.actions[0].status).toBe("pending")

    const applied = (await applyAutomationAction(uid, detail.actions[0].id)).ok!
    expect(applied.status).toBe("applied")
    const after = (await getAutomationRun(uid, run.id)).ok!
    expect(after.run.status).toBe("completed")
    expect(after.run.pendingActionsCount).toBe(0)
    expect(
      (await rejectAutomationAction(uid, detail.actions[0].id)).err
    ).toBeTruthy()
    expect((await listAutomationRuns(uid, created.id)).ok!.runs[0].id).toBe(
      run.id
    )
    const row = (await listAutomations(uid)).ok!.automations.find(
      (automation) => automation.id === created.id
    )
    expect(row?.runCount).toBe(1)
    expect(row?.lastRunStatus).toBe("completed")
  })

  it("validates, drafts and completes Code Mode scripts", async () => {
    const drafted = (
      await synthesizeCodeModeScript(uid, "Save a digest of this week's notes")
    ).ok!
    expect(drafted.ok).toBe(true)
    expect((await validateCodeModeScript(uid, drafted.script)).ok?.valid).toBe(
      true
    )
    const broken = (await validateCodeModeScript(uid, "tools.launch_rocket({"))
      .ok!
    expect(broken.valid).toBe(false)
    expect(broken.issues.map((issue) => issue.message).join(" ")).toContain(
      "launch_rocket"
    )
    const completion = (
      await completeCodeModeScript(uid, {
        prefix: "const found = tools.",
        suffix: "",
      })
    ).ok!
    expect(completion.completion).toContain("search_memories")
    const automation = (
      await synthesizeAutomation(uid, "Every weekday morning, recap my inbox")
    ).ok!
    expect(automation.draft.cronExpr).toBe("0 9 * * 1-5")
  })
})

describe("recipe routes", () => {
  // Simulated steps take wall-clock time so a run is watchable running →
  // completed; the tests move the clock instead of waiting.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })
  const later = () => vi.setSystemTime(Date.now() + 60_000)

  it("runs a workflow, parks its email step and pre-authorizes it", async () => {
    const recipe = (
      await createRecipe(uid, {
        name: "Review and notify",
        steps: [
          { name: "Review updates", kind: "agentic", goal: "Review updates" },
          {
            name: "Email Priya",
            kind: "agentic",
            goal: "Email the review",
            allowedTools: ["send_email"],
          },
        ],
      })
    ).ok!
    const started = (await runRecipeNow(uid, recipe.id, "")).ok!
    expect(started.status).toBe("running")
    expect(started.stepRuns.map((step) => step.status)).toEqual(["running"])
    later()
    const run = (await getRecipeRun(uid, started.id)).ok!
    expect(run.status).toBe("awaiting_approval")
    expect(run.stepRuns.map((step) => step.status)).toEqual([
      "completed",
      "awaiting_approval",
    ])
    const inbox = (await listPendingRecipeActions(uid, "")).ok!.actions
    const parked = inbox.find((action) => action.recipeRunId === run.id)!
    expect(parked.recipeId).toBe(recipe.id)

    expect(
      (await applyRecipeAction(uid, parked.id, { always: true })).ok?.status
    ).toBe("applied")
    expect((await getRecipeRun(uid, run.id)).ok?.status).toBe("completed")
    const updated = (await getRecipe(uid, recipe.id)).ok!
    expect(updated.steps[1].autoApproveTools).toContain("send_email")
    expect((await rejectRecipeAction(uid, parked.id)).err).toBeTruthy()

    const second = (await runRecipeNow(uid, recipe.id, "")).ok!
    later()
    expect((await getRecipeRun(uid, second.id)).ok?.status).toBe("completed")
    const runs = (await listRecipeRuns(uid, recipe.id)).ok!.runs
    expect(runs.map((row) => row.id)).toEqual([second.id, run.id])

    const preauthorized = (
      await preauthorizeRecipeStep(uid, recipe.id, updated.steps[0].id, [
        "save_memory",
      ])
    ).ok!
    expect(preauthorized.steps[0].autoApproveTools).toEqual(["save_memory"])
  })

  it("records a saved file and fails on a throwing script", async () => {
    const saving = (
      await createRecipe(uid, {
        name: "Weekly digest",
        steps: [
          { name: "Write", kind: "agentic", goal: "Write the digest" },
          {
            name: "Save",
            kind: "agentic",
            goal: "Save it",
            allowedTools: ["save_artifact"],
          },
        ],
      })
    ).ok!
    const run = (await runRecipeNow(uid, saving.id, "")).ok!
    later()
    const done = (await getRecipeRun(uid, run.id)).ok!
    expect(done.status).toBe("completed")
    const turnInputs = done.events
      .filter((e) => e.type === "agent_turn")
      .flatMap(
        (e) => (e.payload as { input?: { name?: string }[] }).input ?? []
      )
    expect(turnInputs.some((m) => m.name === "save_artifact")).toBe(true)

    const failing = (
      await createRecipe(uid, {
        name: "Sync",
        steps: [
          {
            name: "Clean up",
            kind: "script",
            script: "throw new Error('rate limited')",
          },
        ],
      })
    ).ok!
    const bad = (await runRecipeNow(uid, failing.id, "")).ok!
    later()
    const failed = (await getRecipeRun(uid, bad.id)).ok!
    expect(failed.status).toBe("failed")
    expect(failed.stepRuns[0].status).toBe("failed")
    expect(failed.errorMessage).toContain("rate limited")
  })

  it("drafts a workflow and records a chat card decision", async () => {
    const draft = (await synthesizeRecipe(uid, "Weekly partner recap")).ok!
    expect(draft.steps.length).toBeGreaterThan(1)
    const status = await setChatCardStatus(uid, "call-1", {
      status: "applied",
      recipeId: "sim-recipe-1",
    })
    expect(status.ok).toEqual({ status: "applied", recipeId: "sim-recipe-1" })
  })
})

describe("building a workflow in passes", () => {
  it("plans a morning workflow for the time the request names", async () => {
    const cron = async (description: string) =>
      (await briefRecipe(uid, description)).ok!.cron
    expect(await cron("Every morning, recap my notes")).toBe("0 8 * * *")
    expect(await cron("Every weekday morning, recap my notes")).toBe(
      "0 8 * * 1-5"
    )
    expect(await cron("Every morning at 9am, recap my notes")).toBe("0 9 * * *")
    expect(await cron("Every weekday morning at 7:30, recap my notes")).toBe(
      "30 7 * * 1-5"
    )
    expect(await cron("Recap my notes")).toBe("")
  })

  it("checks a draft without calling an unfinished one finished", async () => {
    const draft = (
      await synthesizeRecipe(uid, "Weekly partner recap", { skipCheck: true })
    ).ok!
    expect((await checkRecipe(uid, "Weekly partner recap", draft)).ok!.ok).toBe(
      draft.ok
    )
    const unfinished = { ...draft, ok: false }
    expect(
      (await checkRecipe(uid, "Weekly partner recap", unfinished)).ok!.ok
    ).toBe(false)
  })

  it("refuses to check a draft that is not a workflow", async () => {
    for (const draft of ["x", ["x"], null]) {
      const res = await fetchDittoAPI(
        `/api/v2/users/${uid}/recipes/check`,
        z.unknown(),
        { method: "POST", body: { description: "Weekly recap", draft } }
      )
      expect(getErrorStatus(res.err)).toBe(400)
    }
  })
})

describe("describing a change to a workflow", () => {
  const current = {
    name: "Weekly recap",
    steps: [{ name: "Gather", key: "notes", kind: "agentic", goal: "Gather" }],
    edges: [],
    inputSchema: [{ name: "topic", type: "string", required: true }],
  }
  it("returns the whole workflow with the change applied", async () => {
    const draft = (
      await synthesizeRecipe(uid, "Make the recap shorter", { current })
    ).ok!
    expect(draft.steps.map((s) => s.key)).toEqual(["notes", "change2"])
    expect(draft.inputSchema.map((p) => p.name)).toEqual(["topic"])
  })
  it("declines a change that needs an app that is not connected", async () => {
    const draft = (
      await synthesizeRecipe(uid, "Also check my email for anything urgent", {
        current,
      })
    ).ok!
    expect(draft.steps).toEqual([])
    expect(draft.unmet.map((u) => u.app)).toEqual(["Gmail"])
  })
})

describe("chat agent routes", () => {
  const agents = async (kg = "") =>
    (
      await fetchDittoAPI(
        kg ? `/api/v5/chat-agents?kg=${kg}` : "/api/v5/chat-agents",
        ChatAgentsResponseSchema
      )
    ).ok!.agents.map((agent) => agent.id)

  it("moves an agent to another space and merges one into another", async () => {
    const moved = await moveChatAgent("sim-chat-agent-empty", {
      targetKg: "app_sim_research",
    })
    expect(moved.ok?.moved.agents).toBe(1)
    expect(await agents()).not.toContain("sim-chat-agent-empty")
    expect(await agents("app_sim_research")).toContain("sim-chat-agent-empty")

    const merged = await mergeChatAgents("sim-chat-agent", {
      sourceAgentIds: ["sim-chat-agent-planning"],
    })
    expect(merged.ok?.agent.id).toBe("sim-chat-agent")
    expect(await agents()).not.toContain("sim-chat-agent-planning")
    expect(
      (await mergeChatAgents("sim-chat-agent", { sourceAgentIds: ["main"] }))
        .err
    ).toBeTruthy()
  })

  it("sends the share target as an object to the agent shares endpoint", async () => {
    const agent = "sim-chat-agent-ops"
    const { share } = await createAgentShare(agent, " @fixture ")
    expect(share?.username).toBe("fixture")
    if (share) await deleteAgentShare(agent, share.id)
  })

  it("offers, reads and cancels an outgoing transfer", async () => {
    expect((await getAgentTransfer("sim-chat-agent-ops")).err).toBeTruthy()
    const offer = (
      await createAgentTransfer("sim-chat-agent-ops", { target: "@jordan" })
    ).ok!
    expect(offer.targetUsername).toBe("jordan")
    expect((await getAgentTransfer("sim-chat-agent-ops")).ok?.transferId).toBe(
      offer.transferId
    )
    await cancelAgentTransfer("sim-chat-agent-ops")
    expect((await getAgentTransfer("sim-chat-agent-ops")).err).toBeTruthy()
    expect((await acceptAgentTransfer(offer.transferId)).err).toBeTruthy()
    expect((await declineAgentTransfer(offer.transferId)).err).toBeTruthy()
  })

  it("pauses, scopes and revokes an agent account", async () => {
    await pauseAgentAccount("sim-account-1")
    const account = async () =>
      (await listAgentAccounts()).ok!.agents.find(
        (row) => row.id === "sim-account-1"
      )
    expect((await account())?.status).toBe("paused")
    await resumeAgentAccount("sim-account-1")
    await updateAgentAccount("sim-account-1", { readonly: true })
    expect((await account())?.readonly).toBe(true)
    await setAgentThreads("sim-account-1", ["main", "sim-agent-research-main"])
    expect((await getAgentThreads("sim-account-1")).ok?.threadIds).toEqual([
      "main",
      "sim-agent-research-main",
    ])
    expect((await account())?.threadGrantCount).toBe(2)
    await revokeAgentAccount("sim-account-1")
    expect((await account())?.status).toBe("revoked")
    expect((await resumeAgentAccount("sim-account-1")).err).toBeTruthy()
  })
})

describe("files and app routes", () => {
  it("serves an artifact's bytes with its content type", async () => {
    const response = await fetchAgentArtifactContent(
      "sim-history-long",
      "sim-artifact-short",
      { download: true }
    )
    expect(response.headers.get("Content-Type")).toContain("text/markdown")
    expect(response.headers.get("Content-Disposition")).toContain(
      "launch-partner-checklist.md"
    )
    expect(await response.text()).toContain("# Launch Partner Checklist")
    await expect(
      fetchAgentArtifactContent("main", "sim-missing")
    ).rejects.toSatisfy((error) => statusOf(error) === 404)
  })

  it("shares and unshares a Space file without touching the file", async () => {
    const file = {
      agentId: "main",
      artifactId: "sim-nested-notes-ditto-app-README-md",
      kg: "app_sim_writing",
    }
    expect(await getAgentArtifactShareState(file)).toMatchObject({
      artifactId: file.artifactId,
      published: false,
    })
    const published = await publishAgentArtifactShare(file, {
      visibility: "friends",
    })
    expect(published).toMatchObject({ published: true, visibility: "friends" })
    expect(published.publicUrl).not.toBe("")
    expect((await getAgentArtifactShareState(file)).published).toBe(true)
    await unpublishAgentArtifactShare(file)
    expect((await getAgentArtifactShareState(file)).published).toBe(false)
    const content = await fetchAgentArtifactContent("main", file.artifactId)
    expect(await content.text()).toContain("# Ditto App")
  })

  it("takes the seeded project offline by its service name", async () => {
    const projects = async () =>
      (
        await fetchDittoAPI(
          "/api/v5/agents/main/projects",
          AgentProjectsResponseSchema
        )
      ).ok!.projects
    const seeded = (await projects()).find(
      (project) => project.projectDir === "sim-chat-agent"
    )
    // The Live App view refuses anything but a Cloud Run-shaped URL
    // (DITTO-400); a seed it refuses leaves the simulator without that view.
    expect(deployedAppFrameURL(seeded?.serviceURL)).not.toBe("")
    // ArtifactsModal's Unpublish reads the Cloud Run service name off the URL.
    const serviceName = seeded?.serviceURL.match(/(ditto-app-[a-f0-9]+)/)?.[1]
    expect(serviceName).toBeDefined()
    await fetchWithDittoHeadersForUser(
      principal,
      `https://api.heyditto.ai/api/v2/users/${uid}/agent/apps/${serviceName}`,
      { method: "DELETE" }
    )
    expect(
      (await projects()).find(
        (project) => project.projectDir === "sim-chat-agent"
      )?.serviceURL
    ).toBe("")
  })

  it("publishes, unpublishes and deletes a project", async () => {
    const api = "https://api.heyditto.ai/api/v2/users/sim-user-001/agent"
    const deployed = await fetchWithDittoHeadersForUser(
      principal,
      `${api}/apps/sim-chat-agent/redeploy?kg=`,
      { method: "POST" }
    )
    const result = (await deployed.json()) as {
      serviceName: string
      serviceUrl: string
    }
    expect(result.serviceName).toMatch(/^ditto-app-[a-f0-9]{12}$/)
    expect(deployedAppFrameURL(result.serviceUrl)).not.toBe("")
    const projects = async () =>
      (
        await fetchDittoAPI(
          "/api/v5/agents/main/projects",
          AgentProjectsResponseSchema
        )
      ).ok!.projects
    expect((await projects())[0].serviceURL).toContain(result.serviceName)
    await fetchWithDittoHeadersForUser(
      principal,
      `${api}/apps/${result.serviceName}`,
      { method: "DELETE" }
    )
    expect((await projects())[0].serviceURL).toBe("")
    const snapshot = await fetchWithDittoHeadersForUser(
      principal,
      `${api}/snapshots/sim-chat-agent`,
      { method: "DELETE" }
    )
    expect(snapshot.ok).toBe(true)

    expect((await deleteAgentProject("main", "sim-chat-agent")).deleted).toBe(6)
    expect(await projects()).toEqual([])
  })
})

describe("approval cards and small surfaces", () => {
  it("approves and denies Composio action proposals", async () => {
    const proposal = (await getComposioActionProposal(uid, "prop-1")).ok!
    expect(proposal.status).toBe("pending")
    expect(
      (
        await approveComposioActionProposal(uid, "prop-1", {
          shownMark: undefined,
        })
      ).ok?.status
    ).toBe("approved")
    expect((await getComposioActionProposal(uid, "prop-1")).ok?.status).toBe(
      "approved"
    )
    expect((await denyComposioActionProposal(uid, "prop-2")).ok?.status).toBe(
      "denied"
    )
  })

  it("keeps browser, tool approval, chat and connector calls local", async () => {
    await expect(createBrowserSession()).rejects.toSatisfy(
      (error) => statusOf(error) === 403
    )
    expect(await listBrowserTabs()).toEqual([])
    await expect(activateBrowserTab("tab-1")).rejects.toBeTruthy()
    expect(await transferBrowserClipboard("paste", "hello")).toEqual({
      text: "hello",
    })
    expect((await confirmBrowserAction("token-1")).success).toBe(true)
    await expect(
      approveToolApproval("approval-1", { shownMark: undefined })
    ).rejects.toSatisfy((error) => statusOf(error) === 404)
    await expect(rejectToolApproval("approval-1")).rejects.toBeTruthy()
    await expect(
      executeChatCommandREST({
        commandID: "command-1",
        name: "turn.submit",
        target: { threadID: "main" },
        payload: {},
      })
    ).rejects.toBeInstanceOf(ChatCommandError)
    expect((await backfillWhatsAppThread("session-1", "thread-1")).ok).toEqual({
      imported: 0,
    })
    const access = await fetchDittoAPI(
      `/api/v2/users/${uid}/agent-tools/connections/conn-1/request?kg=app_sim_research`,
      AgentConnectionAccessRequestSchema,
      { method: "POST" }
    )
    expect(access.ok?.status).toBe("pending")
    expect(z.string().parse(access.ok?.id)).toMatch(/^sim-access-request-/)
  })
})
