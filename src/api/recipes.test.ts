import { beforeEach, describe, expect, it, vi } from "vitest"
import { RecipeWriteSpecSchema } from "./recipeSpecSchema"
import {
  ChatCardStatusReadSchema,
  decideWorkflowAuthoring,
  decisionOutcome,
  FAILURE_OUTPUT_FORMAT,
  listPendingRecipeActions,
  listRecipes,
  PendingRecipeActionsResponseSchema,
  RecipeRunSchema,
  RecipeSchema,
  RecipeThreadSynthesisSchema,
  runRecipeNow,
  setRecipeArchived,
  synthesizeRecipeFromThread,
  WorkflowAuthoringDecisionSchema,
} from "./recipes"

describe("workflow card decisions", () => {
  it("accepts a durable in-progress decision", () => {
    expect(ChatCardStatusReadSchema.parse({ status: "applying" }).status).toBe(
      "applying"
    )
  })
  it("accepts an authoritative superseded decision", () => {
    expect(
      ChatCardStatusReadSchema.parse({ status: "superseded" }).status
    ).toBe("superseded")
  })
  it("rejects an applied receipt without a saved workflow identity", () => {
    expect(
      WorkflowAuthoringDecisionSchema.safeParse({
        status: "applied",
        accepted: true,
      }).success
    ).toBe(false)
  })
})

const mockFetchDittoAPI = vi.fn()
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => mockFetchDittoAPI(...args),
}))

describe("decideWorkflowAuthoring", () => {
  beforeEach(() => mockFetchDittoAPI.mockReset())

  it("sends one operation decision without a legacy workflow write", async () => {
    mockFetchDittoAPI.mockResolvedValue({
      ok: { status: "applied", accepted: true, recipeId: "recipe-1" },
    })
    await decideWorkflowAuthoring("u1", "operation-1", { choice: "apply" })
    expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
    expect(mockFetchDittoAPI.mock.calls[0][0]).toBe(
      "/api/v2/users/u1/workflow-authoring/operation-1/decision"
    )
    expect(mockFetchDittoAPI.mock.calls[0][2]).toEqual({
      method: "POST",
      body: { choice: "apply" },
    })
  })
})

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
    expect(RecipeRunSchema.parse({ ...base, trigger: "repeat" }).trigger).toBe(
      "repeat"
    )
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

describe("synthesizeRecipeFromThread", () => {
  beforeEach(() => mockFetchDittoAPI.mockReset())

  it("drafts from the turn it was asked on", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })
    await synthesizeRecipeFromThread("user 1", {
      sessionId: "main",
      anchorPairId: "pair-9",
    })
    expect(mockFetchDittoAPI).toHaveBeenCalledOnce()
    const [url, schema, init] = mockFetchDittoAPI.mock.calls[0]
    expect(url).toBe("/api/v2/users/user%201/recipes/synthesize-from-thread")
    expect(schema).toBe(RecipeThreadSynthesisSchema)
    // Unset fields are left out so the backend chooses the span.
    expect(init).toEqual({
      method: "POST",
      body: {
        sessionId: "main",
        pairIds: undefined,
        anchorPairId: "pair-9",
        request: undefined,
        model: undefined,
      },
    })
  })

  it("sends explicit turns and an extra request when given", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })
    await synthesizeRecipeFromThread("u", {
      sessionId: "s-1",
      pairIds: ["p1", "p2"],
      request: "  and email me  ",
      model: "m",
    })
    expect(mockFetchDittoAPI.mock.calls[0][2].body).toEqual({
      sessionId: "s-1",
      pairIds: ["p1", "p2"],
      anchorPairId: undefined,
      request: "and email me",
      model: "m",
    })
  })
})

describe("synthesizeRecipeFromThread wholeChat", () => {
  beforeEach(() => mockFetchDittoAPI.mockReset())

  it("asks for the whole chat when making a workflow from a chat", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })
    await synthesizeRecipeFromThread("u", {
      sessionId: "imported-1",
      wholeChat: true,
    })
    expect(mockFetchDittoAPI.mock.calls[0][2].body).toMatchObject({
      sessionId: "imported-1",
      wholeChat: true,
    })
  })

  it("leaves wholeChat out for a turn", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })
    await synthesizeRecipeFromThread("u", { sessionId: "s", anchorPairId: "p" })
    expect(mockFetchDittoAPI.mock.calls[0][2].body.wholeChat).toBeUndefined()
  })
})

describe("RecipeThreadSynthesisSchema", () => {
  it("reads the synthesis plus its source, defaulting toolsNotInTrace", () => {
    const parsed = RecipeThreadSynthesisSchema.parse({
      name: "Digest",
      steps: [{ name: "A", kind: "agentic", goal: "Do it" }],
      issues: null,
      source: { sessionId: "main", pairIds: ["p1"] },
    })
    expect(parsed.source).toEqual({ sessionId: "main", pairIds: ["p1"] })
    expect(parsed.toolsNotInTrace).toEqual([])
    expect(parsed.steps[0].kind).toBe("agentic")
  })
})

describe("RecipeSchema source", () => {
  it("keeps the chat a workflow was saved from, and tolerates its absence", () => {
    const base = {
      id: "r1",
      userId: "u",
      name: "W",
      enabled: true,
      createdAt: "2026-09-30T00:00:00Z",
      updatedAt: "2026-09-30T00:00:00Z",
    }
    const linked = RecipeSchema.parse({
      ...base,
      sourceSessionId: "main",
      sourcePairIds: ["p1", "p2"],
    })
    expect(linked.sourceSessionId).toBe("main")
    expect(linked.sourcePairIds).toEqual(["p1", "p2"])
    expect(RecipeSchema.parse(base).sourceSessionId).toBeUndefined()
  })
})

describe("the review's contract additions", () => {
  beforeEach(() => mockFetchDittoAPI.mockReset())

  it("says where a draft was started, and can be given up on", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: undefined })
    const abort = new AbortController()
    await synthesizeRecipeFromThread(
      "u",
      { sessionId: "s-1", wholeChat: true, entry: "chat_menu" },
      abort.signal
    )
    const init = mockFetchDittoAPI.mock.calls[0][2]
    expect(init.body).toMatchObject({ wholeChat: true, entry: "chat_menu" })
    expect(init.signal).toBe(abort.signal)
  })

  it("reads a run's first-run check, and ignores one it can't read", () => {
    const base = {
      id: "run-1",
      recipeId: "recipe-1",
      userId: "u",
      status: "completed",
      trigger: "manual",
      currentStep: 0,
      createdAt: "2026-09-30T00:00:00Z",
    }
    expect(
      RecipeRunSchema.parse({
        ...base,
        firstRunCheck: {
          verdict: "partial",
          summary: "Only found 1 of 4 providers",
        },
      }).firstRunCheck
    ).toEqual({ verdict: "partial", summary: "Only found 1 of 4 providers" })
    // Absent on every run but a chat workflow's first.
    expect(RecipeRunSchema.parse(base).firstRunCheck).toBeNull()
    // A verdict the app doesn't know never rejects the run.
    expect(
      RecipeRunSchema.parse({
        ...base,
        firstRunCheck: { verdict: "unsure", summary: "?" },
      }).firstRunCheck
    ).toBeNull()
  })
})

describe("why a run failed", () => {
  const REASON =
    "Ditto finished the work but couldn't format the result. Run it again."
  const failedRun = (over: Record<string, unknown>) => ({
    id: "run1",
    recipeId: "r1",
    userId: "u1",
    status: "failed",
    trigger: "manual",
    createdAt: "2026-10-01T00:00:00Z",
    errorMessage:
      "step 0 (Research) failed: output_format: the answer was not JSON",
    ...over,
  })

  it("reads the code and the plain reason on the run and on its step", () => {
    const run = RecipeRunSchema.parse(
      failedRun({
        failureCode: "output_format",
        failureReason: REASON,
        stepRuns: [
          {
            id: "sr1",
            recipeRunId: "run1",
            position: 0,
            name: "Research",
            kind: "agentic",
            status: "failed",
            errorMessage: "output_format: the answer was not JSON",
            failureCode: "output_format",
            failureReason: REASON,
            createdAt: "2026-10-01T00:00:00Z",
          },
        ],
      })
    )
    expect(run.failureCode).toBe(FAILURE_OUTPUT_FORMAT)
    expect(run.failureReason).toBe(REASON)
    expect(run.stepRuns[0].failureCode).toBe("output_format")
    expect(run.stepRuns[0].failureReason).toBe(REASON)
    // The technical text is kept apart from it.
    expect(run.errorMessage).toContain("not JSON")
  })

  it("has neither for any other failure, and survives a malformed one", () => {
    const plain = RecipeRunSchema.parse(failedRun({}))
    expect(plain.failureCode).toBeUndefined()
    expect(plain.failureReason).toBeUndefined()
    const odd = RecipeRunSchema.parse(
      failedRun({ failureCode: 7, failureReason: null })
    )
    expect(odd.status).toBe("failed")
    expect(odd.failureCode).toBeUndefined()
    expect(odd.failureReason).toBeUndefined()
  })
})

describe("a step that finishes with suggested next steps", () => {
  const stored = (step: Record<string, unknown>) =>
    RecipeSchema.parse({
      id: "r1",
      userId: "u1",
      name: "Pricing comparison",
      enabled: true,
      createdAt: "2026-10-01T00:00:00Z",
      updatedAt: "2026-10-01T00:00:00Z",
      steps: [
        {
          id: "s1",
          recipeId: "r1",
          position: 0,
          name: "Research and compare pricing",
          kind: "agentic",
          goal: "Compare what each service charges.",
          allowedTools: null,
          autoApproveTools: null,
          createdAt: "2026-10-01T00:00:00Z",
          updatedAt: "2026-10-01T00:00:00Z",
          ...step,
        },
      ],
    }).steps[0]

  it("comes back as authored: the goal as written, the flag, no schema", () => {
    const step = stored({ suggestNextSteps: true })
    expect(step.suggestNextSteps).toBe(true)
    expect(step.goal).toBe("Compare what each service charges.")
    expect(step.outputSchema).toBeUndefined()
  })

  it("is absent when off, or from a backend that predates the field", () => {
    expect(stored({}).suggestNextSteps).toBeUndefined()
    expect(stored({ suggestNextSteps: "yes" }).suggestNextSteps).toBeUndefined()
  })

  it("survives a card's or a template's spec, which strips unknown keys", () => {
    const spec = RecipeWriteSpecSchema.parse({
      name: "Morning news",
      steps: [
        {
          name: "Draft the digest",
          kind: "agentic",
          goal: "Write the digest.",
          suggestNextSteps: true,
        },
        { name: "Collect", kind: "script", script: "return 1" },
      ],
    })
    expect(spec.steps[0].suggestNextSteps).toBe(true)
    expect(spec.steps[1].suggestNextSteps).toBeUndefined()
  })
})

// Decision steps (DITTO-3804): a workflow that has one must load, and the
// fields that say what a decision did are optional so an older backend, or a
// run finished before they were recorded, still parses.
describe("decision steps and outcomes", () => {
  const base = {
    id: "r1",
    userId: "u1",
    name: "Triage",
    enabled: true,
    createdAt: "2026-12-11T00:00:00Z",
    updatedAt: "2026-12-11T00:00:00Z",
  }

  it("loads a workflow with a decision step, its warnings and last run", () => {
    const r = RecipeSchema.parse({
      ...base,
      lastRunStatus: "completed",
      lastRunOutcome: "empty",
      lastRunOutcomeReason: "decision_no_action",
      steps: [
        {
          id: "s1",
          recipeId: "r1",
          position: 0,
          name: "Is it worth acting on?",
          kind: "decision",
          goal: "Is this report worth acting on?",
          outputKey: "triage",
          outputSchema: {
            type: "object",
            properties: { worth_acting: { type: "boolean" } },
            required: ["worth_acting"],
          },
          allowedTools: null,
          autoApproveTools: null,
          createdAt: "2026-12-11T00:00:00Z",
          updatedAt: "2026-12-11T00:00:00Z",
        },
      ],
      warnings: [
        {
          kind: "decision_event_auto_approve",
          step: 1,
          stepId: "s1",
          stepName: "Is it worth acting on?",
          message: "A path it can choose sends email without asking.",
          tools: ["send_email"],
        },
      ],
    })
    expect(r.steps[0].kind).toBe("decision")
    expect(r.lastRunOutcomeReason).toBe("decision_no_action")
    expect(r.warnings?.[0].tools).toEqual(["send_email"])
  })

  it("parses a workflow and a run without the new fields", () => {
    const r = RecipeSchema.parse(base)
    expect(r.warnings ?? []).toEqual([])
    expect(r.lastRunOutcomeReason ?? null).toBeNull()
    const run = RecipeRunSchema.parse({
      id: "run1",
      recipeId: "r1",
      userId: "u1",
      status: "completed",
      trigger: "manual",
      createdAt: "2026-12-11T00:00:00Z",
    })
    expect(run.outcomeReason ?? null).toBeNull()
    expect(decisionOutcome(run)).toBeNull()
  })

  it("tells no usable decision from a decision that nothing needed doing", () => {
    const done = (outcomeReason: string, outcome: "ok" | "empty" = "empty") =>
      decisionOutcome({ status: "completed", outcome, outcomeReason })
    expect(done("decision_unusable")).toBe("unusable")
    expect(done("decision_no_action")).toBe("no_action")
    // Any other reason is not about a decision.
    expect(done("empty_output")).toBeNull()
    // A run with a result is not explained by its decision.
    expect(done("decision_unusable", "ok")).toBeNull()
    expect(
      decisionOutcome({
        status: "running",
        outcome: "empty",
        outcomeReason: "decision_unusable",
      })
    ).toBeNull()
  })

  it("drops a malformed warning but keeps the valid ones", () => {
    const r = RecipeSchema.parse({
      ...base,
      warnings: [
        { kind: "decision_event_auto_approve", step: 1, message: "Steerable." },
        { kind: "decision_event_auto_approve", step: "one" },
      ],
    })
    expect(r.warnings?.map((w) => w.message)).toEqual(["Steerable."])
  })

  it("reads a malformed reason or warning list as absent", () => {
    const r = RecipeSchema.parse({
      ...base,
      lastRunOutcomeReason: 42,
      warnings: "not a list",
    })
    expect(r.lastRunOutcomeReason ?? null).toBeNull()
    expect(r.warnings ?? []).toEqual([])
  })

  it("accepts a decision step in a proposal card's spec", () => {
    const spec = RecipeWriteSpecSchema.parse({
      name: "Triage",
      steps: [
        {
          name: "Decide",
          kind: "decision",
          goal: "Worth acting on?",
          outputKey: "triage",
        },
      ],
    })
    expect(spec.steps[0].kind).toBe("decision")
  })
})

describe("workflow archiving", () => {
  beforeEach(() => mockFetchDittoAPI.mockReset())

  const baseRecipe = {
    id: "r1",
    userId: "u1",
    name: "Weekly digest",
    enabled: true,
    createdAt: "2026-12-10T00:00:00Z",
    updatedAt: "2026-12-10T00:00:00Z",
  }

  it("parses archivedAt when present and omits it when active", () => {
    const active = RecipeSchema.parse(baseRecipe)
    expect(active.archivedAt).toBeUndefined()

    const archived = RecipeSchema.parse({
      ...baseRecipe,
      enabled: false,
      archivedAt: "2026-12-14T12:00:00Z",
    })
    expect(archived.archivedAt).toBe("2026-12-14T12:00:00Z")
  })

  it("passes include_archived=true to listRecipes only when requested", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: { recipes: [] } })

    await listRecipes("u1")
    expect(mockFetchDittoAPI.mock.calls[0][0]).toBe("/api/v2/users/u1/recipes")

    await listRecipes("u1", "", { includeArchived: true })
    expect(mockFetchDittoAPI.mock.calls[1][0]).toBe(
      "/api/v2/users/u1/recipes?include_archived=true"
    )

    await listRecipes("u1", "app_company_u1", { includeArchived: true })
    expect(mockFetchDittoAPI.mock.calls[2][0]).toBe(
      "/api/v2/users/u1/recipes?kg=app_company_u1&include_archived=true"
    )
  })

  it("posts archive and restore requests to /recipes/:id/archive", async () => {
    const archivedResponse = RecipeSchema.parse({
      ...baseRecipe,
      enabled: false,
      archivedAt: "2026-12-14T12:00:00Z",
    })
    mockFetchDittoAPI.mockResolvedValueOnce({ ok: archivedResponse })

    const archived = await setRecipeArchived("user 1", "recipe/1", true)
    expect(archived.ok?.archivedAt).toBe("2026-12-14T12:00:00Z")
    expect(mockFetchDittoAPI.mock.calls[0][0]).toBe(
      "/api/v2/users/user%201/recipes/recipe%2F1/archive"
    )
    expect(mockFetchDittoAPI.mock.calls[0][1]).toBe(RecipeSchema)
    expect(mockFetchDittoAPI.mock.calls[0][2]).toEqual({
      method: "POST",
      body: { archived: true },
    })

    const restoredResponse = RecipeSchema.parse(baseRecipe)
    mockFetchDittoAPI.mockResolvedValueOnce({ ok: restoredResponse })

    const restored = await setRecipeArchived("user 1", "recipe/1", false)
    expect(restored.ok?.archivedAt).toBeUndefined()
    expect(mockFetchDittoAPI.mock.calls[1][2]).toEqual({
      method: "POST",
      body: { archived: false },
    })
  })
})
