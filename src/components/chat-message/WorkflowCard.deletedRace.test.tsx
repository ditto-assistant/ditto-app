import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush, Loading } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ChatSocketEvent } from "@/api/chatSocket"
import type { InputParam } from "@/api/recipes"
import { useDeleteRecipe } from "@/hooks/useRecipes"
import {
  applyChatCardRealtimeEvent,
  CHAT_CARD_UPDATED_EVENT,
  chatCardStateKey,
  clearHydratedChatCardStates,
  hydrateChatCardStates,
} from "@/lib/chatCardState"
import { __resetDeletedRecipes, isRecipeDeleted } from "@/lib/deletedRecipes"
import { DittoHTTPError } from "@/types/errors"
import {
  __resetSupersededProposals,
  RecipeApprovalCard,
} from "./RecipeApprovalCard"
import { RecipeApprovalProposalSchema } from "./recipeApprovalCardProtocol"
import { WorkflowCard } from "./WorkflowCard"
import { WorkflowCardSchema } from "./workflowCardProtocol"

const api = vi.hoisted(() => ({
  fetchDittoAPI: vi.fn(),
  fetchDittoAPIOrThrow: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => api.fetchDittoAPI(...args),
  fetchDittoAPIOrThrow: (...args: unknown[]) =>
    api.fetchDittoAPIOrThrow(...args),
}))

vi.mock("@/hooks/useChatAgents", async (original) => ({
  ...(await original<typeof import("@/hooks/useChatAgents")>()),
  useChatAgents: () => ({ isSuccess: true, data: { agents: [] } }),
}))

vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: { children: string }) => <div>{props.children}</div>,
}))

const OP_ID = "7fa8acdd-cd46-4352-bb87-a06587a6267f"
const CARD_ID = `workflow-authoring:${OP_ID}`
const STATUS_PATH = `/api/v2/users/u1/chat-cards/${encodeURIComponent(CARD_ID)}/status`
const DECISION_PATH = `/api/v2/users/u1/workflow-authoring/${OP_ID}/decision`
const RECIPES_PATH = "/api/v2/users/u1/recipes"
const AUTOMATIONS_PATH = "/api/v2/users/u1/automations"

const proposal = RecipeApprovalProposalSchema.parse({
  kind: "recipe_proposal",
  status: "awaiting_confirmation",
  authoringOperationId: OP_ID,
  kgId: "",
  spec: {
    name: "Morning plan",
    description: "Build a morning plan every day.",
    steps: [
      {
        name: "Draft plan",
        kind: "agentic",
        goal: "Draft a morning plan",
        allowedTools: [],
        autoApproveTools: [],
      },
    ],
    inputSchema: [
      {
        name: "include_calendar",
        label: "Include calendar?",
        type: "boolean",
        kind: "boolean",
        required: true,
        description: "",
      },
    ],
  },
  schedule: {
    runMode: "cron",
    cronExpr: "0 8 * * *",
    timezone: "America/Toronto",
    summary: "Daily at 8:00 AM (America/Toronto)",
    recurring: true,
  },
  stepSummary: ["Draft plan"],
})

const legacyProposal = RecipeApprovalProposalSchema.parse({
  kind: "recipe_proposal",
  status: "awaiting_confirmation",
  spec: {
    name: "Morning plan",
    description: "Build a morning plan every day.",
    steps: [
      {
        name: "Draft plan",
        kind: "agentic",
        goal: "Draft a morning plan",
        allowedTools: [],
        autoApproveTools: [],
      },
    ],
    inputSchema: [],
  },
  stepSummary: ["Draft plan"],
})

const createdRecipe = {
  id: "recipe-morning-plan",
  userId: "u1",
  kgId: "",
  name: "Morning plan",
  description: "Build a morning plan every day.",
  enabled: true,
  status: "active" as const,
  createdAt: "2026-12-12T13:00:00Z",
  updatedAt: "2026-12-12T13:00:00Z",
  steps: [],
  edges: [],
  inputSchema: [
    {
      name: "include_calendar",
      label: "Include calendar?",
      type: "boolean" as const,
      kind: "boolean" as const,
      required: true,
      default: true,
      description: "",
    },
  ],
}

const createdAutomation = {
  id: "auto-morning-plan",
  userId: "u1",
  name: "Morning plan",
  executionMode: "recipe",
  recipeId: "recipe-morning-plan",
  triggerType: "cron",
  cronExpr: "0 8 * * *",
  timezone: "America/Toronto",
  enabled: true,
  status: "active",
  createdAt: "2026-12-12T13:00:00Z",
  updatedAt: "2026-12-12T13:00:00Z",
}

const baseCard = WorkflowCardSchema.parse({
  kind: "workflow_card",
  recipeId: createdRecipe.id,
  automationId: createdAutomation.id,
  name: "Morning plan",
  kgId: "",
  description: "Build a morning plan every day.",
  schedule: "Daily at 8:00 AM (America/Toronto)",
  state: "active",
})

function wsCardEvent(data: Record<string, unknown>): ChatSocketEvent {
  return {
    type: CHAT_CARD_UPDATED_EVENT,
    topic: "thread:u1\x00main",
    eventID: "1",
    id: String(data.cardKey ?? ""),
    clientMessageID: "",
    messageID: "",
    streamID: "",
    graphID: "",
    threadID: "main",
    status: String(data.status ?? ""),
    seq: 0,
    sequence: 0,
    agentID: "main",
    authorUID: "u1",
    agentTitle: "",
    role: "",
    content: "",
    error: "",
    code: "",
    retryable: false,
    createdAt: "",
    updatedAt: "",
    data,
  }
}

function newClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, retryDelay: 0 } },
  })
}

describe("WorkflowCard post-save deleted flicker races", () => {
  beforeEach(() => {
    api.fetchDittoAPI.mockReset()
    api.fetchDittoAPIOrThrow.mockReset()
    __resetSupersededProposals()
    __resetDeletedRecipes()
    clearHydratedChatCardStates()
  })

  afterEach(() => {
    cleanup()
    clearHydratedChatCardStates()
    __resetSupersededProposals()
    __resetDeletedRecipes()
  })

  it("never flashes 'This workflow has been deleted.' when chat.card.updated lands before HTTP decision and recipes refetch", async () => {
    const client = newClient()

    // Simulate idle mention prefetch having warmed the recipes list BEFORE Save.
    client.setQueryData(["recipes", "", "u1"], { recipes: [] })
    client.setQueryData(["automations", "", "u1"], { automations: [] })

    const cardKey = chatCardStateKey(CARD_ID)
    hydrateChatCardStates(client, "u1", {
      [cardKey]: {
        cardKey,
        kind: "recipe_proposal",
        cardId: CARD_ID,
        status: "pending",
        decidedByUid: "u1",
      },
    })

    const decisionGate = Promise.withResolvers<{ ok: unknown }>()
    const recipesRefetchGate = Promise.withResolvers<{
      ok: { recipes: (typeof createdRecipe)[] }
    }>()
    const automationsRefetchGate = Promise.withResolvers<{
      ok: { automations: (typeof createdAutomation)[] }
    }>()

    api.fetchDittoAPI.mockImplementation(async (url: string) => {
      if (url === STATUS_PATH) return { ok: { status: "pending" } }
      if (url === DECISION_PATH) return decisionGate.promise
      if (url === RECIPES_PATH) return recipesRefetchGate.promise
      if (url === AUTOMATIONS_PATH) return automationsRefetchGate.promise
      throw new Error(`Unexpected fetchDittoAPI: ${url}`)
    })

    api.fetchDittoAPIOrThrow.mockImplementation(async (url: string) => {
      if (url === "/api/v5/knowledge-graphs") return { knowledgeGraphs: [] }
      if (url === `/api/v2/users/u1/recipes/${createdRecipe.id}`) {
        return createdRecipe
      }
      throw new DittoHTTPError(404, "Not found")
    })

    render(() => (
      <QueryClientProvider client={client}>
        <Loading fallback={null}>
          <RecipeApprovalCard proposal={proposal} idempotencyKey="call-1" />
        </Loading>
      </QueryClientProvider>
    ))

    // Answer required Yes/No question and click Save workflow.
    const yes = await screen.findByRole("radio", { name: "Yes" })
    fireEvent.click(yes)
    flush()
    fireEvent.click(screen.getByRole("button", { name: /save workflow/i }))
    flush()

    await waitFor(() =>
      expect(api.fetchDittoAPI).toHaveBeenCalledWith(
        DECISION_PATH,
        expect.anything(),
        expect.objectContaining({ method: "POST" })
      )
    )

    // Backend commits and broadcasts chat.card.updated BEFORE ordered delivery
    // finishes and BEFORE the HTTP response returns.
    applyChatCardRealtimeEvent(
      wsCardEvent({
        cardKey,
        kind: "recipe_proposal",
        cardId: CARD_ID,
        status: "applied",
        decidedByUid: "u1",
        recipeId: createdRecipe.id,
        automationId: createdAutomation.id,
        updatedAt: "2026-12-12T13:00:00.100Z",
      }),
      "u1",
      client
    )
    flush()

    // WorkflowCard mounts immediately: must show Active + schedule with zero deleted flash.
    await screen.findByText("Workflow saved")
    expect(screen.queryByText("This workflow has been deleted.")).toBeNull()
    expect(screen.getByText(/Active/)).toBeInTheDocument()
    expect(
      screen.getByText(/Daily at 8:00 AM \(America\/Toronto\)/)
    ).toBeInTheDocument()
    // Recipes list is invalidating/refetching, so no redundant single-recipe probe fired.
    expect(
      api.fetchDittoAPIOrThrow.mock.calls.filter(
        ([u]) => u === `/api/v2/users/u1/recipes/${createdRecipe.id}`
      )
    ).toHaveLength(0)

    // HTTP decision resolves while GET /recipes is still in flight (~0.7s).
    decisionGate.resolve({
      ok: {
        status: "applied",
        accepted: true,
        recipeId: createdRecipe.id,
        automationId: createdAutomation.id,
      },
    })
    await Promise.resolve()
    flush()

    expect(screen.queryByText("This workflow has been deleted.")).toBeNull()
    expect(screen.getByText(/Active/)).toBeInTheDocument()

    // Finally GET /recipes and GET /automations settle with the saved records.
    recipesRefetchGate.resolve({ ok: { recipes: [createdRecipe] } })
    automationsRefetchGate.resolve({ ok: { automations: [createdAutomation] } })
    await waitFor(() =>
      expect(client.isFetching({ queryKey: ["recipes"] })).toBe(0)
    )
    expect(screen.queryByText("This workflow has been deleted.")).toBeNull()
    expect(screen.getByText(/Active/)).toBeInTheDocument()
    expect(
      screen.getByText(/Daily at 8:00 AM \(America\/Toronto\)/)
    ).toBeInTheDocument()
  })

  it("never flashes deleted when HTTP decision resolves before slow GET /recipes refetch (no WS event)", async () => {
    const client = newClient()
    client.setQueryData(["recipes", "", "u1"], { recipes: [] })
    client.setQueryData(["automations", "", "u1"], { automations: [] })

    const cardKey = chatCardStateKey(CARD_ID)
    hydrateChatCardStates(client, "u1", {
      [cardKey]: {
        cardKey,
        kind: "recipe_proposal",
        cardId: CARD_ID,
        status: "pending",
        decidedByUid: "u1",
      },
    })

    const recipesRefetchGate = Promise.withResolvers<{
      ok: { recipes: (typeof createdRecipe)[] }
    }>()
    const automationsRefetchGate = Promise.withResolvers<{
      ok: { automations: (typeof createdAutomation)[] }
    }>()

    api.fetchDittoAPI.mockImplementation(async (url: string) => {
      if (url === STATUS_PATH) return { ok: { status: "pending" } }
      if (url === DECISION_PATH) {
        return {
          ok: {
            status: "applied",
            accepted: true,
            recipeId: createdRecipe.id,
            automationId: createdAutomation.id,
          },
        }
      }
      if (url === RECIPES_PATH) return recipesRefetchGate.promise
      if (url === AUTOMATIONS_PATH) return automationsRefetchGate.promise
      throw new Error(`Unexpected fetchDittoAPI: ${url}`)
    })
    api.fetchDittoAPIOrThrow.mockImplementation(async (url: string) => {
      if (url === "/api/v5/knowledge-graphs") return { knowledgeGraphs: [] }
      if (url === `/api/v2/users/u1/recipes/${createdRecipe.id}`) {
        return createdRecipe
      }
      throw new DittoHTTPError(404, "Not found")
    })

    render(() => (
      <QueryClientProvider client={client}>
        <Loading fallback={null}>
          <RecipeApprovalCard proposal={proposal} idempotencyKey="call-2" />
        </Loading>
      </QueryClientProvider>
    ))

    fireEvent.click(await screen.findByRole("radio", { name: "Yes" }))
    flush()
    fireEvent.click(screen.getByRole("button", { name: /save workflow/i }))
    flush()

    await screen.findByText("Workflow saved")
    expect(screen.queryByText("This workflow has been deleted.")).toBeNull()
    expect(screen.getByText(/Active/)).toBeInTheDocument()

    recipesRefetchGate.resolve({ ok: { recipes: [createdRecipe] } })
    automationsRefetchGate.resolve({ ok: { automations: [createdAutomation] } })
    await waitFor(() =>
      expect(client.isFetching({ queryKey: ["recipes"] })).toBe(0)
    )
    expect(screen.queryByText("This workflow has been deleted.")).toBeNull()
  })

  it("never flashes deleted on legacy create while GET /recipes refetch is in flight", async () => {
    const client = newClient()
    client.setQueryData(["recipes", "", "u1"], { recipes: [] })
    client.setQueryData(["automations", "", "u1"], { automations: [] })

    const recipesRefetchGate = Promise.withResolvers<{
      ok: { recipes: (typeof createdRecipe)[] }
    }>()

    api.fetchDittoAPI.mockImplementation(
      async (url: string, _schema: unknown, opts?: { method?: string }) => {
        if (url === RECIPES_PATH && opts?.method === "POST") {
          return { ok: createdRecipe }
        }
        if (url === RECIPES_PATH) return recipesRefetchGate.promise
        if (url === AUTOMATIONS_PATH) return { ok: { automations: [] } }
        if (url.includes("/recipe-by-key/")) {
          return { err: new DittoHTTPError(404, "Not found") }
        }
        if (url.includes("/chat-cards/")) {
          return { ok: { status: "applied", recipeId: createdRecipe.id } }
        }
        throw new Error(`Unexpected fetchDittoAPI: ${url}`)
      }
    )
    api.fetchDittoAPIOrThrow.mockImplementation(async (url: string) => {
      if (url === "/api/v5/knowledge-graphs") return { knowledgeGraphs: [] }
      throw new DittoHTTPError(404, "Not found")
    })

    render(() => (
      <QueryClientProvider client={client}>
        <Loading fallback={null}>
          <RecipeApprovalCard
            proposal={legacyProposal}
            idempotencyKey="call-legacy-1"
          />
        </Loading>
      </QueryClientProvider>
    ))

    fireEvent.click(
      await screen.findByRole("button", { name: /save workflow/i })
    )
    flush()

    await screen.findByText("Workflow saved")
    expect(screen.queryByText("This workflow has been deleted.")).toBeNull()
    expect(screen.getByText("Runs when you start it")).toBeInTheDocument()
    // Single-recipe cache was seeded synchronously from POST /recipes response.
    expect(
      client.getQueryData(["recipe", createdRecipe.id, "u1"])
    ).toMatchObject({ id: createdRecipe.id })

    recipesRefetchGate.resolve({ ok: { recipes: [createdRecipe] } })
    await waitFor(() =>
      expect(client.isFetching({ queryKey: ["recipes"] })).toBe(0)
    )
    expect(screen.queryByText("This workflow has been deleted.")).toBeNull()
  })

  it("stays live when absent from the active space's settled list but GET /recipes/{id} returns 200", async () => {
    const client = newClient()
    // Active space list settled without this workflow (e.g. another Space or stale pre-save snapshot).
    client.setQueryData(["recipes", "", "u1"], { recipes: [] })
    client.setQueryData(["automations", "", "u1"], { automations: [] })

    const detailGate = Promise.withResolvers<
      Omit<typeof createdRecipe, "inputSchema"> & { inputSchema: InputParam[] }
    >()
    api.fetchDittoAPI.mockImplementation(async (url: string) => {
      if (url === RECIPES_PATH) return { ok: { recipes: [] } }
      if (url === AUTOMATIONS_PATH) return { ok: { automations: [] } }
      throw new Error(`Unexpected fetchDittoAPI: ${url}`)
    })
    api.fetchDittoAPIOrThrow.mockImplementation(async (url: string) => {
      if (url === "/api/v5/knowledge-graphs") return { knowledgeGraphs: [] }
      if (url === `/api/v2/users/u1/recipes/${createdRecipe.id}`) {
        return detailGate.promise
      }
      throw new DittoHTTPError(404, "Not found")
    })

    render(() => (
      <QueryClientProvider client={client}>
        <Loading fallback={null}>
          <WorkflowCard
            card={{
              ...baseCard,
              kgId: "app_other_space_u1",
            }}
          />
        </Loading>
      </QueryClientProvider>
    ))

    // While single-recipe verification is in flight, never flash deleted.
    await waitFor(() =>
      expect(api.fetchDittoAPIOrThrow).toHaveBeenCalledWith(
        `/api/v2/users/u1/recipes/${createdRecipe.id}`,
        expect.anything(),
        expect.anything()
      )
    )
    expect(screen.queryByText("This workflow has been deleted.")).toBeNull()
    expect(screen.getByText(/Active/)).toBeInTheDocument()

    // Backend confirms the workflow exists (200 OK) with a required input.
    const listPollGate = Promise.withResolvers<{ ok: { recipes: [] } }>()
    api.fetchDittoAPI.mockImplementation(async (url: string) => {
      if (url === RECIPES_PATH) return listPollGate.promise
      if (url === AUTOMATIONS_PATH) return { ok: { automations: [] } }
      throw new Error(`Unexpected fetchDittoAPI: ${url}`)
    })
    detailGate.resolve({
      ...createdRecipe,
      kgId: "app_other_space_u1",
      name: "Morning plan (updated)",
      inputSchema: [
        {
          name: "topic",
          label: "Focus topic",
          type: "string" as const,
          required: true,
          description: "",
        },
      ],
    })
    await screen.findByText("Morning plan (updated)")
    expect(screen.queryByText("This workflow has been deleted.")).toBeNull()
    expect(screen.getByRole("button", { name: /Open/ })).toBeInTheDocument()
    expect(
      (screen.getByRole("button", { name: /Run now/ }) as HTMLButtonElement)
        .disabled
    ).toBe(true)

    // Subsequent recipes list staleness/refetch must NOT suspend useRecipe or
    // drop the live cross-space recipe's name/required input schema.
    void client.invalidateQueries({ queryKey: ["recipes"] })
    flush()
    expect(screen.getByText("Morning plan (updated)")).toBeInTheDocument()
    expect(
      (screen.getByRole("button", { name: /Run now/ }) as HTMLButtonElement)
        .disabled
    ).toBe(true)

    listPollGate.resolve({ ok: { recipes: [] } })
    await waitFor(() =>
      expect(client.isFetching({ queryKey: ["recipes"] })).toBe(0)
    )
    expect(screen.getByText("Morning plan (updated)")).toBeInTheDocument()
    expect(
      (screen.getByRole("button", { name: /Run now/ }) as HTMLButtonElement)
        .disabled
    ).toBe(true)
  })

  it("does not mark deleted on non-404 errors (403 / 503) from GET /recipes/{id}", async () => {
    const client = newClient()
    client.setQueryData(["recipes", "", "u1"], { recipes: [] })
    client.setQueryData(["automations", "", "u1"], { automations: [] })

    api.fetchDittoAPI.mockImplementation(async (url: string) => {
      if (url === RECIPES_PATH) return { ok: { recipes: [] } }
      if (url === AUTOMATIONS_PATH) return { ok: { automations: [] } }
      throw new Error(`Unexpected fetchDittoAPI: ${url}`)
    })
    api.fetchDittoAPIOrThrow.mockImplementation(async (url: string) => {
      if (url === "/api/v5/knowledge-graphs") return { knowledgeGraphs: [] }
      if (url === `/api/v2/users/u1/recipes/${createdRecipe.id}`) {
        // 403 settles without retries via retryUnlessGone; still not a 404.
        throw new DittoHTTPError(403, "Forbidden")
      }
      throw new DittoHTTPError(404, "Not found")
    })

    const first = render(() => (
      <QueryClientProvider client={client}>
        <Loading fallback={null}>
          <WorkflowCard card={baseCard} />
        </Loading>
      </QueryClientProvider>
    ))

    await waitFor(() =>
      expect(
        client.getQueryState(["recipe", createdRecipe.id, "u1"])?.status
      ).toBe("error")
    )
    flush()
    expect(screen.queryByText("This workflow has been deleted.")).toBeNull()
    expect(screen.getByText(/Active/)).toBeInTheDocument()
    const detailCallsBeforePoll = api.fetchDittoAPIOrThrow.mock.calls.filter(
      ([u]) => u === `/api/v2/users/u1/recipes/${createdRecipe.id}`
    ).length
    expect(detailCallsBeforePoll).toBe(1)

    // A later recipes list refresh must NOT re-trigger GET /recipes/{id} after a 403.
    await client.invalidateQueries({ queryKey: ["recipes"] })
    await waitFor(() =>
      expect(client.isFetching({ queryKey: ["recipes"] })).toBe(0)
    )
    flush()
    expect(
      api.fetchDittoAPIOrThrow.mock.calls.filter(
        ([u]) => u === `/api/v2/users/u1/recipes/${createdRecipe.id}`
      )
    ).toHaveLength(1)
    first.unmount()

    // Also verify a transient 503 (while retrying) never marks deleted.
    const secondClient = newClient()
    secondClient.setQueryData(["recipes", "", "u1"], { recipes: [] })
    secondClient.setQueryData(["automations", "", "u1"], { automations: [] })
    api.fetchDittoAPIOrThrow.mockImplementation(async (url: string) => {
      if (url === "/api/v5/knowledge-graphs") return { knowledgeGraphs: [] }
      if (url === `/api/v2/users/u1/recipes/${createdRecipe.id}`) {
        throw new DittoHTTPError(503, "Service temporarily unavailable")
      }
      throw new DittoHTTPError(404, "Not found")
    })

    render(() => (
      <QueryClientProvider client={secondClient}>
        <Loading fallback={null}>
          <WorkflowCard card={baseCard} />
        </Loading>
      </QueryClientProvider>
    ))

    await waitFor(() =>
      expect(
        secondClient.getQueryState(["recipe", createdRecipe.id, "u1"])
          ?.fetchFailureCount
      ).toBeGreaterThanOrEqual(1)
    )
    flush()
    expect(screen.queryByText("This workflow has been deleted.")).toBeNull()
    expect(screen.getByText(/Active/)).toBeInTheDocument()
  })

  it("shows deleted only after a confirmed 404 and stays deleted across subsequent list polls", async () => {
    const client = newClient()
    client.setQueryData(["recipes", "", "u1"], { recipes: [] })
    client.setQueryData(["automations", "", "u1"], { automations: [] })

    const detailGate = Promise.withResolvers<
      Omit<typeof createdRecipe, "inputSchema"> & { inputSchema: InputParam[] }
    >()
    const pollGate = Promise.withResolvers<{ ok: { recipes: [] } }>()

    api.fetchDittoAPI.mockImplementation(async (url: string) => {
      if (url === RECIPES_PATH) return pollGate.promise
      if (url === AUTOMATIONS_PATH) return { ok: { automations: [] } }
      throw new Error(`Unexpected fetchDittoAPI: ${url}`)
    })
    api.fetchDittoAPIOrThrow.mockImplementation(async (url: string) => {
      if (url === "/api/v5/knowledge-graphs") return { knowledgeGraphs: [] }
      if (url === `/api/v2/users/u1/recipes/${createdRecipe.id}`) {
        return detailGate.promise
      }
      throw new DittoHTTPError(404, "Not found")
    })

    render(() => (
      <QueryClientProvider client={client}>
        <Loading fallback={null}>
          <WorkflowCard card={baseCard} />
        </Loading>
      </QueryClientProvider>
    ))

    await waitFor(() =>
      expect(api.fetchDittoAPIOrThrow).toHaveBeenCalledWith(
        `/api/v2/users/u1/recipes/${createdRecipe.id}`,
        expect.anything(),
        expect.anything()
      )
    )
    // Not deleted yet while 404 is unconfirmed.
    expect(screen.queryByText("This workflow has been deleted.")).toBeNull()

    // Authoritative 404 lands.
    detailGate.reject(new DittoHTTPError(404, "Workflow not found"))
    await screen.findByText("This workflow has been deleted.")
    expect(screen.queryByRole("button")).toBeNull()

    // A later background poll of ["recipes"] must NOT flicker the card back to Active.
    void client.invalidateQueries({ queryKey: ["recipes"] })
    flush()
    expect(
      screen.getByText("This workflow has been deleted.")
    ).toBeInTheDocument()
    pollGate.resolve({ ok: { recipes: [] } })
    await waitFor(() =>
      expect(client.isFetching({ queryKey: ["recipes"] })).toBe(0)
    )
    expect(
      screen.getByText("This workflow has been deleted.")
    ).toBeInTheDocument()
  })

  it("re-verifies and shows deleted when a previously listed and cached workflow disappears from the list", async () => {
    const client = newClient()
    client.setQueryData(["recipes", "", "u1"], { recipes: [createdRecipe] })
    client.setQueryData(["automations", "", "u1"], {
      automations: [createdAutomation],
    })
    // Simulate Edit dialog having cached GET /recipes/{id} as 200 OK moments ago.
    client.setQueryData(["recipe", createdRecipe.id, "u1"], createdRecipe)

    api.fetchDittoAPI.mockImplementation(async (url: string) => {
      if (url === RECIPES_PATH) return { ok: { recipes: [] } }
      if (url === AUTOMATIONS_PATH) return { ok: { automations: [] } }
      throw new Error(`Unexpected fetchDittoAPI: ${url}`)
    })
    api.fetchDittoAPIOrThrow.mockImplementation(async (url: string) => {
      if (url === "/api/v5/knowledge-graphs") return { knowledgeGraphs: [] }
      if (url === `/api/v2/users/u1/recipes/${createdRecipe.id}`) {
        throw new DittoHTTPError(404, "Workflow not found")
      }
      throw new DittoHTTPError(404, "Not found")
    })

    render(() => (
      <QueryClientProvider client={client}>
        <Loading fallback={null}>
          <WorkflowCard card={baseCard} />
        </Loading>
      </QueryClientProvider>
    ))

    expect(screen.getByText(/Active/)).toBeInTheDocument()
    expect(screen.queryByText("This workflow has been deleted.")).toBeNull()

    // Simulate workflow deleted in another tab: next recipes poll returns without it.
    await client.invalidateQueries({ queryKey: ["recipes"] })

    // WorkflowCard invalidates stale ["recipe", id] cache, confirms 404, and marks deleted.
    await screen.findByText("This workflow has been deleted.")
    expect(screen.queryByRole("button")).toBeNull()
  })

  it("marks WorkflowCard deleted immediately when deleted via useDeleteRecipe on another surface", async () => {
    const client = newClient()
    client.setQueryData(["recipes", "", "u1"], { recipes: [createdRecipe] })
    client.setQueryData(["automations", "", "u1"], {
      automations: [createdAutomation],
    })
    client.setQueryData(["recipe", createdRecipe.id, "u1"], createdRecipe)

    const slowRecipesRefetch = Promise.withResolvers<{ ok: { recipes: [] } }>()
    api.fetchDittoAPI.mockImplementation(
      async (url: string, _schema: unknown, opts?: { method?: string }) => {
        if (
          url === `/api/v2/users/u1/recipes/${createdRecipe.id}` &&
          opts?.method === "DELETE"
        ) {
          return { ok: { deleted: true } }
        }
        if (url === RECIPES_PATH) return slowRecipesRefetch.promise
        if (url === AUTOMATIONS_PATH) {
          return { ok: { automations: [createdAutomation] } }
        }
        throw new Error(`Unexpected fetchDittoAPI: ${url}`)
      }
    )
    api.fetchDittoAPIOrThrow.mockImplementation(async (url: string) => {
      if (url === "/api/v5/knowledge-graphs") return { knowledgeGraphs: [] }
      throw new DittoHTTPError(404, "Not found")
    })

    let deleteFromElsewhere!: ReturnType<typeof useDeleteRecipe>
    const OtherSurface = () => {
      deleteFromElsewhere = useDeleteRecipe()
      return null
    }

    render(() => (
      <QueryClientProvider client={client}>
        <Loading fallback={null}>
          <WorkflowCard card={baseCard} />
          <OtherSurface />
        </Loading>
      </QueryClientProvider>
    ))

    expect(screen.getByText(/Active/)).toBeInTheDocument()

    await deleteFromElsewhere.mutate(createdRecipe.id)
    flush()

    // Immediately deleted even before the recipes list refetch settles.
    expect(isRecipeDeleted("u1", createdRecipe.id)).toBe(true)
    expect(
      client.getQueryData(["recipe", createdRecipe.id, "u1"])
    ).toBeUndefined()
    expect(
      screen.getByText("This workflow has been deleted.")
    ).toBeInTheDocument()

    slowRecipesRefetch.resolve({ ok: { recipes: [] } })
    await waitFor(() =>
      expect(client.isFetching({ queryKey: ["recipes"] })).toBe(0)
    )
  })
})
