import { createSignal, flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"

import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  uid: "u1" as string | undefined,
  mutate: vi.fn(),
  createAutomation: vi.fn(),
  refreshDecision: vi.fn(),
  editSubmit: undefined as
    | ((spec: RecipeWriteSpec) => Promise<void>)
    | undefined,
  byKeyData: undefined as unknown,
  byKeyPending: false,
  cardStatus: undefined as
    | {
        status: "pending" | "applying" | "dismissed" | "applied"
        recipeId?: string
      }
    | undefined,
  cardStatusError: false,
  recordDecision: vi.fn(),
  decisionLookup: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => (mocks.uid ? { uid: mocks.uid } : null) }),
}))

vi.mock("@/hooks/useChatCardDecision", () => ({
  useChatCardDecision: (key: () => string | undefined) => {
    mocks.decisionLookup(key())
    const [status, setStatus] = createSignal(mocks.cardStatus)
    mocks.refreshDecision.mockImplementation((next) => setStatus(next))
    return {
      get isSuccess() {
        return status() !== undefined
      },
      isRefetchError: false,
      get isError() {
        return mocks.cardStatusError
      },
      get data() {
        return status()
      },
    }
  },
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
  useRecordChatCardDecision: () => mocks.recordDecision,
}))

vi.mock("@/hooks/useAutomations", () => ({
  useAutomationsList: () => ({ isSuccess: true, data: undefined }),
  useSetAutomationEnabled: () => ({ isPending: false, mutate: vi.fn() }),
  useAutomationByKey: () => ({ isSuccess: true, data: undefined }),
  useCreateAutomation: () => ({
    isPending: false,
    mutate: mocks.createAutomation,
  }),
  useUpdateAutomation: () => ({ isPending: false, mutate: vi.fn() }),
  useDeleteAutomation: () => ({ isPending: false, mutate: vi.fn() }),
}))

vi.mock("@/components/recipes/RecipeForm", () => ({
  RecipeForm: (props: {
    onSubmit?: (spec: RecipeWriteSpec) => Promise<void>
  }) => {
    mocks.editSubmit = props.onSubmit
    return null
  },
}))

import {
  __resetSupersededProposals,
  RecipeApprovalCard,
} from "./RecipeApprovalCard"
import type { JSX } from "@solidjs/web"
import type { RecipeWriteSpec } from "@/api/recipes"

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
    mocks.uid = "u1"
    mocks.mutate.mockReset()
    mocks.createAutomation.mockReset()
    mocks.refreshDecision.mockReset()
    mocks.editSubmit = undefined
    mocks.byKeyData = undefined
    mocks.byKeyPending = false
    mocks.cardStatus = undefined
    mocks.cardStatusError = false
    mocks.recordDecision.mockReset()
    mocks.decisionLookup.mockReset()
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

  it("rejects an edit submission after a refreshed ledger dismissal", async () => {
    mocks.cardStatus = { status: "pending" }
    mocks.mutate.mockResolvedValue({ id: "recipe-dismissed" })
    mocks.createAutomation.mockResolvedValue({ id: "schedule-dismissed" })
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{
            ...proposal,
            authoringOperationId: "op-dismiss-edit",
            schedule: {
              runMode: "cron",
              cronExpr: "0 9 * * *",
              timezone: "UTC",
            },
          }}
          idempotencyKey="edit-before-dismiss"
        />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: /^edit$/i }))
    flush()
    expect(mocks.editSubmit).toBeTypeOf("function")
    mocks.refreshDecision({ status: "dismissed" })
    flush()
    await expect(mocks.editSubmit!(proposal.spec)).rejects.toThrow(/dismissed/i)
    await expect(mocks.editSubmit!(proposal.spec)).rejects.toThrow(/dismissed/i)
    expect(mocks.mutate).not.toHaveBeenCalled()
    expect(mocks.createAutomation).not.toHaveBeenCalled()
    expect(mocks.recordDecision).not.toHaveBeenCalled()
  })

  it.each([undefined, "workflow-authoring:conflicting-call-context"])(
    "uses one authoring save, schedule and ledger key across copies (caller key=%s)",
    async (operationKey) => {
      mocks.cardStatus = { status: "pending" }
      const operationId = "7fa8acdd-cd46-4352-bb87-a06587a6267f"
      const key = `workflow-authoring:${operationId}`
      let finish!: (recipe: { id: string }) => void
      mocks.mutate.mockReturnValue(
        new Promise<{ id: string }>((resolve) => {
          finish = resolve
        })
      )
      mocks.createAutomation.mockResolvedValue({ id: "shared-schedule" })
      const authored = {
        ...proposal,
        authoringOperationId: operationId,
        schedule: {
          runMode: "cron" as const,
          cronExpr: "0 9 * * *",
          timezone: "UTC",
        },
      }
      render(
        withQuery(() => (
          <>
            <RecipeApprovalCard
              proposal={authored}
              idempotencyKey="replay-a"
              operationKey={operationKey}
            />
            <RecipeApprovalCard
              proposal={authored}
              idempotencyKey="replay-b"
              operationKey={operationKey}
            />
          </>
        ))
      )
      const buttons = screen.getAllByRole("button", { name: /save workflow/i })
      fireEvent.click(buttons[0])
      flush()
      try {
        fireEvent.click(buttons[1])
        expect(mocks.mutate).toHaveBeenCalledTimes(1)
        expect(mocks.mutate.mock.calls[0][0].idempotencyKey).toBe(key)
        expect(mocks.decisionLookup.mock.calls.map(([id]) => id)).toEqual([
          key,
          key,
        ])
        for (const button of screen.getAllByRole("button", { name: /saving/i }))
          expect(button).toBeDisabled()
      } finally {
        finish({ id: "shared-recipe" })
      }
      await waitFor(() =>
        expect(mocks.recordDecision).toHaveBeenCalledWith(
          key,
          {
            status: "applied",
            recipeId: "shared-recipe",
            automationId: "shared-schedule",
          },
          true
        )
      )
      expect(mocks.createAutomation).toHaveBeenCalledTimes(1)
      expect(mocks.createAutomation.mock.calls[0][0].idempotencyKey).toBe(
        `${key}:schedule`
      )
    }
  )

  it("blocks actions until an async card's decision is known", () => {
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{
            ...proposal,
            authoringOperationId: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
          }}
          idempotencyKey="call-loading"
        />
      ))
    )
    expect(
      screen.getByRole("button", { name: /save workflow/i })
    ).toBeDisabled()
    expect(screen.getByRole("button", { name: /don.t save/i })).toBeDisabled()
  })

  it.each([false, true])(
    "blocks Edit while decision status is unavailable (error=%s)",
    (failed) => {
      mocks.cardStatusError = failed
      render(
        withQuery(() => (
          <RecipeApprovalCard
            proposal={{ ...proposal, authoringOperationId: "op-edit" }}
            idempotencyKey="edit-loading"
          />
        ))
      )
      expect(screen.getByRole("button", { name: /^edit$/i })).toBeDisabled()
      expect(
        screen.getByRole("button", { name: /save workflow/i })
      ).toBeDisabled()
      expect(screen.getByRole("button", { name: /don.t save/i })).toBeDisabled()
      expect(
        screen.getByText(
          failed
            ? /could not check this workflow/i
            : /checking workflow status/i
        )
      ).toBeInTheDocument()
    }
  )

  it("enables Edit after an async decision is known", () => {
    mocks.cardStatus = { status: "pending" }
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{ ...proposal, authoringOperationId: "op-edit-ready" }}
          idempotencyKey="edit-ready"
        />
      ))
    )
    expect(screen.getByRole("button", { name: /^edit$/i })).toBeEnabled()
  })

  it("announces dismissal instead of saving and blocks conflicting copies", async () => {
    mocks.cardStatus = { status: "pending" }
    let finish!: () => void
    mocks.recordDecision.mockReturnValue(
      new Promise<void>((resolve) => {
        finish = resolve
      })
    )
    render(
      withQuery(() => (
        <>
          <RecipeApprovalCard
            proposal={{ ...proposal, authoringOperationId: "op-dismiss" }}
            idempotencyKey="dismiss-a"
            operationKey="workflow-authoring:op-dismiss"
          />
          <RecipeApprovalCard
            proposal={{ ...proposal, authoringOperationId: "op-dismiss" }}
            idempotencyKey="dismiss-b"
            operationKey="workflow-authoring:op-dismiss"
          />
        </>
      ))
    )
    fireEvent.click(screen.getAllByRole("button", { name: /don.t save/i })[0])
    flush()
    try {
      expect(screen.queryAllByText(/^saving…$/i)).toHaveLength(0)
      const buttons = screen.getAllByRole("button", { name: /dismissing/i })
      expect(buttons).toHaveLength(2)
      for (const button of buttons) expect(button).toBeDisabled()
      for (const button of screen.getAllByRole("button", {
        name: /save workflow|^edit$/i,
      }))
        expect(button).toBeDisabled()
      fireEvent.click(buttons[1])
      expect(mocks.recordDecision).toHaveBeenCalledTimes(1)
      expect(mocks.mutate).not.toHaveBeenCalled()
    } finally {
      finish()
    }
    await waitFor(() =>
      expect(screen.getAllByText(/not saved/i)).toHaveLength(2)
    )
  })

  it("explains a concurrent dismissal to an already-open editor", async () => {
    mocks.cardStatus = { status: "pending" }
    let finish!: () => void
    mocks.recordDecision.mockReturnValue(
      new Promise<void>((resolve) => {
        finish = resolve
      })
    )
    const authored = {
      ...proposal,
      authoringOperationId: "op-concurrent-dismiss",
    }
    render(
      withQuery(() => (
        <>
          <RecipeApprovalCard proposal={authored} idempotencyKey="edit-copy" />
          <RecipeApprovalCard
            proposal={authored}
            idempotencyKey="dismiss-copy"
          />
        </>
      ))
    )
    fireEvent.click(screen.getAllByRole("button", { name: /^edit$/i })[0])
    flush()
    const submit = mocks.editSubmit!
    expect(submit).toBeTypeOf("function")
    fireEvent.click(screen.getByRole("button", { name: /don.t save/i }))
    flush()
    try {
      await expect(submit(proposal.spec)).rejects.toThrow(
        "Could not save your choice. Try again."
      )
      expect(mocks.mutate).not.toHaveBeenCalled()
      expect(mocks.createAutomation).not.toHaveBeenCalled()
      expect(mocks.recordDecision).toHaveBeenCalledTimes(1)
    } finally {
      finish()
    }
    await waitFor(() =>
      expect(screen.getByText(/not saved/i)).toBeInTheDocument()
    )
  })

  it("asks signed-out viewers to sign in while keeping authoring actions blocked", () => {
    mocks.uid = undefined
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{ ...proposal, authoringOperationId: "op-signed-out" }}
          idempotencyKey="signed-out-call"
        />
      ))
    )
    expect(
      screen.getByText(/sign in to check this workflow/i)
    ).toBeInTheDocument()
    expect(
      screen.queryByText(/checking workflow status/i)
    ).not.toBeInTheDocument()
    for (const button of screen.getAllByRole("button", {
      name: /save workflow|^edit$|don.t save/i,
    }))
      expect(button).toBeDisabled()
    expect(mocks.mutate).not.toHaveBeenCalled()
    expect(mocks.recordDecision).not.toHaveBeenCalled()
  })

  it("restores an async card's dismissed state from the decision ledger", () => {
    mocks.cardStatus = { status: "dismissed" }
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{
            ...proposal,
            authoringOperationId: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
          }}
          idempotencyKey="call-ledger"
        />
      ))
    )
    expect(screen.getByText(/not saved/i)).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /save workflow/i })
    ).not.toBeInTheDocument()
  })

  it("keeps an async card locked while its durable apply is in progress", () => {
    mocks.cardStatus = { status: "applying" }
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{
            ...proposal,
            authoringOperationId: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
          }}
          idempotencyKey="call-applying"
        />
      ))
    )
    expect(screen.getByRole("button", { name: /saving/i })).toBeDisabled()
    expect(screen.getByRole("button", { name: /don.t save/i })).toBeDisabled()
    expect(screen.getByRole("button", { name: /^edit$/i })).toBeDisabled()
    expect(mocks.mutate).not.toHaveBeenCalled()
    expect(mocks.recordDecision).not.toHaveBeenCalled()
  })

  it("requests an append-only decision for an async card", async () => {
    mocks.cardStatus = { status: "pending" }
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{
            ...proposal,
            authoringOperationId: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
          }}
          idempotencyKey="call-append-only"
        />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: /don.t save/i }))
    expect(mocks.decisionLookup).toHaveBeenCalledWith(
      "workflow-authoring:7fa8acdd-cd46-4352-bb87-a06587a6267f"
    )
    await waitFor(() =>
      expect(mocks.recordDecision).toHaveBeenCalledWith(
        "workflow-authoring:7fa8acdd-cd46-4352-bb87-a06587a6267f",
        { status: "dismissed" },
        true
      )
    )
  })

  it("keeps a dismissal retryable if its decision could not be saved", async () => {
    mocks.cardStatus = { status: "pending" }
    mocks.recordDecision.mockRejectedValueOnce(new Error("offline"))
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{
            ...proposal,
            authoringOperationId: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
          }}
          idempotencyKey="call-offline-dismiss"
        />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: /don.t save/i }))
    expect(
      await screen.findByText(/could not save your choice/i)
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /don.t save/i })
    ).not.toBeDisabled()
  })

  it("reports a saved workflow accurately if its decision record fails", async () => {
    mocks.cardStatus = { status: "pending" }
    mocks.mutate.mockResolvedValue({ id: "recipe-1" })
    mocks.recordDecision.mockRejectedValueOnce(new Error("offline"))
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{
            ...proposal,
            authoringOperationId: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
          }}
          idempotencyKey="call-offline-apply"
          operationKey="workflow-authoring:abc"
        />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: /save workflow/i }))
    expect(
      await screen.findByText(
        /workflow saved, but your choice could not be recorded/i
      )
    ).toBeInTheDocument()
    expect(mocks.mutate).toHaveBeenCalledTimes(1)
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
