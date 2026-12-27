import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// The real API modules against the simulator dispatchers, so every reply goes
// through the schema the app parses.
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

import {
  getRecipeRehearsal,
  isRehearsalUnavailable,
  startRecipeRehearsal,
} from "@/api/recipeRehearsals"
import {
  getRecipe,
  getRecipeRun,
  importSkill,
  listRecipes,
  pendingQuestion,
  type RecipeWriteSpec,
  runRecipeNow,
} from "@/api/recipes"
import {
  setWorkflowRecommendationStatus,
  WorkflowRecommendationListSchema,
  workflowRecommendationsPath,
} from "@/api/workflowRecommendations"
import { repairedDraft } from "@/components/workflows/workflowRehearsal"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import * as simulatorFetchDittoAPI from "../mockFetchDittoAPI"
import {
  DOCS_REVIEW_RECIPE_ID,
  DOCS_REVIEW_RUN_ID,
} from "../scenarios/workflowsDocs"
import { SIMULATOR_USER_ID as uid } from "../simulatorConfig"
import { resetSimulatorScenarioCache } from "../simulatorScenario"
import { setSimulatorRecommendationsUnavailable } from "./chatToWorkflow"
import {
  REHEARSAL_RUNNING_MS,
  resetSimulatorRehearsals,
  setSimulatorRehearsalScript,
  setSimulatorRehearsalUnavailable,
} from "./recipeRehearsals"

Object.assign(sim.api, simulatorFetchDittoAPI)

const digest: RecipeWriteSpec = {
  name: "Weekly backend PR digest",
  status: "active",
  steps: [
    {
      name: "Collect merged pull requests",
      kind: "script",
      script: "return tools.github.list_pull_requests({})",
      allowedTools: ["github__list_pull_requests", "read_links"],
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
  resetSimulatorRehearsals()
})
afterEach(() => {
  vi.useRealTimers()
  setSimulatorRecommendationsUnavailable(false)
})

const settle = async (id: string) => {
  vi.setSystemTime(Date.now() + REHEARSAL_RUNNING_MS + 10)
  const res = await getRecipeRehearsal(uid, id)
  if (res.err) throw res.err
  return res.ok
}

describe("simulated rehearsals", () => {
  it("runs, then falls short with a repair, then passes on the next try", async () => {
    const first = await startRecipeRehearsal(uid, { spec: digest })
    if (first.err) throw first.err
    const running = await getRecipeRehearsal(uid, first.ok.rehearsalId)
    expect(running.ok?.status).toBe("running")

    const partial = await settle(first.ok.rehearsalId)
    expect(partial.status).toBe("partial")
    expect(partial.firstTry?.summary).toBeTruthy()
    // The first try's own steps, not the repaired one's.
    expect(partial.firstTry?.steps.map((s) => s.name)).toEqual(
      digest.steps.map((s) => s.name)
    )
    expect(partial.repairNote).toMatch(/AI step/)
    expect(partial.held.map((h) => h.tool)).toEqual(["slack__send_message"])
    const repaired = repairedDraft(partial.repairedSpec, "x")
    expect(repaired?.steps[0]).toMatchObject({ type: "agentic" })
    expect(repaired?.steps[1]?.name).toBe("Write and post the digest")

    const second = await startRecipeRehearsal(uid, { spec: digest })
    if (second.err) throw second.err
    const passed = await settle(second.ok.rehearsalId)
    expect(passed.status).toBe("passed")
    expect(passed.repairedSpec).toBeUndefined()
  })

  it("follows a script, and answers 404 unavailable when switched off", async () => {
    setSimulatorRehearsalScript(["failed"])
    const started = await startRecipeRehearsal(uid, { spec: digest })
    if (started.err) throw started.err
    const failed = await settle(started.ok.rehearsalId)
    expect(failed.status).toBe("failed")
    expect(failed.steps[0]?.status).toBe("failed")

    setSimulatorRehearsalUnavailable(true)
    const off = await startRecipeRehearsal(uid, { spec: digest })
    expect(off.err && isRehearsalUnavailable(off.err)).toBe(true)
  })
})

describe("simulated outcomes and switched-off suggestions", () => {
  it("a workflow-from-chat run of Weekly AI news finishes with nothing", async () => {
    window.history.replaceState(null, "", "/?scenario=workflow-from-chat")
    window.sessionStorage.clear()
    resetSimulatorScenarioCache()
    const list = await listRecipes(uid)
    const news = list.ok?.recipes.find((r) => r.name === "Weekly AI news")
    expect(news?.lastRunOutcome).toBe("empty")
    const run = await runRecipeNow(uid, news!.id, "")
    if (run.err) throw run.err
    vi.setSystemTime(Date.now() + 60_000)
    const done = await getRecipeRun(uid, run.ok.id)
    expect(done.ok?.status).toBe("completed")
    expect(done.ok?.outcome).toBe("empty")
    expect(done.ok?.stepRuns.map((s) => s.status)).toEqual([
      "completed",
      "skipped",
    ])
    expect((await getRecipe(uid, news!.id)).ok?.lastRunOutcome).toBe("empty")
  })

  it("suggestions answer 404 workflow_recommendations_unavailable when off", async () => {
    setSimulatorRecommendationsUnavailable(true)
    const res = await fetchDittoAPI(
      workflowRecommendationsPath(uid),
      WorkflowRecommendationListSchema
    )
    expect(res.err).toBeTruthy()
    expect(
      (await setWorkflowRecommendationStatus(uid, "x", "muted")).err
    ).toBeTruthy()
  })
})

describe("simulated skill import and the docs account", () => {
  it("imports a skill as a guide and says which files were left behind", async () => {
    const res = await importSkill(
      uid,
      [
        "---",
        "name: trip-packing-coach",
        "description: Helps you pack for a trip.",
        "---",
        "",
        "Ask where they are going, then run scripts/weather.py.",
      ].join("\n")
    )
    if (res.err) throw res.err
    expect(res.ok).toMatchObject({
      as: "guide",
      skill: { name: "Trip packing coach" },
      guide: {
        instructions: "Ask where they are going, then run scripts/weather.py.",
      },
      notCarried: [
        "Files the skill refers to were not imported: scripts/weather.py.",
      ],
    })
    expect((await importSkill(uid, "  ")).err).toBeTruthy()
  })

  it("workflows-docs-interactive has a run stopped on its questions and a guide", async () => {
    window.sessionStorage.clear()
    window.history.replaceState(
      null,
      "",
      "/?scenario=workflows-docs-interactive"
    )
    resetSimulatorScenarioCache()
    try {
      const account = "sim-user-docs-interactive"
      const listed = await listRecipes(account)
      if (listed.err) throw listed.err
      expect(
        listed.ok.recipes.find((r) => r.name === "Trip packing coach")
      ).toMatchObject({ runsInChat: true, status: "active" })

      const run = await getRecipeRun(uid, DOCS_REVIEW_RUN_ID)
      if (run.err) throw run.err
      expect(run.ok).toMatchObject({
        recipeId: DOCS_REVIEW_RECIPE_ID,
        status: "awaiting_input",
        trigger: "chat",
      })
      const asked = pendingQuestion(run.ok)
      expect(asked?.form.prompt).toBe(
        "A few quick questions before I write your review."
      )
      expect(
        asked?.form.questions.map((q) => [q.label, q.description, q.required])
      ).toEqual([
        ["What went well this week?", "", false],
        ["What got in the way?", "", false],
        ["How was your energy?", "", true],
        ["What matters most next week?", "", true],
      ])
    } finally {
      window.history.replaceState(null, "", "/")
      window.sessionStorage.clear()
      resetSimulatorScenarioCache()
    }
  })
})
