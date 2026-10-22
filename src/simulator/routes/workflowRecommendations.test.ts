import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// The real API modules against the simulator dispatchers, as the simulator
// build aliases them, so every reply goes through the schema the app parses.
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

import { synthesizeRecipeFromThread } from "@/api/recipes"
import {
  draftWorkflowFromRecommendation,
  setWorkflowRecommendationStatus,
  WorkflowRecommendationListSchema,
  workflowRecommendationsPath,
} from "@/api/workflowRecommendations"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import {
  simulatorConversationsBySession,
  simulatorSessions,
} from "../mockChatState"
import * as simulatorFetchDittoAPI from "../mockFetchDittoAPI"
import {
  INVESTOR_UPDATE_RECOMMENDATION_ID as INVESTOR,
  PR_DIGEST_RECOMMENDATION_ID as DIGEST,
  resetSimulatorRecommendations,
  seedWorkflowRecommendationsScenario,
} from "../scenarios/workflowRecommendations"
import { SIMULATOR_USER_ID as uid } from "../simulatorConfig"
import { resetSimulatorScenarioCache } from "../simulatorScenario"

Object.assign(sim.api, simulatorFetchDittoAPI)

const setScenario = (scenario: string) => {
  window.history.replaceState(
    null,
    "",
    scenario ? `/?scenario=${scenario}` : "/"
  )
  window.sessionStorage.clear()
  resetSimulatorScenarioCache()
}

const list = () =>
  fetchDittoAPIOrThrow(
    workflowRecommendationsPath(uid),
    WorkflowRecommendationListSchema
  )

beforeEach(() => {
  setScenario("workflow-recommendations")
  resetSimulatorRecommendations()
  seedWorkflowRecommendationsScenario()
})
afterEach(() => setScenario(""))

describe("workflow-recommendations simulator scenario", () => {
  it("lists two open suggestions, best first, one found in imported chats", async () => {
    const { recommendations } = await list()
    expect(recommendations.map((r) => r.id)).toEqual([DIGEST, INVESTOR])
    const [digest, investor] = recommendations
    expect(digest.confidence).toBeGreaterThanOrEqual(0.85)
    expect(investor.confidence).toBeLessThan(0.85)
    expect(digest.cadence).toEqual({ kind: "weekly", note: "Mondays" })
    expect(digest.occurrences).toHaveLength(4)
    expect(investor.occurrences.map((o) => o.sourceKind)).toEqual([
      "chat",
      "imported",
      "imported",
    ])
    // Every occurrence is a real chat "See chats" can open.
    for (const o of [...digest.occurrences, ...investor.occurrences])
      expect(simulatorSessions.some((s) => s.id === o.sessionId)).toBe(true)
    expect(
      simulatorSessions.find((s) => s.id === investor.occurrences[1].sessionId)
        ?.metadata?.source
    ).toBe("import:chatgpt:conversation")
  })

  it("lists nothing outside the scenario", async () => {
    setScenario("")
    expect((await list()).recommendations).toEqual([])
  })

  it("remembers answers: a dismissed suggestion stays gone", async () => {
    const res = await setWorkflowRecommendationStatus(
      uid,
      INVESTOR,
      "dismissed"
    )
    expect(res.err).toBeUndefined()
    expect((await list()).recommendations.map((r) => r.id)).toEqual([DIGEST])
    // An answered one keeps its first answer.
    const again = await setWorkflowRecommendationStatus(
      uid,
      INVESTOR,
      "accepted"
    )
    expect(again.ok).toEqual({ id: INVESTOR, status: "dismissed" })
    expect(
      (await setWorkflowRecommendationStatus(uid, "nope", "dismissed")).err
    ).toBeDefined()
  })

  it("drafts each suggestion with a schedule and its source", async () => {
    const digest = await draftWorkflowFromRecommendation(uid, DIGEST)
    if (digest.err) throw digest.err
    expect(digest.ok.steps.length).toBe(3)
    expect(digest.ok.suggestedSchedule?.cron).toBe("0 9 * * 1")
    expect(digest.ok.source.sessionId).toBe("sim-rec-digest-1")

    const investor = await draftWorkflowFromRecommendation(uid, INVESTOR)
    if (investor.err) throw investor.err
    expect(investor.ok.name).toBe("Monthly investor update")
    expect(investor.ok.suggestedSchedule?.cron).toBe("0 9 1 * *")
  })

  it("makes a workflow from a whole imported chat that used no tools", async () => {
    const res = await synthesizeRecipeFromThread(uid, {
      sessionId: "sim-rec-investor-2",
      wholeChat: true,
    })
    if (res.err) throw res.err
    expect(res.ok.name).toBe("Monthly investor update")
    expect(res.ok.source).toEqual({
      sessionId: "sim-rec-investor-2",
      pairIds: ["sim-rec-investor-2-pair"],
    })
  })

  it("drafts any chat from its text, tools or not", async () => {
    const [sessionId, pairs] = [...simulatorConversationsBySession].find(
      ([id, turns]) => !id.startsWith("sim-rec-") && turns.length > 0
    )!
    const res = await synthesizeRecipeFromThread(uid, {
      sessionId,
      wholeChat: true,
    })
    if (res.err) throw res.err
    expect(res.ok.steps.length).toBeGreaterThan(0)
    expect(res.ok.source).toEqual({
      sessionId,
      pairIds: pairs.map((p) => p.id),
    })
  })
})
