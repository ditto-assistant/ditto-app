import { describe, expect, it } from "vitest"
import type { Automation } from "@/api/automations"
import type { Recipe } from "@/api/recipes"
import {
  lastRunDecision,
  lastRunFoundNothing,
  needsApproval,
  runStateForAutomation,
  runStateForRecipe,
} from "./workflowRunState"

const auto = (p: Partial<Automation>): Automation =>
  ({
    id: "a1",
    name: "Auto",
    status: "active",
    executionMode: "agentic",
    recipeId: "",
    lastRunStatus: "",
    updatedAt: "2026-07-20T00:00:00Z",
    ...p,
  }) as Automation

const recipe = (p: Partial<Recipe>): Recipe =>
  ({
    id: "r1",
    name: "Recipe",
    status: "active",
    lastRunStatus: "",
    pendingActionsCount: 0,
    updatedAt: "2026-07-20T00:00:00Z",
    steps: [],
    edges: [],
    inputSchema: [],
    ...p,
  }) as Recipe

describe("runStateForAutomation", () => {
  // THE BUG: a recipe-backed automation run is a pure trigger that dispatches
  // the real work and finishes in ~25ms as "completed". Showing that made a run
  // which had actually suspended for approval report "completed in
  // milliseconds with no actions taken".
  it("shows the recipe's status, not the trigger's, for a scheduled workflow", () => {
    const s = runStateForAutomation(
      auto({
        executionMode: "recipe",
        recipeId: "r1",
        lastRunStatus: "completed",
        lastRunAt: "2026-08-28T05:23:57Z",
      }),
      recipe({
        id: "r1",
        lastRunStatus: "awaiting_approval",
        pendingActionsCount: 1,
        lastRunAt: "2026-08-28T05:24:27Z",
      })
    )
    expect(s.status).toBe("awaiting_approval")
    expect(s.pendingActions).toBe(1)
    expect(s.lastRunAt).toBe("2026-08-28T05:24:27Z")
    expect(needsApproval(s)).toBe(true)
  })

  it("keeps its own status for a non-recipe automation, which really does run in that row", () => {
    const s = runStateForAutomation(
      auto({ executionMode: "agentic", lastRunStatus: "completed" })
    )
    expect(s.status).toBe("completed")
    expect(needsApproval(s)).toBe(false)
  })

  it("falls back to the trigger's status when the backing recipe is missing from the list", () => {
    const s = runStateForAutomation(
      auto({
        executionMode: "recipe",
        recipeId: "gone",
        lastRunStatus: "completed",
      })
    )
    expect(s.status).toBe("completed")
  })

  // An older backend sends no recipe run state; blanking the row would be worse
  // than showing the trigger's status.
  it("keeps the trigger's status when the recipe carries no run state yet", () => {
    const s = runStateForAutomation(
      auto({
        executionMode: "recipe",
        recipeId: "r1",
        lastRunStatus: "completed",
      }),
      recipe({ id: "r1", lastRunStatus: "", pendingActionsCount: 0 })
    )
    expect(s.status).toBe("completed")
  })

  // A pending action still blocks the run even if the status line is stale.
  it("reports pending actions from the recipe even when its status is absent", () => {
    const s = runStateForAutomation(
      auto({
        executionMode: "recipe",
        recipeId: "r1",
        lastRunStatus: "completed",
      }),
      recipe({ id: "r1", lastRunStatus: "", pendingActionsCount: 2 })
    )
    expect(s.pendingActions).toBe(2)
    expect(needsApproval(s)).toBe(true)
  })
})

describe("runStateForRecipe", () => {
  it("surfaces a standalone recipe's parked state", () => {
    const s = runStateForRecipe(
      recipe({ lastRunStatus: "awaiting_approval", pendingActionsCount: 3 })
    )
    expect(s.status).toBe("awaiting_approval")
    expect(needsApproval(s)).toBe(true)
  })

  it("is quiet for an idle recipe", () => {
    expect(needsApproval(runStateForRecipe(recipe({})))).toBe(false)
  })
})

describe("needsApproval", () => {
  // Either signal alone is enough: the count can lag the status and vice versa.
  it("triggers on the status alone", () => {
    expect(
      needsApproval({
        status: "awaiting_approval",
        lastRunAt: null,
        pendingActions: 0,
        outcome: null,
      })
    ).toBe(true)
  })

  it("triggers on a pending count alone", () => {
    expect(
      needsApproval({
        status: "running",
        lastRunAt: null,
        pendingActions: 1,
        outcome: null,
      })
    ).toBe(true)
  })
})

describe("lastRunFoundNothing", () => {
  it("is a completed run whose outcome is empty, and nothing else", () => {
    const state = (status: string, outcome: "ok" | "empty" | null) => ({
      status,
      lastRunAt: null,
      pendingActions: 0,
      outcome,
    })
    expect(lastRunFoundNothing(state("completed", "empty"))).toBe(true)
    expect(lastRunFoundNothing(state("completed", "ok"))).toBe(false)
    // An older backend sends no outcome: no claim either way.
    expect(lastRunFoundNothing(state("completed", null))).toBe(false)
    expect(lastRunFoundNothing(state("failed", "empty"))).toBe(false)
  })

  it("reads the recipe's lastRunOutcome through both row kinds", () => {
    const r = recipe({ lastRunStatus: "completed", lastRunOutcome: "empty" })
    expect(lastRunFoundNothing(runStateForRecipe(r))).toBe(true)
  })
})

// A last run whose decision step is why it shows nothing is worded by what the
// decision did, not as "found nothing" (DITTO-3804).
describe("lastRunDecision", () => {
  it("reads the recipe's lastRunOutcomeReason through both row kinds", () => {
    const unusable = recipe({
      lastRunStatus: "completed",
      lastRunOutcome: "empty",
      lastRunOutcomeReason: "decision_unusable",
    })
    expect(lastRunDecision(runStateForRecipe(unusable))).toBe("unusable")
    expect(lastRunFoundNothing(runStateForRecipe(unusable))).toBe(false)
    const quiet = recipe({
      lastRunStatus: "completed",
      lastRunOutcome: "empty",
      lastRunOutcomeReason: "decision_no_action",
    })
    const scheduled = runStateForAutomation(
      auto({ executionMode: "recipe", recipeId: "r1" }),
      quiet
    )
    expect(lastRunDecision(scheduled)).toBe("no_action")
    expect(lastRunFoundNothing(scheduled)).toBe(false)
  })

  it("leaves found nothing alone without a decision reason", () => {
    const r = recipe({
      lastRunStatus: "completed",
      lastRunOutcome: "empty",
      lastRunOutcomeReason: "final_step_skipped",
    })
    expect(lastRunDecision(runStateForRecipe(r))).toBeNull()
    expect(lastRunFoundNothing(runStateForRecipe(r))).toBe(true)
  })
})
