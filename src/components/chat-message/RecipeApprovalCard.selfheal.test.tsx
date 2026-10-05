/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  byKeyData: undefined as unknown,
  byKeyPending: false,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))

vi.mock("@/hooks/useRecipes", () => ({
  useRecipesList: () => ({ data: undefined }),
  useCreateRecipe: () => ({
    isPending: false,
    mutateAsync: mocks.mutateAsync,
  }),
  useUpdateRecipe: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useDeleteRecipe: () => ({ mutateAsync: vi.fn() }),
  useRunRecipeNow: () => ({ isPending: false, mutate: vi.fn() }),
  useRecipeByKey: () => ({
    get data() {
      return mocks.byKeyData
    },
    get isPending() {
      return mocks.byKeyPending
    },
  }),
  useRecordChatCardDecision: () => vi.fn(),
}))

vi.mock("@/components/recipes/RecipeForm", () => ({
  RecipeForm: () => null,
}))

import {
  __resetSupersededProposals,
  RecipeApprovalCard,
} from "./RecipeApprovalCard"

const withQuery = (ui: () => JSX.Element) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return () => (
    <QueryClientProvider client={queryClient}>{ui()}</QueryClientProvider>
  )
}

const proposal = {
  kind: "recipe_proposal" as const,
  status: "awaiting_confirmation",
  spec: {
    name: "Email summary",
    description: "Summarize recent email",
    steps: [
      {
        name: "Summarize",
        kind: "agentic" as const,
        goal: "Summarize recent email",
        allowedTools: [],
        autoApproveTools: [],
        control: null,
        condition: null,
      },
    ],
    // A linear proposal: no graph edges, no declared inputs. Both are required
    // on the parsed shape (the schema defaults them), so a hand-built fixture
    // must supply them.
    edges: [],
    inputSchema: [],
  },
  stepSummary: ["Summarize recent email"],
}

describe("RecipeApprovalCard self-heal", () => {
  beforeEach(() => {
    __resetSupersededProposals()
    mocks.mutateAsync.mockReset()
    mocks.byKeyData = undefined
    mocks.byKeyPending = false
  })

  it("renders the Create workflow button before the proposal is applied", () => {
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={proposal} idempotencyKey="call-1" />
      ))
    )

    expect(
      screen.getByRole("button", { name: /create workflow/i })
    ).toBeInTheDocument()
  })

  it("stamps the idempotency key on the complete recipe spec", async () => {
    mocks.mutateAsync.mockResolvedValue({ id: "recipe-1" })
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={proposal} idempotencyKey="call-1" />
      ))
    )

    fireEvent.click(screen.getByRole("button", { name: /create workflow/i }))

    await waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalledTimes(1))
    expect(mocks.mutateAsync.mock.calls[0][0]).toEqual({
      ...proposal.spec,
      idempotencyKey: "call-1",
    })
  })

  it("self-heals after the recipe has already been created", () => {
    mocks.byKeyData = { id: "recipe-1", name: "Email summary" }
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={proposal} idempotencyKey="call-1" />
      ))
    )

    expect(screen.getByText(/workflow created/i)).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /create workflow/i })
    ).not.toBeInTheDocument()
  })
})
