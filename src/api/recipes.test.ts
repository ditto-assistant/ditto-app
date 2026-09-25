import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  listPendingRecipeActions,
  PendingRecipeActionsResponseSchema,
  RecipeRunSchema,
  RecipeSchema,
  runRecipeNow,
} from "./recipes"

const mockFetchDittoAPI = vi.fn()
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => mockFetchDittoAPI(...args),
}))

describe("runRecipeNow", () => {
  beforeEach(() => mockFetchDittoAPI.mockReset())

  it("pins a company run to the proposal graph", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })
    await runRecipeNow("member", "recipe-1", "app_company_owner", {
      topic: "launch",
    })

    expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
    expect(mockFetchDittoAPI.mock.calls[0][0]).toBe(
      "/api/v2/users/member/recipes/recipe-1/run-now?kg=app_company_owner"
    )
    expect(mockFetchDittoAPI.mock.calls[0][2]).toEqual({
      method: "POST",
      body: { inputs: { topic: "launch" } },
    })
  })

  it("sends the explicit empty sentinel for Personal Main", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })
    await runRecipeNow("member", "recipe-1", "")
    expect(mockFetchDittoAPI.mock.calls[0][0]).toBe(
      "/api/v2/users/member/recipes/recipe-1/run-now?kg="
    )
  })
})

describe("RecipeRunSchema", () => {
  it("preserves canonical company scope and safely defaults legacy runs", () => {
    const base = {
      id: "run-1",
      recipeId: "recipe-1",
      userId: "member",
      status: "pending" as const,
      trigger: "manual" as const,
      createdAt: "2026-07-21T00:00:00Z",
    }
    expect(
      RecipeRunSchema.parse({ ...base, kgId: "app_company_owner" }).kgId
    ).toBe("app_company_owner")
    expect(RecipeRunSchema.parse(base).kgId).toBe("")
  })
})

describe("listPendingRecipeActions", () => {
  beforeEach(() => mockFetchDittoAPI.mockReset())

  it("asks for the approvals inbox scoped to Personal Main", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: { actions: [] } })
    await listPendingRecipeActions("u1", "")

    expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
    expect(mockFetchDittoAPI.mock.calls[0][0]).toBe(
      "/api/v2/users/u1/recipe-actions?kg="
    )
  })
})

// A backend that predates the run-state fields must still parse. Defaulting to
// a hard failure here would blank the whole workflows list.
describe("schema tolerance for older backends", () => {
  it("parses a recipe with no run state", () => {
    const r = RecipeSchema.parse({
      id: "r1",
      userId: "u1",
      name: "Old",
      enabled: true,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    })
    expect(r.pendingActionsCount).toBe(0)
    expect(r.lastRunStatus ?? "").toBe("")
  })

  it("parses a run with no events", () => {
    const run = RecipeRunSchema.parse({
      id: "run1",
      recipeId: "r1",
      userId: "u1",
      status: "completed",
      trigger: "manual",
      createdAt: "2026-01-01T00:00:00Z",
    })
    expect(run.events).toEqual([])
  })

  it("keeps a parked action's tool call id when present", () => {
    const run = RecipeRunSchema.parse({
      id: "run1",
      recipeId: "r1",
      userId: "u1",
      status: "awaiting_approval",
      trigger: "scheduled",
      createdAt: "2026-01-01T00:00:00Z",
      actions: [
        {
          id: "act1",
          stepRunId: "sr1",
          recipeRunId: "run1",
          userId: "u1",
          toolName: "read_links",
          toolCallId: "call_abc",
          status: "pending",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ],
    })
    expect(run.actions[0].toolCallId).toBe("call_abc")
  })
})

describe("approvals inbox rows", () => {
  // Without recipeId a row can only say "one of your workflows is blocked": the
  // workflows surface reads a run id as an AUTOMATION run unless ?r= comes with
  // it, so the row cannot open the thing it is telling you about.
  it("carries the recipe so a row can open the blocked run", () => {
    const parsed = PendingRecipeActionsResponseSchema.parse({
      actions: [
        {
          id: "act1",
          stepRunId: "sr1",
          recipeRunId: "run1",
          recipeId: "rec1",
          userId: "u1",
          toolName: "read_links",
          status: "pending",
          createdAt: "2026-08-28T05:24:27Z",
        },
      ],
    })
    expect(parsed.actions[0].recipeId).toBe("rec1")
    expect(parsed.actions[0].recipeRunId).toBe("run1")
  })

  // An older backend omits it; the row must still render rather than the whole
  // inbox failing to parse.
  it("still parses a row from a backend that omits the recipe", () => {
    const parsed = PendingRecipeActionsResponseSchema.parse({
      actions: [
        {
          id: "act1",
          stepRunId: "sr1",
          recipeRunId: "run1",
          userId: "u1",
          toolName: "read_links",
          status: "pending",
          createdAt: "2026-08-28T05:24:27Z",
        },
      ],
    })
    expect(parsed.actions[0].recipeId).toBe("")
  })

  it("treats a null actions list as empty", () => {
    expect(
      PendingRecipeActionsResponseSchema.parse({ actions: null }).actions
    ).toEqual([])
  })
})
