import { flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"

import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  byKeyData: undefined as unknown,
  byKeyPending: false,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))

vi.mock("@/hooks/useRecipes", () => ({
  useDeleteRecipe: () => ({ mutate: vi.fn(), isPending: false }),
  useRecipesList: () => ({ isSuccess: true, data: undefined }),
  useCreateRecipe: () => ({
    isPending: false,
    mutate: mocks.mutate,
  }),
  useUpdateRecipe: () => ({ isPending: false, mutate: vi.fn() }),
  useRunRecipeNow: () => ({ isPending: false, mutate: vi.fn() }),
  useRecipeByKey: () => ({
    get isSuccess() {
      return mocks.byKeyData !== undefined
    },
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
import type { JSX } from "@solidjs/web"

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
    mocks.mutate.mockReset()
    mocks.byKeyData = undefined
    mocks.byKeyPending = false
  })

  it("renders the Save workflow button before the proposal is applied", () => {
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={proposal} idempotencyKey="call-1" />
      ))
    )

    expect(
      screen.getByRole("button", { name: /save workflow/i })
    ).toBeInTheDocument()
  })

  it("stamps the idempotency key on the complete recipe spec", async () => {
    mocks.mutate.mockResolvedValue({ id: "recipe-1" })
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={proposal} idempotencyKey="call-1" />
      ))
    )

    fireEvent.click(screen.getByRole("button", { name: /save workflow/i }))
    flush()

    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledTimes(1))
    expect(mocks.mutate.mock.calls[0][0]).toEqual({
      ...proposal.spec,
      idempotencyKey: "call-1",
    })
  })

  it("uses a stable operation key for a replayed result card", async () => {
    mocks.mutate.mockResolvedValue({ id: "recipe-1" })
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={proposal}
          idempotencyKey="second-tool-call"
          operationKey="workflow-authoring:abc"
        />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: /save workflow/i }))
    flush()
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledTimes(1))
    expect(mocks.mutate.mock.calls[0][0].idempotencyKey).toBe(
      "workflow-authoring:abc"
    )
  })

  it("self-heals after the recipe has already been created", () => {
    mocks.byKeyData = { id: "recipe-1", name: "Email summary" }
    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={proposal} idempotencyKey="call-1" />
      ))
    )

    expect(screen.getByText(/workflow saved/i)).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /save workflow/i })
    ).not.toBeInTheDocument()
  })
})
