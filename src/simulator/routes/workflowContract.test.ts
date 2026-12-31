import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// The real API modules against the simulator dispatchers, so every reply goes
// through the schema the app parses. This file pins the simulator to the
// backend contract the review asked for (backend §4.3, §10.4, §10.7, §11):
// a try only on a tap, a fix that never widens, `seen`, the three flags,
// `entry` / `scheduled`, an idempotent create and the first-run check.
const sim = vi.hoisted(() => {
  type Table = Record<string, (...args: never[]) => unknown>
  const api: Table = {}
  const forward =
    (name: string) =>
    (...args: never[]) =>
      api[name]!(...args)
  return { api, forward }
})
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: sim.forward("fetchDittoAPI"),
  fetchDittoAPIOrThrow: sim.forward("fetchDittoAPIOrThrow"),
  parseDittoErrorResponse: sim.forward("parseDittoErrorResponse"),
}))

import { z } from "zod"
import {
  type AutomationWriteSpec,
  createAutomation,
  listAutomationTools,
} from "@/api/automations"
import { FeaturesResponseSchema } from "@/api/features"
import {
  getRecipeRehearsal,
  isRehearsalBusy,
  isRehearsalDailyLimit,
  startRecipeRehearsal,
} from "@/api/recipeRehearsals"
import {
  createRecipe,
  getRecipe,
  getRecipeRun,
  listRecipes,
  type RecipeWriteSpec,
  runRecipeNow,
  synthesizeRecipeFromThread,
  updateRecipe,
} from "@/api/recipes"
import {
  draftWorkflowFromRecommendation,
  WorkflowRecommendationListSchema,
  workflowRecommendationsPath,
} from "@/api/workflowRecommendations"
import { setWorkflowSuggestionStatus } from "@/api/workflowSuggestions"
import { missingApps } from "@/components/workflows/workflowConnections"
import { runFailure } from "@/components/recipes/runPresentation"
import {
  repairedDraft,
  repairWidensAuthority,
} from "@/components/workflows/workflowRehearsal"
import { readWorkflowRefusal } from "@/components/workflows/workflowRefusal"
import { workflowInvalidReason } from "@/lib/errors"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { getErrorCode, getErrorStatus } from "@/types/errors"
import * as simulatorFetchDittoAPI from "../mockFetchDittoAPI"
import {
  WORKFLOW_FROM_CHAT_PAIR_ID as PAIR,
  resetWorkflowSuggestionState,
  seedWorkflowFromChatScenario,
  WORKFLOW_FROM_CHAT_SESSION_ID as SESSION,
  simulatorWorkflowSuggestion,
} from "../scenarios/workflowFromChat"
import { SIMULATOR_USER_ID as uid } from "../simulatorConfig"
import { setSimulatorDisconnectedApps } from "../simulatorConnectedApps"
import { resetSimulatorFlags, setSimulatorFlags } from "../simulatorFlags"
import { failNextSimulatorScheduleSaves } from "./agentsAutomations"
import {
  failNextSimulatorRun,
  setSimulatorFirstRunCheck,
} from "./agentsRecipes"
import {
  resetSimulatorChatToWorkflowLog,
  simulatorDraftEntries,
  simulatorSeenSuggestions,
} from "./chatToWorkflow"
import {
  REHEARSAL_RUNNING_MS,
  resetSimulatorRehearsals,
  setSimulatorRehearsalScript,
  simulatorRehearsalRequests,
} from "./recipeRehearsals"

Object.assign(sim.api, simulatorFetchDittoAPI)

const digest: RecipeWriteSpec = {
  name: "Weekly backend PR digest",
  status: "active",
  steps: [
    {
      name: "Collect merged pull requests",
      kind: "script",
      script:
        "const prs = tools.github.list_pull_requests({})\nreturn tools.read_links({ urls: prs.map((p) => p.url) })",
      autoApproveTools: ["read_links"],
      outputKey: "merged",
    },
    {
      name: "Write and post the digest",
      kind: "agentic",
      goal: "Post it to #eng-updates.",
      allowedTools: ["slack__send_message"],
      autoApproveTools: ["slack__send_message"],
      outputKey: "digest",
    },
  ],
  inputSchema: [],
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  sessionStorage.clear()
  resetSimulatorFlags()
  resetSimulatorRehearsals()
  resetSimulatorChatToWorkflowLog()
  resetWorkflowSuggestionState()
  seedWorkflowFromChatScenario()
  setSimulatorDisconnectedApps([])
  setSimulatorFirstRunCheck({
    verdict: "passed",
    summary: "It covered what your chat covered.",
  })
  failNextSimulatorRun(null)
})
afterEach(() => {
  vi.useRealTimers()
  resetSimulatorFlags()
})

const settle = async (id: string) => {
  vi.setSystemTime(Date.now() + REHEARSAL_RUNNING_MS + 10)
  const res = await getRecipeRehearsal(uid, id)
  if (res.err) throw res.err
  return res.ok
}

describe("a try only starts when the person asks", () => {
  it("refuses a request that doesn't say the person started it", async () => {
    const res = await fetchDittoAPI(
      `/api/v2/users/${uid}/recipes/rehearse`,
      z.unknown(),
      { method: "POST", body: { spec: digest } }
    )
    expect(getErrorStatus(res.err)).toBe(400)
    expect(getErrorCode(res.err)).toBe("workflow_rehearsal_not_user_initiated")
    expect(simulatorRehearsalRequests()).toHaveLength(0)
  })

  it("starts one the app asks for, which always says so", async () => {
    const started = await startRecipeRehearsal(uid, { spec: digest })
    expect(started.err).toBeUndefined()
    expect(simulatorRehearsalRequests()[0]).toMatchObject({
      initiatedBy: "user",
    })
  })

  it("answers the daily limit and two-already-running as the backend does", async () => {
    setSimulatorRehearsalScript(["limit", "busy"])
    const limit = await startRecipeRehearsal(uid, { spec: digest })
    expect(getErrorStatus(limit.err)).toBe(429)
    expect(isRehearsalDailyLimit(limit.err)).toBe(true)
    const busy = await startRecipeRehearsal(uid, { spec: digest })
    expect(getErrorStatus(busy.err)).toBe(429)
    expect(isRehearsalBusy(busy.err)).toBe(true)
  })

  it("says what a try couldn't cover", async () => {
    const started = await startRecipeRehearsal(uid, { spec: digest })
    if (started.err) throw started.err
    const result = await settle(started.ok.rehearsalId)
    expect(result.limits).toEqual([
      '"Collect merged pull requests" was tried on the first 2 of 4 items. A real run does all of them.',
    ])
  })

  it("offers a fix that never adds a tool or an approval", async () => {
    const started = await startRecipeRehearsal(uid, { spec: digest })
    if (started.err) throw started.err
    const result = await settle(started.ok.rehearsalId)
    expect(result.repairNote).toMatch(/AI step/)
    const fixed = repairedDraft(result.repairedSpec, "x")
    expect(fixed?.steps[0]).toMatchObject({
      type: "agentic",
      // Exactly what the script called: nothing new.
      allowedTools: ["github__list_pull_requests", "read_links"],
      autoApproveTools: ["read_links"],
    })
    expect(repairWidensAuthority(digest.steps, fixed?.spec.steps ?? [])).toBe(
      false
    )
  })

  it("can fall short with no fix, as a note alone", async () => {
    setSimulatorRehearsalScript(["nofix"])
    const started = await startRecipeRehearsal(uid, { spec: digest })
    if (started.err) throw started.err
    const result = await settle(started.ok.rehearsalId)
    expect(result.status).toBe("partial")
    expect(result.repairNote).toBe("Couldn't fix it automatically.")
    expect(result.repairedSpec).toBeUndefined()
  })

  it("can never settle, for Cancel and the timeout", async () => {
    setSimulatorRehearsalScript(["stuck"])
    const started = await startRecipeRehearsal(uid, { spec: digest })
    if (started.err) throw started.err
    vi.setSystemTime(Date.now() + 10 * 60_000)
    const still = await getRecipeRehearsal(uid, started.ok.rehearsalId)
    expect(still.ok?.status).toBe("running")
  })
})

describe("the flags", () => {
  const features = async () => {
    const res = await fetchDittoAPI("/api/v5/features", FeaturesResponseSchema)
    if (res.err) throw res.err
    return res.ok.features
  }

  it("are on unless turned off, and stay off across a reload", async () => {
    expect(await features()).toMatchObject({
      workflow_from_chat: true,
      workflow_inline_suggestions: true,
      workflow_recommendations: true,
    })
    setSimulatorFlags({ workflow_from_chat: false })
    expect(await features()).toMatchObject({
      workflow_from_chat: false,
      workflow_inline_suggestions: true,
    })
    // Kept for the tab, so a cold start boots with the flag off.
    expect(
      JSON.parse(sessionStorage.getItem("ditto-simulator-flags") ?? "{}")
    ).toEqual({ workflow_from_chat: false })
    setSimulatorFlags({ workflow_from_chat: true })
    expect((await features()).workflow_from_chat).toBe(true)
  })

  it("workflow_from_chat off: no draft from a chat, but a workflow can still be tried", async () => {
    setSimulatorFlags({ workflow_from_chat: false })
    const draft = await synthesizeRecipeFromThread(uid, {
      sessionId: SESSION,
      anchorPairId: PAIR,
    })
    expect(getErrorStatus(draft.err)).toBe(404)
    // Trying is not behind a flag: a workflow drafted in the editor is tried
    // the same way whether or not chats can be saved as workflows.
    const tried = await startRecipeRehearsal(uid, { spec: digest })
    expect(tried.err).toBeUndefined()
    expect(simulatorRehearsalRequests()).toHaveLength(1)
  })

  it("workflow_inline_suggestions off: the status endpoint answers 404 and changes nothing", async () => {
    setSimulatorFlags({ workflow_inline_suggestions: false })
    for (const status of ["seen", "dismissed"] as const) {
      const res = await setWorkflowSuggestionStatus(uid, PAIR, status)
      expect(getErrorStatus(res.err)).toBe(404)
      expect(getErrorCode(res.err)).toBe(
        "workflow_inline_suggestions_unavailable"
      )
    }
    expect(simulatorWorkflowSuggestion(PAIR)?.status).toBe("open")
    expect(simulatorSeenSuggestions()).toEqual([])
  })

  it("workflow_recommendations off: every route answers 404", async () => {
    setSimulatorFlags({ workflow_recommendations: false })
    const list = await fetchDittoAPI(
      workflowRecommendationsPath(uid),
      WorkflowRecommendationListSchema
    )
    expect(getErrorStatus(list.err)).toBe(404)
    expect(getErrorCode(list.err)).toBe("workflow_recommendations_unavailable")
    const draft = await draftWorkflowFromRecommendation(uid, "any")
    expect(getErrorStatus(draft.err)).toBe(404)
  })
})

describe("seen, and where a draft started", () => {
  it("records seen once and never changes the status", async () => {
    const first = await setWorkflowSuggestionStatus(uid, PAIR, "seen")
    if (first.err) throw first.err
    expect(first.ok.suggestion.status).toBe("open")
    await setWorkflowSuggestionStatus(uid, PAIR, "seen")
    expect(simulatorSeenSuggestions()).toEqual([PAIR])
    expect(simulatorWorkflowSuggestion(PAIR)?.status).toBe("open")
    // A pair with no suggestion: 404, as the backend.
    const none = await setWorkflowSuggestionStatus(uid, "no-such-pair", "seen")
    expect(getErrorStatus(none.err)).toBe(404)
  })

  it("accepts a muted offer late (the workflow was created after all)", async () => {
    await setWorkflowSuggestionStatus(uid, PAIR, "muted")
    const accepted = await setWorkflowSuggestionStatus(uid, PAIR, "accepted")
    expect(accepted.ok?.suggestion.status).toBe("accepted")
  })

  it("takes the entry a draft was started from", async () => {
    await synthesizeRecipeFromThread(uid, {
      sessionId: SESSION,
      anchorPairId: PAIR,
      entry: "chip",
    })
    await synthesizeRecipeFromThread(uid, {
      sessionId: SESSION,
      wholeChat: true,
      entry: "chat_menu",
    })
    expect(simulatorDraftEntries()).toEqual(["chip", "chat_menu"])
  })
})

describe("creating a workflow", () => {
  const spec = (over: Partial<RecipeWriteSpec> = {}): RecipeWriteSpec => ({
    name: "Digest",
    status: "active",
    steps: [{ name: "Collect", kind: "agentic", goal: "Collect them" }],
    inputSchema: [],
    ...over,
  })
  const schedule = (recipeId: string, key: string): AutomationWriteSpec =>
    ({
      name: "Digest",
      executionMode: "recipe",
      recipeId,
      goal: "",
      script: "",
      triggerType: "cron",
      cronExpr: "0 9 * * 1",
      runAt: null,
      timezone: "America/New_York",
      idempotencyKey: key,
    }) as AutomationWriteSpec

  it("makes one workflow per idempotency key, and ignores the analytics fields", async () => {
    const body = spec({
      idempotencyKey: "wf-review-1",
      entry: "chip",
      scheduled: true,
    })
    const first = await createRecipe(uid, body)
    const again = await createRecipe(uid, body)
    if (first.err || again.err) throw first.err ?? again.err
    expect(again.ok.id).toBe(first.ok.id)
    const list = await listRecipes(uid)
    expect(list.ok?.recipes.filter((r) => r.name === "Digest")).toHaveLength(1)
    // Read for the created event only; never stored on the workflow.
    expect(first.ok).not.toHaveProperty("entry")
    expect(first.ok).not.toHaveProperty("scheduled")
    // A different review is a different workflow.
    const other = await createRecipe(
      uid,
      spec({ idempotencyKey: "wf-review-2" })
    )
    expect(other.ok?.id).not.toBe(first.ok.id)
  })

  it("can fail the schedule after the workflow was created, then save one schedule on retry", async () => {
    const recipe = await createRecipe(uid, spec({ idempotencyKey: "wf-r3" }))
    if (recipe.err) throw recipe.err
    failNextSimulatorScheduleSaves(1)
    const failed = await createAutomation(
      uid,
      schedule(recipe.ok.id, "wf-r3:cron")
    )
    expect(getErrorStatus(failed.err)).toBe(503)
    const saved = await createAutomation(
      uid,
      schedule(recipe.ok.id, "wf-r3:cron")
    )
    const repeat = await createAutomation(
      uid,
      schedule(recipe.ok.id, "wf-r3:cron")
    )
    if (saved.err || repeat.err) throw saved.err ?? repeat.err
    expect(repeat.ok.id).toBe(saved.ok.id)
  })

  it("refuses a step that reads the web without asking beside private data", async () => {
    const res = await createRecipe(
      uid,
      spec({
        steps: [
          {
            name: "Find what's new",
            kind: "agentic",
            goal: "Compare my notes with the web.",
            allowedTools: ["search_memories", "read_links"],
            autoApproveTools: ["read_links"],
          },
        ],
      })
    )
    expect(getErrorCode(res.err)).toBe("workflow_invalid")
    const reason = workflowInvalidReason(res.err)
    expect(reason).toMatch(/opens web pages without asking \(read_links\)/)
    // The editor reads it as that step's problem, with the tool to take back.
    expect(readWorkflowRefusal(reason ?? "", [{ name: "Find" }])).toEqual({
      kind: "webAndPrivate",
      step: 1,
      tools: ["read_links"],
    })
    // A draft isn't checked (it can't run); and asking first is the fix.
    expect(
      (
        await createRecipe(
          uid,
          spec({
            steps: [
              {
                name: "Find what's new",
                kind: "agentic",
                goal: "Compare.",
                allowedTools: ["search_memories", "read_links"],
              },
            ],
          })
        )
      ).err
    ).toBeUndefined()
  })
})

describe("the first-run check", () => {
  const fromChat = (name: string) =>
    createRecipe(uid, {
      name,
      status: "active",
      steps: [{ name: "Collect", kind: "agentic", goal: "Collect them" }],
      inputSchema: [],
      source: { sessionId: SESSION, pairIds: [PAIR] },
    })
  const finish = async (recipeId: string) => {
    const run = await runRecipeNow(uid, recipeId, "")
    if (run.err) throw run.err
    vi.setSystemTime(Date.now() + 60_000)
    const done = await getRecipeRun(uid, run.ok.id)
    if (done.err) throw done.err
    return done.ok
  }

  it("is on a chat workflow's first completed run only", async () => {
    setSimulatorFirstRunCheck({
      verdict: "partial",
      summary: "Read 2 of 4 release notes.",
    })
    const recipe = await fromChat("Checked digest")
    if (recipe.err) throw recipe.err
    const first = await finish(recipe.ok.id)
    expect(first.status).toBe("completed")
    expect(first.firstRunCheck).toEqual({
      verdict: "partial",
      summary: "Read 2 of 4 release notes.",
    })
    const second = await finish(recipe.ok.id)
    expect(second.firstRunCheck).toBeNull()
  })

  it("is absent with workflow_from_chat off, and on a workflow with no chat", async () => {
    const plain = await createRecipe(uid, {
      name: "Built by hand",
      status: "active",
      steps: [{ name: "Collect", kind: "agentic", goal: "Collect them" }],
      inputSchema: [],
    })
    if (plain.err) throw plain.err
    expect((await finish(plain.ok.id)).firstRunCheck).toBeNull()

    setSimulatorFlags({ workflow_from_chat: false })
    const recipe = await fromChat("Unchecked digest")
    if (recipe.err) throw recipe.err
    expect((await finish(recipe.ok.id)).firstRunCheck).toBeNull()
  })
})

describe("the tool catalog", () => {
  it("lists a connected app's tools, and none of a disconnected one", async () => {
    const names = async () => {
      const res = await listAutomationTools(uid)
      if (res.err) throw res.err
      return res.ok.tools.map((tool) => tool.name)
    }
    const needs = ["github__list_pull_requests", "slack__send_message"]
    expect(missingApps(needs, await names())).toEqual([])
    setSimulatorDisconnectedApps(["slack"])
    expect(missingApps(needs, await names())).toEqual([
      {
        app: "Slack",
        tools: ["slack__send_message"],
        connect: { kind: "slack" },
      },
    ])
  })
})

describe("a run that failed", () => {
  const REASON =
    "Ditto finished the work but couldn't format the result. Run it again."
  const pricing = () =>
    createRecipe(uid, {
      name: "Pricing comparison",
      status: "active",
      steps: [
        { name: "Collect links", kind: "script", script: "return []" },
        {
          name: "Research and compare pricing",
          kind: "agentic",
          goal: "Compare what each service charges.",
        },
      ],
      inputSchema: [],
    })
  const finish = async (recipeId: string) => {
    const run = await runRecipeNow(uid, recipeId, "")
    if (run.err) throw run.err
    vi.setSystemTime(Date.now() + 60_000)
    const done = await getRecipeRun(uid, run.ok.id)
    if (done.err) throw done.err
    return done.ok
  }

  it("explains an answer it couldn't format: a code, a plain reason, and the detail kept apart", async () => {
    const recipe = await pricing()
    if (recipe.err) throw recipe.err
    failNextSimulatorRun("output_format")
    const run = await finish(recipe.ok.id)
    expect(run.status).toBe("failed")
    expect(run.failureCode).toBe("output_format")
    expect(run.failureReason).toBe(REASON)
    // The technical text, as the runner writes it: steps counted from zero.
    expect(run.errorMessage).toBe(
      "step 1 (Research and compare pricing) failed: output_format: the step's answer did not match its declared output: the answer was not JSON"
    )
    const failed = run.stepRuns.find((s) => s.status === "failed")
    expect(failed).toMatchObject({
      name: "Research and compare pricing",
      failureCode: "output_format",
      failureReason: REASON,
    })
    // What the app shows from it: the reason, and step 2 as the editor has it.
    expect(runFailure(run, run.stepRuns, recipe.ok)).toEqual({
      reason: REASON,
      code: "output_format",
      step: { number: 2, name: "Research and compare pricing" },
      codeStep: false,
      detail:
        "output_format: the step's answer did not match its declared output: the answer was not JSON",
    })
    // Running it again is the remedy: the next run completes.
    const again = await finish(recipe.ok.id)
    expect(again.status).toBe("completed")
    expect(again.failureCode).toBeUndefined()
  })

  it("carries no code or reason for any other failure", async () => {
    const recipe = await pricing()
    if (recipe.err) throw recipe.err
    failNextSimulatorRun("error")
    const run = await finish(recipe.ok.id)
    expect(run.status).toBe("failed")
    expect(run.failureCode).toBeUndefined()
    expect(run.failureReason).toBeUndefined()
    expect(run.errorMessage).toMatch(
      /^step 1 \(Research and compare pricing\) failed: /
    )
    expect(runFailure(run, run.stepRuns, recipe.ok).reason).toBe("")
  })
})

describe("steps come back as authored", () => {
  const INSTRUCTION =
    ' Finish with your answer as JSON: your final message must be ONLY this JSON object. {"summary": …}'
  const spec = (step: Partial<RecipeWriteSpec["steps"][number]>) =>
    ({
      name: "Pricing comparison",
      status: "active",
      steps: [
        {
          name: "Research and compare pricing",
          kind: "agentic",
          goal: "Compare what each service charges.",
          ...step,
        },
      ],
      inputSchema: [],
    }) satisfies RecipeWriteSpec

  it("answers a next-steps step with its goal as written, the flag and no schema", async () => {
    const made = await createRecipe(uid, spec({ suggestNextSteps: true }))
    if (made.err) throw made.err
    expect(made.ok.steps[0]).toMatchObject({
      goal: "Compare what each service charges.",
      suggestNextSteps: true,
    })
    expect(made.ok.steps[0].outputSchema).toBeUndefined()
    const read = await getRecipe(uid, made.ok.id)
    if (read.err) throw read.err
    expect(read.ok.steps[0].suggestNextSteps).toBe(true)
    expect(read.ok.steps[0].goal).not.toContain("JSON")
  })

  it("never sends back the instruction an older client saved with the goal", async () => {
    const made = await createRecipe(
      uid,
      spec({ goal: `Compare what each service charges.${INSTRUCTION}` })
    )
    if (made.err) throw made.err
    expect(made.ok.steps[0]).toMatchObject({
      goal: "Compare what each service charges.",
      suggestNextSteps: true,
    })
  })

  it("on an edit: left out keeps it, false turns it off, true turns it on", async () => {
    const made = await createRecipe(uid, spec({ suggestNextSteps: true }))
    if (made.err) throw made.err
    const id = made.ok.steps[0].id
    const edit = async (step: Partial<RecipeWriteSpec["steps"][number]>) => {
      const res = await updateRecipe(uid, made.ok.id, spec(step))
      if (res.err) throw res.err
      return res.ok.steps[0].suggestNextSteps
    }
    // An editor that doesn't know the field sends the step back by its id.
    expect(await edit({ id, goal: "Compare prices and limits." })).toBe(true)
    expect(await edit({ id, suggestNextSteps: false })).toBeUndefined()
    // Off stays off when it is left out again.
    expect(await edit({ id })).toBeUndefined()
    expect(await edit({ id, suggestNextSteps: true })).toBe(true)
    // A step sent without its id is a new step: it has none unless it says.
    expect(await edit({})).toBeUndefined()
  })

  it("drafts from a chat and repairs a try in the same form", async () => {
    const draft = await synthesizeRecipeFromThread(uid, {
      sessionId: SESSION,
      anchorPairId: PAIR,
    })
    if (draft.err) throw draft.err
    const next = draft.ok.steps.filter((s) => s.suggestNextSteps)
    expect(next).toHaveLength(1)
    expect(next[0].goal).not.toContain("Finish with your answer as JSON")
    expect(next[0].outputSchema).toBeUndefined()

    const started = await startRecipeRehearsal(uid, {
      spec: {
        ...digest,
        steps: [
          digest.steps[0],
          { ...digest.steps[1], suggestNextSteps: true },
        ],
      },
    })
    if (started.err) throw started.err
    const result = await settle(started.ok.rehearsalId)
    const fixed = repairedDraft(result.repairedSpec, "x")
    expect(fixed?.steps[1]).toMatchObject({
      goal: "Post it to #eng-updates.",
      suggestNextSteps: true,
    })
    // The repair note is one plain sentence on what changed.
    expect(result.repairNote).toMatch(/^[A-Z][^.\n]*\.$/)
    expect(result.repairNote.length).toBeLessThanOrEqual(120)
  })

  it("ignores ?kg= for chat-originated creates and scopes by space for manual creates", async () => {
    const { simulatorSessions } = await import("../mockChatState")
    const spaceKg = `app_work_${uid}`
    const chatSessionId = "sim-space-chat-origin-session"
    simulatorSessions.push({
      ...simulatorSessions[0]!,
      id: chatSessionId,
      kgID: spaceKg,
    })
    try {
      const fromChat = await createRecipe(
        uid,
        {
          ...digest,
          name: "From space chat",
          source: { sessionId: chatSessionId, pairIds: [PAIR] },
        },
        { kgId: `app_other_${uid}` }
      )
      if (fromChat.err) throw fromChat.err
      expect(fromChat.ok.kgId).toBe(spaceKg)

      const inSpace = await listRecipes(uid, spaceKg)
      if (inSpace.err) throw inSpace.err
      expect(inSpace.ok.recipes.map((r) => r.id)).toContain(fromChat.ok.id)

      const inOther = await listRecipes(uid, `app_other_${uid}`)
      if (inOther.err) throw inOther.err
      expect(inOther.ok.recipes.map((r) => r.id)).not.toContain(fromChat.ok.id)
    } finally {
      const idx = simulatorSessions.findIndex((s) => s.id === chatSessionId)
      if (idx >= 0) simulatorSessions.splice(idx, 1)
    }
  })
})
