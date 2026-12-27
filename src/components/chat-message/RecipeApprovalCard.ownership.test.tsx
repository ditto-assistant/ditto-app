/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import type { JSX } from "@solidjs/web"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { RecipeWriteSpec } from "@/api/recipes"

const mocks = vi.hoisted(() => ({
  createRecipe: vi.fn(),
  updateRecipe: vi.fn(),
  decideAuthoring: vi.fn(),
  recordDecision: vi.fn(),
  cardStatus: { status: "pending" as const },
  recipeFormSubmit: undefined as
    | ((spec: RecipeWriteSpec) => Promise<void>)
    | undefined,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))

vi.mock("@/hooks/useChatAgents", () => ({
  useArtifactOwnerAgents: () => ({ isSuccess: true, data: [] }),
  useChatAgents: () => ({
    isSuccess: true,
    isPending: false,
    data: {
      agents: [
        { id: "main", kind: "main", name: "Main Agent", status: "active" },
        { id: "agent-eng", kind: "chat", name: "ENG", status: "active" },
        {
          id: "agent-research",
          kind: "chat",
          name: "Research",
          status: "active",
        },
      ],
    },
  }),
}))

vi.mock("@/hooks/useChatCardDecision", () => ({
  useChatCardDecision: () => ({
    data: mocks.cardStatus,
    isSuccess: true,
    isPending: false,
    isError: false,
    isRefetchError: false,
  }),
}))

vi.mock("@/hooks/useRecipes", () => ({
  useAnswerRecipeRun: () => ({ isPending: false, mutate: vi.fn() }),
  useRecipe: () => ({
    isSuccess: false,
    isError: false,
    isFetching: false,
    error: null,
    data: undefined,
  }),
  useRecipeRuns: () => ({ isSuccess: true, data: { runs: [] } }),
  useRecipesList: () => ({ isSuccess: true, data: undefined }),
  useCreateRecipe: () => ({ isPending: false, mutate: mocks.createRecipe }),
  useUpdateRecipe: () => ({ isPending: false, mutate: mocks.updateRecipe }),
  useDeleteRecipe: () => ({ mutate: vi.fn() }),
  useRunRecipeNow: () => ({ isPending: false, mutate: vi.fn() }),
  useRecipeByKey: () => ({ data: undefined, isPending: false }),
  useDecideWorkflowAuthoring: () => mocks.decideAuthoring,
  useRecordChatCardDecision: () => mocks.recordDecision,
  useRecipeRunDetail: () => ({ isSuccess: true, data: undefined }),
}))

vi.mock("@/hooks/useAutomations", () => ({
  useAutomationsList: () => ({ isSuccess: true, data: undefined }),
  useSetAutomationEnabled: () => ({ isPending: false, mutate: vi.fn() }),
  useAutomationByKey: () => ({ data: undefined, isPending: false }),
  useCreateAutomation: () => ({ isPending: false, mutate: vi.fn() }),
  useUpdateAutomation: () => ({ isPending: false, mutate: vi.fn() }),
  useDeleteAutomation: () => ({ isPending: false, mutate: vi.fn() }),
}))

vi.mock("@/components/recipes/RecipeForm", () => ({
  RecipeForm: (props: {
    initialSpec?: RecipeWriteSpec
    onSubmit?: (spec: RecipeWriteSpec) => Promise<void>
  }) => {
    mocks.recipeFormSubmit = props.onSubmit
    return (
      <button
        type="button"
        onClick={() =>
          void props.onSubmit?.({
            name: `${props.initialSpec?.name ?? "Workflow"} (edited)`,
            description: props.initialSpec?.description ?? "",
            steps: props.initialSpec?.steps ?? [],
            edges: props.initialSpec?.edges ?? [],
            inputSchema: props.initialSpec?.inputSchema ?? [],
          })
        }
      >
        Submit edited workflow
      </button>
    )
  },
}))

vi.mock("@/components/MarkdownRenderer", () => ({
  default: (p: { children: string }) => <div>{p.children}</div>,
}))

vi.mock("@/components/workflows/workflowNavigation", () => ({
  openWorkflowTarget: vi.fn(),
}))

import {
  __resetSupersededProposals,
  RecipeApprovalCard,
} from "./RecipeApprovalCard"
import { parseRecipeApprovalProposal } from "./recipeApprovalCardProtocol"

const withQuery = (ui: () => JSX.Element) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return () => (
    <QueryClientProvider client={queryClient}>{ui()}</QueryClientProvider>
  )
}

function makeRawProposal(overrides?: {
  ownerAgentId?: string
  authoringOperationId?: string
  kind?: "recipe_proposal" | "recipe_update_proposal"
  recipeId?: string
  outputRouting?: Record<string, unknown>
}) {
  return {
    kind: overrides?.kind ?? "recipe_proposal",
    status: "awaiting_confirmation",
    ...(overrides?.authoringOperationId
      ? { authoringOperationId: overrides.authoringOperationId }
      : {}),
    ...(overrides?.recipeId ? { recipeId: overrides.recipeId } : {}),
    spec: {
      name: "Thread babysitter",
      description: "Watch open engineering threads",
      ...(overrides?.ownerAgentId !== undefined
        ? { ownerAgentId: overrides.ownerAgentId }
        : {}),
      ...(overrides?.outputRouting
        ? { outputRouting: overrides.outputRouting }
        : {}),
      steps: [
        {
          name: "Check open threads",
          kind: "script",
          script: "return { ok: true }",
          allowedTools: [],
          autoApproveTools: [],
        },
      ],
      edges: [],
      inputSchema: [],
    },
    stepSummary: ["Check open threads"],
  }
}

describe("RecipeApprovalCard owner & output destination consistency", () => {
  beforeEach(() => {
    mocks.createRecipe.mockReset().mockResolvedValue({ id: "recipe-saved-1" })
    mocks.updateRecipe.mockReset().mockResolvedValue({ id: "recipe-saved-1" })
    mocks.decideAuthoring.mockReset().mockResolvedValue({
      status: "applied",
      accepted: true,
      recipeId: "recipe-saved-1",
    })
    mocks.recordDecision.mockReset().mockResolvedValue(undefined)
    __resetSupersededProposals()
  })

  afterEach(cleanup)

  it("parses ENG-requested proposal ownerAgentId, displays ENG on the card, and saves ENG with owner_thread", async () => {
    const parsed = parseRecipeApprovalProposal(
      makeRawProposal({
        ownerAgentId: "agent-eng",
        authoringOperationId: "7f37abbd-7986-434e-ac57-5139a31eb8ce",
        outputRouting: {
          destination: { kind: "owner_thread" },
          wake: { mode: "on_action_needed", allowStepOverride: true },
        },
      })
    )
    expect(parsed).not.toBeNull()
    expect(parsed!.spec.ownerAgentId).toBe("agent-eng")

    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={parsed!} idempotencyKey="call-eng" />
      ))
    )

    const ownerSelect = screen.getByTestId(
      "workflow-owner-select"
    ) as HTMLSelectElement
    const destSelect = screen.getByTestId(
      "workflow-destination-select"
    ) as HTMLSelectElement
    expect(ownerSelect.value).toBe("agent-eng")
    expect(destSelect.value).toBe("owner_thread")

    fireEvent.click(screen.getByRole("button", { name: /save workflow/i }))
    flush()

    await waitFor(() => expect(mocks.decideAuthoring).toHaveBeenCalledTimes(1))
    const [, request] = mocks.decideAuthoring.mock.calls[0]
    expect(request.approval.workflow.ownerAgentId).toBe("agent-eng")
    expect(request.approval.workflow.owner).toBeUndefined()
    expect(request.approval.workflow.outputRouting.destination).toEqual({
      kind: "owner_thread",
    })
  })

  it("displays Ditto for main-chat proposals and saves main owner matching the card", async () => {
    const parsed = parseRecipeApprovalProposal(
      makeRawProposal({
        ownerAgentId: "main",
        outputRouting: {
          destination: { kind: "owner_thread" },
          wake: { mode: "on_action_needed", allowStepOverride: true },
        },
      })
    )
    expect(parsed).not.toBeNull()

    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={parsed!} idempotencyKey="call-main" />
      ))
    )

    const ownerSelect = screen.getByTestId(
      "workflow-owner-select"
    ) as HTMLSelectElement
    expect(ownerSelect.value).toBe("main")
    expect(ownerSelect.selectedOptions[0]?.textContent).toBe("Ditto")

    fireEvent.click(screen.getByRole("button", { name: /save workflow/i }))
    flush()

    await waitFor(() => expect(mocks.createRecipe).toHaveBeenCalledTimes(1))
    const [savedSpec] = mocks.createRecipe.mock.calls[0]
    expect(savedSpec.ownerAgentId).toBe("main")
    expect(savedSpec.owner).toBeUndefined()
    expect(savedSpec.outputRouting.destination).toEqual({
      kind: "owner_thread",
    })
  })

  it("lets an explicit owner selection on the card override the ENG default and sends that owner on save", async () => {
    const parsed = parseRecipeApprovalProposal(
      makeRawProposal({
        ownerAgentId: "agent-eng",
        authoringOperationId: "427e5960-ac7f-448f-aff0-e30df353f814",
        outputRouting: {
          destination: { kind: "owner_thread" },
          wake: { mode: "on_action_needed", allowStepOverride: true },
        },
      })
    )!

    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={parsed} idempotencyKey="call-override" />
      ))
    )

    const ownerSelect = screen.getByTestId(
      "workflow-owner-select"
    ) as HTMLSelectElement
    expect(ownerSelect.value).toBe("agent-eng")

    fireEvent.change(ownerSelect, { target: { value: "agent-research" } })
    flush()
    expect(ownerSelect.value).toBe("agent-research")

    fireEvent.click(screen.getByRole("button", { name: /save workflow/i }))
    flush()

    await waitFor(() => expect(mocks.decideAuthoring).toHaveBeenCalledTimes(1))
    const [, request] = mocks.decideAuthoring.mock.calls[0]
    expect(request.approval.workflow.ownerAgentId).toBe("agent-research")
    expect(request.approval.workflow.outputRouting.destination).toEqual({
      kind: "owner_thread",
    })
  })

  it("lets an explicit owner selection on the card override the main-chat default to ENG", async () => {
    const parsed = parseRecipeApprovalProposal(
      makeRawProposal({
        ownerAgentId: "main",
      })
    )!

    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={parsed}
          idempotencyKey="call-main-to-eng"
        />
      ))
    )

    const ownerSelect = screen.getByTestId(
      "workflow-owner-select"
    ) as HTMLSelectElement
    fireEvent.change(ownerSelect, { target: { value: "agent-eng" } })
    flush()

    const destSelect = screen.getByTestId(
      "workflow-destination-select"
    ) as HTMLSelectElement
    fireEvent.change(destSelect, { target: { value: "inbox" } })
    flush()

    fireEvent.click(screen.getByRole("button", { name: /save workflow/i }))
    flush()

    await waitFor(() => expect(mocks.createRecipe).toHaveBeenCalledTimes(1))
    const [savedSpec] = mocks.createRecipe.mock.calls[0]
    expect(savedSpec.ownerAgentId).toBe("agent-eng")
    expect(savedSpec.outputRouting.destination).toEqual({ kind: "inbox" })
  })

  it("preserves the card's owner and destination when saving through the Edit form", async () => {
    const parsed = parseRecipeApprovalProposal(
      makeRawProposal({
        ownerAgentId: "agent-eng",
      })
    )!

    render(
      withQuery(() => (
        <RecipeApprovalCard proposal={parsed} idempotencyKey="call-edit" />
      ))
    )

    fireEvent.click(screen.getByRole("button", { name: /^edit$/i }))
    flush()

    const submitEdited = await screen.findByRole("button", {
      name: /submit edited workflow/i,
    })
    fireEvent.click(submitEdited)
    flush()

    await waitFor(() => expect(mocks.createRecipe).toHaveBeenCalledTimes(1))
    const [savedSpec] = mocks.createRecipe.mock.calls[0]
    expect(savedSpec.name).toBe("Thread babysitter (edited)")
    expect(savedSpec.ownerAgentId).toBe("agent-eng")
    expect(savedSpec.outputRouting.destination).toEqual({
      kind: "owner_thread",
    })
  })

  it("omits ownerAgentId and outputRouting on legacy update proposals lacking them when untouched", async () => {
    const parsed = parseRecipeApprovalProposal(
      makeRawProposal({
        kind: "recipe_update_proposal",
        recipeId: "recipe-legacy-1",
      })
    )!

    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={parsed}
          idempotencyKey="call-legacy-update"
        />
      ))
    )

    fireEvent.click(screen.getByRole("button", { name: /update workflow/i }))
    flush()

    await waitFor(() => expect(mocks.updateRecipe).toHaveBeenCalledTimes(1))
    const [{ spec: savedSpec }] = mocks.updateRecipe.mock.calls[0]
    expect(savedSpec.ownerAgentId).toBeUndefined()
    expect(savedSpec.outputRouting).toBeUndefined()
  })
})
