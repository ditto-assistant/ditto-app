import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush, Loading } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { RecipeRunSchema } from "@/api/recipes"
import { refreshAuthoringRunsAtPair } from "@/components/workflows/workflowQuestionNavigation"
import {
  chatCardStateKey,
  clearHydratedChatCardStates,
  hydrateChatCardStates,
} from "@/lib/chatCardState"
import { RecipeApprovalCard } from "./RecipeApprovalCard"
import { RecipeApprovalProposalSchema } from "./recipeApprovalCardProtocol"

const api = vi.hoisted(() => ({ request: vi.fn(), detail: vi.fn() }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "me" }) }),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: api.request,
  // The proposal also loads the graph picker, independently of run access.
  fetchDittoAPIOrThrow: (url: string) =>
    url === "/api/v5/knowledge-graphs"
      ? Promise.resolve({ knowledgeGraphs: [] })
      : api.detail(url),
}))
vi.mock("@/hooks/useRecipes", async (original) => ({
  ...(await original<typeof import("@/hooks/useRecipes")>()),
  useRecipesList: () => ({
    isSuccess: true,
    data: { recipes: [{ id: "plan", name: "Morning plan" }] },
  }),
}))
vi.mock("@/hooks/useAutomations", () => ({
  useAutomationsList: () => ({ isSuccess: true, data: undefined }),
  useAutomationByKey: () => ({ isSuccess: true, data: undefined }),
  useSetAutomationEnabled: () => ({}),
  useCreateAutomation: () => ({}),
  useUpdateAutomation: () => ({}),
  useDeleteAutomation: () => ({}),
}))
vi.mock("@/hooks/useChatAgents", async (original) => ({
  ...(await original<typeof import("@/hooks/useChatAgents")>()),
  useChatAgents: () => ({ isSuccess: true, data: { agents: [] } }),
}))
vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: { children: string }) => <div>{props.children}</div>,
}))

const operation = "7fa8acdd-cd46-4352-bb87-a06587a6267f"
const key = `workflow-authoring:${operation}`
const statusPath = `/api/v2/users/me/chat-cards/${encodeURIComponent(key)}/status`
const proposal = RecipeApprovalProposalSchema.parse({
  kind: "recipe_proposal",
  status: "awaiting_confirmation",
  authoringOperationId: operation,
  spec: {
    name: "Morning plan",
    steps: [{ name: "Draft", kind: "agentic", goal: "Make a plan" }],
  },
  stepSummary: ["Draft"],
})
const applied = { status: "applied", recipeId: "plan" }
const hydrate = (client: QueryClient, decidedByUid = "me") => {
  const cardKey = chatCardStateKey(key)
  hydrateChatCardStates(client, "me", {
    [cardKey]: {
      ...applied,
      cardKey,
      cardId: key,
      kind: "recipe_proposal",
      decidedByUid,
    },
  })
}
const show = (client: QueryClient) =>
  render(() => (
    <QueryClientProvider client={client}>
      <Loading fallback={null}>
        <RecipeApprovalCard proposal={proposal} idempotencyKey="display-only" />
      </Loading>
    </QueryClientProvider>
  ))

const createdAt = "2026-12-12T09:00:00Z"
const run = (id: string) =>
  RecipeRunSchema.parse({
    id,
    recipeId: "plan",
    userId: "me",
    kgId: "",
    trigger: "chat",
    status: "awaiting_input",
    createdAt,
    stepRuns: [
      {
        id: id + "-ask",
        recipeRunId: id,
        name: "Check",
        kind: "ask",
        position: 1,
        status: "awaiting_input",
        createdAt,
        input: {
          questions: [
            { name: "keep", label: "Keep " + id + "?", type: "boolean" },
          ],
        },
      },
    ],
  })

afterEach(() => {
  cleanup()
  clearHydratedChatCardStates()
  vi.clearAllMocks()
})

describe("saved authoring run receipts", () => {
  it("launches by operation, re-reads its receipt, and restores overlapping questions without replacing a draft", async () => {
    let latest = "first"
    api.detail.mockImplementation(async (url: string) =>
      run(url.split("/").at(-1)!)
    )
    api.request.mockImplementation(
      async (url: string, schema: { parse(value: unknown): unknown }) => {
        if (url === statusPath)
          return {
            ok: schema.parse({
              ...applied,
              lastRunId: latest,
              overlappingRunIds: latest === "first" ? "[]" : '["first"]',
            }),
          }
        if (url === "/api/v2/users/me/recipes/plan/run-now?kg=") {
          latest = "second"
          return { ok: run(latest) }
        }
        throw new Error("Unexpected request " + url)
      }
    )
    const client = new QueryClient()
    hydrate(client)
    const view = show(client)
    const yes = await screen.findByRole("radio", { name: "Yes" })
    fireEvent.click(yes)
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Run now" }))
    await screen.findByText("Keep second?")
    expect(api.request).toHaveBeenCalledWith(
      "/api/v2/users/me/recipes/plan/run-now?kg=",
      expect.anything(),
      { method: "POST", body: { savedCardToolCallId: key } }
    )
    await waitFor(() =>
      expect(
        client.getQueryData(["chat-card-status", "me", key])
      ).toMatchObject({
        lastRunId: "second",
        overlappingRunIds: '["first"]',
      })
    )
    hydrate(client)
    flush()
    expect(yes).toBeInTheDocument()
    expect(yes).toHaveAttribute("aria-checked", "true")
    expect(
      api.request.mock.calls.filter(([url]) => url === statusPath)
    ).toHaveLength(2)
    view.unmount()

    const fresh = new QueryClient()
    hydrate(fresh)
    show(fresh)
    expect(await screen.findByText("Keep first?")).toBeInTheDocument()
    expect(await screen.findByText("Keep second?")).toBeInTheDocument()
    expect(screen.getAllByRole("button", { name: "Send answer" })).toHaveLength(
      2
    )
  })

  it("loads a launch from a second device on Open chat without remounting", async () => {
    const client = new QueryClient()
    hydrate(client)
    let lastRunId = ""
    api.request.mockImplementation(async () => ({
      ok: { ...applied, lastRunId },
    }))
    api.detail.mockImplementation(async () => run("phone"))
    const view = show(client)
    await screen.findByRole("button", { name: "Run now" })
    await waitFor(() => expect(client.isFetching()).toBe(0))
    expect(api.detail).not.toHaveBeenCalled()
    lastRunId = "phone"
    await refreshAuthoringRunsAtPair(client, "me", view.container)
    expect(await screen.findByText("Keep phone?")).toBeInTheDocument()
    expect(api.request).toHaveBeenCalledTimes(2)
  })

  it("does not fetch private receipts for another person's mirrored decision", async () => {
    const client = new QueryClient()
    hydrate(client, "someone-else")
    show(client)
    expect(
      await screen.findByRole("button", { name: "Run now" })
    ).toBeInTheDocument()
    expect(api.request).not.toHaveBeenCalled()
    expect(api.detail).not.toHaveBeenCalled()
  })
})
