import { beforeEach, describe, expect, it, vi } from "vitest"

const mockFetchDittoAPI = vi.hoisted(() => vi.fn())
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPI: mockFetchDittoAPI }))

import { RecipeThreadSynthesisSchema } from "./recipes"
import {
  draftWorkflowFromRecommendation,
  setWorkflowRecommendationStatus,
  WorkflowRecommendationListSchema,
  WorkflowRecommendationSchema,
  workflowRecommendationsPath,
} from "./workflowRecommendations"

const wire = {
  id: "rec-1",
  title: "Weekly PR digest",
  summary: "Summarises merged PRs.",
  why: "Every Monday you ask what merged.",
  confidence: 0.92,
  cadence: { kind: "weekly", note: "Mondays" },
  suggestedSchedule: {
    runMode: "recurring",
    cron: "0 9 * * 1",
    timezone: "Europe/London",
    note: "Mondays at 9:00",
  },
  occurrences: [
    {
      pairId: "p2",
      sessionId: "s2",
      title: "What merged",
      at: "2026-09-28T09:00:00Z",
      sourceKind: "chat",
    },
    {
      pairId: "p1",
      sessionId: "s1",
      title: "PR digest",
      at: "2026-09-21T09:00:00Z",
      sourceKind: "imported",
    },
  ],
  status: "open",
}

describe("WorkflowRecommendationSchema", () => {
  it("reads the §10.4 shape", () => {
    const parsed = WorkflowRecommendationSchema.parse(wire)
    expect(parsed.cadence).toEqual({ kind: "weekly", note: "Mondays" })
    expect(parsed.suggestedSchedule?.cron).toBe("0 9 * * 1")
    expect(parsed.occurrences.map((o) => o.sourceKind)).toEqual([
      "chat",
      "imported",
    ])
  })

  it("tolerates missing optional parts", () => {
    const parsed = WorkflowRecommendationSchema.parse({
      id: "rec-2",
      title: "Investor update",
      confidence: 0.7,
      status: "open",
      cadence: null,
      occurrences: null,
      suggestedSchedule: null,
    })
    expect(parsed).toMatchObject({
      summary: "",
      why: "",
      cadence: { kind: "irregular", note: "" },
      suggestedSchedule: undefined,
      occurrences: [],
    })
  })

  it("reads an unknown cadence as irregular and drops a bad schedule", () => {
    const parsed = WorkflowRecommendationSchema.parse({
      ...wire,
      cadence: { kind: "fortnightly", note: "" },
      suggestedSchedule: { runMode: "once" },
    })
    expect(parsed.cadence.kind).toBe("irregular")
    expect(parsed.suggestedSchedule).toBeUndefined()
  })

  it("drops a malformed occurrence, not the suggestion", () => {
    const parsed = WorkflowRecommendationSchema.parse({
      ...wire,
      occurrences: [{ pairId: "x" }, ...wire.occurrences],
    })
    expect(parsed.occurrences).toHaveLength(2)
  })

  it("treats a document occurrence's missing chat as no chat", () => {
    const parsed = WorkflowRecommendationSchema.parse({
      ...wire,
      occurrences: [
        {
          pairId: "d1",
          title: "Notes",
          at: "2026-09-01T00:00:00Z",
          sourceKind: "document",
        },
      ],
    })
    expect(parsed.occurrences[0].sessionId).toBe("")
  })
})

describe("WorkflowRecommendationListSchema", () => {
  it("keeps open, well-formed suggestions in order", () => {
    const parsed = WorkflowRecommendationListSchema.parse({
      recommendations: [
        wire,
        { ...wire, id: "rec-dismissed", status: "dismissed" },
        { id: "broken" },
        { ...wire, id: "rec-3" },
      ],
    })
    expect(parsed.recommendations.map((r) => r.id)).toEqual(["rec-1", "rec-3"])
  })

  it("reads a null list as empty", () => {
    expect(
      WorkflowRecommendationListSchema.parse({ recommendations: null })
        .recommendations
    ).toEqual([])
  })
})

describe("recommendation requests", () => {
  beforeEach(() => mockFetchDittoAPI.mockReset().mockResolvedValue({ ok: {} }))

  it("lists at the user's path", () => {
    expect(workflowRecommendationsPath("user 1")).toBe(
      "/api/v2/users/user%201/workflow-recommendations"
    )
  })

  it("records an answer", async () => {
    await setWorkflowRecommendationStatus("u", "rec/1", "dismissed")
    const [url, , init] = mockFetchDittoAPI.mock.calls[0]
    expect(url).toBe("/api/v2/users/u/workflow-recommendations/rec%2F1/status")
    expect(init).toEqual({ method: "POST", body: { status: "dismissed" } })
  })

  it("drafts with the synthesize-from-thread body", async () => {
    await draftWorkflowFromRecommendation("u", "rec-1")
    const [url, schema, init] = mockFetchDittoAPI.mock.calls[0]
    expect(url).toBe("/api/v2/users/u/workflow-recommendations/rec-1/draft")
    expect(schema).toBe(RecipeThreadSynthesisSchema)
    expect(init).toEqual({ method: "POST", body: {} })
  })

  it("says when a draft was started from the starter prompt, and can be given up on", async () => {
    const abort = new AbortController()
    await draftWorkflowFromRecommendation("u", "rec-1", {
      entry: "starter",
      signal: abort.signal,
    })
    const init = mockFetchDittoAPI.mock.calls[0][2]
    expect(init.body).toEqual({ entry: "starter" })
    expect(init.signal).toBe(abort.signal)
  })
})
