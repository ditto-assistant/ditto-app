import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush } from "solid-js"
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { FLAG_RECIPE_RUN_APPROVAL_NOTICES } from "@/api/features"
import { featuresQueryKey } from "@/hooks/useFeatures"
import {
  applyChatCardRealtimeEvent,
  CHAT_CARD_UPDATED_EVENT,
  chatCardStateKey,
  clearHydratedChatCardStates,
} from "@/lib/chatCardState"
import { CardChatProvider, CardOutcomeProvider } from "./cardOutcome"
import {
  clearRecipeRunCardDecisions,
  parseRecipeRunProposal,
  RecipeRunProposalCard,
} from "./RecipeRunProposalCard"

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  openWorkflowTarget: vi.fn(),
  reportOutcome: vi.fn(async (..._args: unknown[]) => ({
    ok: { status: "accepted" },
  })),
  setChatCardStatus: vi.fn(
    async (
      ..._args: unknown[]
    ): Promise<{ ok?: { status: string }; err?: unknown }> => ({
      ok: { status: "dismissed" },
    })
  ),
  uid: undefined as string | undefined,
}))
vi.mock("@/api/chatCardOutcome", () => ({
  reportChatCardOutcome: mocks.reportOutcome,
}))
vi.mock("@/api/recipes", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/recipes")>()
  return {
    ...actual,
    setChatCardStatus: mocks.setChatCardStatus,
  }
})
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => (mocks.uid ? { uid: mocks.uid } : null),
  }),
}))
vi.mock("@/hooks/useChatAgentDirectory", () => ({
  refreshAgentDirectoryHeads: vi.fn(async () => {}),
}))
vi.mock("@/hooks/useRecipes", () => ({
  useAnswerRecipeRun: () => ({ isPending: false, mutate: vi.fn() }),
  useRecipeRuns: () => ({ isSuccess: true, data: { runs: [] } }),
  useRunRecipeNow: () => ({ mutate: mocks.mutate }),
  // The run the card follows inline: finished, with one suggested next step.
  useRecipeRunDetail: () => ({
    isSuccess: true,
    data: {
      status: "completed",
      actions: [],
      events: [],
      stepRuns: [
        {
          id: "s1",
          name: "Decide",
          kind: "agentic",
          status: "completed",
          output: {
            summary: "You promised Sam the Q3 deck on the 18th.",
            suggestions: [
              {
                title: "Email Sam the deck",
                reason: "Promised on the 18th; still open.",
                prompt: "Draft an email to Sam with the Q3 deck",
              },
            ],
          },
        },
      ],
    },
  }),
}))
vi.mock("@/components/MarkdownRenderer", () => ({
  default: (props: { children: string }) => <div>{props.children}</div>,
}))
vi.mock("@/components/workflows/workflowNavigation", () => ({
  openWorkflowTarget: mocks.openWorkflowTarget,
}))

const proposal = {
  kind: "recipe_run_proposal" as const,
  status: "awaiting_confirmation",
  recipeId: "recipe-1",
  recipeName: "Triage",
  stepSummary: [],
}

describe("RecipeRunProposalCard workspace scope", () => {
  beforeEach(() => mocks.mutate.mockReset())

  it("keeps a legacy omitted KG distinguishable and fails closed", async () => {
    const parsed = parseRecipeRunProposal(proposal)
    expect(parsed?.kgId).toBeUndefined()
    render(() => <RecipeRunProposalCard proposal={parsed!} />)

    await fireEvent.click(screen.getByRole("button", { name: "Run now" }))
    expect(mocks.mutate).not.toHaveBeenCalled()
    expect(
      screen.getByText("This legacy proposal has no verified workspace.")
    ).toBeInTheDocument()
  })

  it("passes an immutable canonical company KG unchanged", async () => {
    mocks.mutate.mockResolvedValue({})
    render(() => (
      <RecipeRunProposalCard
        proposal={{ ...proposal, kgId: "app_company_group_owner" }}
      />
    ))

    await fireEvent.click(screen.getByRole("button", { name: "Run now" }))
    expect(mocks.mutate).toHaveBeenCalledWith({
      id: "recipe-1",
      kgId: "app_company_group_owner",
      context: undefined,
    })
  })
})

describe("RecipeRunProposalCard after starting", () => {
  beforeEach(() => {
    mocks.mutate.mockReset()
    mocks.openWorkflowTarget.mockReset()
  })

  it("follows the run in the chat: result, next steps, and a link to it", async () => {
    mocks.mutate.mockResolvedValue({ id: "run-7" })
    render(() => <RecipeRunProposalCard proposal={{ ...proposal, kgId: "" }} />)

    await fireEvent.click(screen.getByRole("button", { name: "Run now" }))
    expect(await screen.findByText("Run started")).toBeInTheDocument()
    expect(screen.queryByText(/Settings/)).toBeNull()
    expect(await screen.findByText(/promised Sam the Q3 deck/)).toBeTruthy()
    expect(screen.getByText("Email Sam the deck")).toBeTruthy()
    expect(screen.getByText(/Promised on the 18th; still open/)).toBeTruthy()

    await fireEvent.click(screen.getByRole("button", { name: /Open run/ }))
    expect(mocks.openWorkflowTarget).toHaveBeenCalledWith({
      recipeId: "recipe-1",
      runId: "run-7",
    })
  })

  // DITTO-1227: the card's run was never written into the stored card, so
  // after a reload "Open run" could not open it. The card sends its tool call
  // so the backend records the run against it.
  it("sends its tool call with Run now, so the stored card learns the run", async () => {
    mocks.mutate.mockResolvedValue({ id: "run-8" })
    render(() => (
      <RecipeRunProposalCard
        proposal={{ ...proposal, kgId: "" }}
        toolCallId="toolu_card_1"
      />
    ))

    await fireEvent.click(screen.getByRole("button", { name: "Run now" }))
    expect(mocks.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ id: "recipe-1", toolCallId: "toolu_card_1" })
    )
  })

  it("follows a run stamped while the proposal is still mounted", async () => {
    const [runId, setRunId] = createSignal<string>()
    render(() => (
      <RecipeRunProposalCard
        proposal={{
          ...proposal,
          kgId: "",
          status: runId() ? "started" : proposal.status,
          runId: runId(),
        }}
      />
    ))
    expect(screen.getByRole("button", { name: "Run now" })).toBeInTheDocument()

    setRunId("run-from-other-surface")
    flush()

    expect(screen.queryByRole("button", { name: "Run now" })).toBeNull()
    await fireEvent.click(screen.getByRole("button", { name: "Open run" }))
    expect(mocks.openWorkflowTarget).toHaveBeenCalledWith({
      recipeId: "recipe-1",
      runId: "run-from-other-surface",
    })
  })

  it("never shows the raw error text", async () => {
    mocks.mutate.mockRejectedValue(new Error("pgx: connection refused"))
    render(() => <RecipeRunProposalCard proposal={{ ...proposal, kgId: "" }} />)

    await fireEvent.click(screen.getByRole("button", { name: "Run now" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The run didn't start."
    )
    expect(screen.queryByText(/pgx/)).toBeNull()
  })
})

describe("RecipeRunProposalCard started from the composer", () => {
  it("follows the run from the start, with no Run button to press", () => {
    mocks.mutate.mockReset()
    render(() => (
      <RecipeRunProposalCard
        proposal={{
          ...proposal,
          status: "started",
          kgId: "",
          runId: "run-7",
          stepSummary: ["1. Draft (agentic)"],
        }}
      />
    ))
    expect(screen.getByText("Triage")).toBeTruthy()
    expect(screen.queryByRole("button", { name: /Run now/ })).toBeNull()
    expect(screen.queryByText(/Draft/)).toBeNull()
    expect(screen.getByRole("button", { name: "Open run" })).toBeTruthy()
    expect(mocks.mutate).not.toHaveBeenCalled()
  })

  it("does not offer standing approval when a started legacy proposal omits kgId", () => {
    render(() => (
      <RecipeRunProposalCard
        proposal={{
          ...proposal,
          status: "started",
          kgId: undefined,
          runId: "run-legacy",
        }}
      />
    ))
    expect(screen.queryByRole("button", { name: /always approve/i })).toBeNull()
  })
})

describe("RecipeRunProposalCard multi-click and state sync", () => {
  beforeEach(() => {
    mocks.mutate.mockReset()
    mocks.openWorkflowTarget.mockReset()
    mocks.reportOutcome.mockReset()
    mocks.reportOutcome.mockResolvedValue({ ok: { status: "accepted" } })
    mocks.setChatCardStatus.mockReset()
    mocks.setChatCardStatus.mockResolvedValue({ ok: { status: "dismissed" } })
    mocks.uid = "user-1"
    clearHydratedChatCardStates()
    clearRecipeRunCardDecisions()
  })

  it("handles three separate Run cards in one turn without dropping notices or reverting state on WS frames or remounts", async () => {
    const qc = new QueryClient()
    qc.setQueryData(featuresQueryKey("user-1"), {
      features: { [FLAG_RECIPE_RUN_APPROVAL_NOTICES]: true },
    })

    const cardIds = ["code:call-1:1", "code:call-1:2", "code:call-1:3"]
    mocks.mutate
      .mockResolvedValueOnce({ id: "run-1" })
      .mockResolvedValueOnce({ id: "run-2" })
      .mockResolvedValueOnce({ id: "run-3" })

    const view = render(() => (
      <QueryClientProvider client={qc}>
        <CardChatProvider sessionId={() => "main"}>
          <div>
            {cardIds.map((tcId) => (
              <CardOutcomeProvider
                scope={{ kind: "recipe_run_proposal", toolCallId: tcId }}
              >
                <RecipeRunProposalCard
                  proposal={{
                    ...proposal,
                    kgId: "",
                    recipeName: "Digest workflow",
                  }}
                  toolCallId={tcId}
                />
              </CardOutcomeProvider>
            ))}
          </div>
        </CardChatProvider>
      </QueryClientProvider>
    ))

    const buttons = screen.getAllByRole("button", { name: "Run now" })
    expect(buttons).toHaveLength(3)
    for (const btn of buttons) {
      await fireEvent.click(btn)
    }

    expect(mocks.mutate).toHaveBeenCalledTimes(3)
    expect(mocks.mutate.mock.calls.map((c) => c[0].toolCallId)).toEqual(cardIds)
    await vi.waitFor(() => {
      expect(mocks.reportOutcome).toHaveBeenCalledTimes(3)
      expect(screen.getAllByText("Run started")).toHaveLength(3)
    })
    expect(mocks.reportOutcome.mock.calls.map((c) => c[1])).toEqual(cardIds)

    // Simulate realtime WS frames: authoritative "started" followed by a
    // status "approved" frame without runId (must never reset the card).
    for (let i = 0; i < cardIds.length; i++) {
      const tcId = cardIds[i]!
      applyChatCardRealtimeEvent(
        {
          type: CHAT_CARD_UPDATED_EVENT,
          topic: "thread:user-1\x00main",
          eventID: String(i + 1),
          id: chatCardStateKey(tcId),
          clientMessageID: "",
          messageID: "",
          streamID: "",
          graphID: "",
          threadID: "main",
          status: "started",
          seq: 0,
          sequence: 0,
          agentID: "main",
          authorUID: "user-1",
          agentTitle: "",
          role: "",
          content: "",
          error: "",
          code: "",
          retryable: false,
          createdAt: "",
          updatedAt: "",
          failedAt: "",
          data: {
            cardKey: chatCardStateKey(tcId),
            kind: "recipe_run_proposal",
            cardId: tcId,
            status: "started",
            recipeId: "recipe-1",
            runId: `run-${i + 1}`,
          },
        },
        "user-1",
        qc
      )
    }
    flush()
    expect(screen.queryByRole("button", { name: "Run now" })).toBeNull()

    // Remount with stale "approved" proposal envelope and no runId: card must
    // still render terminal "Run started" and open its exact runId.
    view.unmount()
    render(() => (
      <QueryClientProvider client={qc}>
        <CardChatProvider sessionId={() => "main"}>
          <CardOutcomeProvider
            scope={{ kind: "recipe_run_proposal", toolCallId: cardIds[1] }}
          >
            <RecipeRunProposalCard
              proposal={{
                ...proposal,
                kgId: "",
                status: "approved",
                recipeName: "Digest workflow",
              }}
              toolCallId={cardIds[1]}
            />
          </CardOutcomeProvider>
        </CardChatProvider>
      </QueryClientProvider>
    ))
    expect(screen.queryByRole("button", { name: "Run now" })).toBeNull()
    expect(screen.getByText("Run started")).toBeInTheDocument()
    await fireEvent.click(screen.getByRole("button", { name: "Open run" }))
    expect(mocks.openWorkflowTarget).toHaveBeenCalledWith({
      recipeId: "recipe-1",
      runId: "run-2",
    })
  })

  it("ignores rapid repeated clicks on the same Run card while in flight", async () => {
    const qc = new QueryClient()
    qc.setQueryData(featuresQueryKey("user-1"), {
      features: { [FLAG_RECIPE_RUN_APPROVAL_NOTICES]: true },
    })

    let resolveRun!: (value: { id: string }) => void
    mocks.mutate.mockImplementation(
      () =>
        new Promise<{ id: string }>((resolve) => {
          resolveRun = resolve
        })
    )

    render(() => (
      <QueryClientProvider client={qc}>
        <CardChatProvider sessionId={() => "main"}>
          <CardOutcomeProvider
            scope={{
              kind: "recipe_run_proposal",
              toolCallId: "code:call-dup:1",
            }}
          >
            <RecipeRunProposalCard
              proposal={{ ...proposal, kgId: "" }}
              toolCallId="code:call-dup:1"
            />
          </CardOutcomeProvider>
        </CardChatProvider>
      </QueryClientProvider>
    ))

    const runBtn = screen.getByRole("button", { name: "Run now" })
    // Fire two clicks synchronously before the promise resolves.
    void fireEvent.click(runBtn)
    void fireEvent.click(runBtn)
    expect(mocks.mutate).toHaveBeenCalledTimes(1)

    resolveRun({ id: "run-once" })
    expect(await screen.findByText("Run started")).toBeInTheDocument()
    expect(mocks.reportOutcome).toHaveBeenCalledTimes(1)
  })

  it("persists dismissal when recipe_run_approval_notices is enabled and skips persistence when off", async () => {
    const qcOff = new QueryClient()
    const offView = render(() => (
      <QueryClientProvider client={qcOff}>
        <CardChatProvider sessionId={() => "main"}>
          <CardOutcomeProvider
            scope={{
              kind: "recipe_run_proposal",
              toolCallId: "code:call-off:1",
            }}
          >
            <RecipeRunProposalCard
              proposal={{ ...proposal, kgId: "" }}
              toolCallId="code:call-off:1"
            />
          </CardOutcomeProvider>
        </CardChatProvider>
      </QueryClientProvider>
    ))
    await fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
    expect(mocks.setChatCardStatus).not.toHaveBeenCalled()
    offView.unmount()

    const qcOn = new QueryClient()
    qcOn.setQueryData(featuresQueryKey("user-1"), {
      features: { [FLAG_RECIPE_RUN_APPROVAL_NOTICES]: true },
    })
    const reported = Promise.withResolvers<void>()
    mocks.reportOutcome.mockImplementationOnce(async () => {
      reported.resolve()
      return { ok: { status: "accepted" } }
    })
    render(() => (
      <QueryClientProvider client={qcOn}>
        <CardChatProvider sessionId={() => "main"}>
          <CardOutcomeProvider
            scope={{
              kind: "recipe_run_proposal",
              toolCallId: "code:call-on:1",
            }}
          >
            <RecipeRunProposalCard
              proposal={{ ...proposal, kgId: "" }}
              toolCallId="code:call-on:1"
            />
          </CardOutcomeProvider>
        </CardChatProvider>
      </QueryClientProvider>
    ))
    await fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
    expect(mocks.setChatCardStatus).toHaveBeenCalledWith(
      "user-1",
      "code:call-on:1",
      { status: "dismissed" }
    )
    await reported.promise
    expect(mocks.reportOutcome).toHaveBeenCalledWith(
      "user-1",
      "code:call-on:1",
      expect.objectContaining({ decision: "dismissed" })
    )
  })

  it("surfaces a retryable error and restores Dismiss when dismissal persistence fails", async () => {
    const qc = new QueryClient()
    qc.setQueryData(featuresQueryKey("user-1"), {
      features: { [FLAG_RECIPE_RUN_APPROVAL_NOTICES]: true },
    })
    const reported = Promise.withResolvers<void>()
    mocks.reportOutcome.mockImplementationOnce(async () => {
      reported.resolve()
      return { ok: { status: "accepted" } }
    })
    mocks.setChatCardStatus
      .mockResolvedValueOnce({ err: new Error("write failed") })
      .mockResolvedValueOnce({ ok: { status: "dismissed" } })

    render(() => (
      <QueryClientProvider client={qc}>
        <CardChatProvider sessionId={() => "main"}>
          <CardOutcomeProvider
            scope={{
              kind: "recipe_run_proposal",
              toolCallId: "code:call-dismiss-err:1",
            }}
          >
            <RecipeRunProposalCard
              proposal={{ ...proposal, kgId: "" }}
              toolCallId="code:call-dismiss-err:1"
            />
          </CardOutcomeProvider>
        </CardChatProvider>
      </QueryClientProvider>
    ))

    await fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The dismissal couldn't be saved. Please try again."
    )
    expect(mocks.reportOutcome).not.toHaveBeenCalled()

    // User can retry Dismiss after failure and succeed.
    await fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
    expect(await screen.findByText("Dismissed")).toBeInTheDocument()
    await reported.promise
    expect(mocks.reportOutcome).toHaveBeenCalledTimes(1)
  })

  it("reconciles to started when dismissal races with an already-applied persisted card", async () => {
    const qc = new QueryClient()
    qc.setQueryData(featuresQueryKey("user-1"), {
      features: { [FLAG_RECIPE_RUN_APPROVAL_NOTICES]: true },
    })
    const settled = Promise.withResolvers<void>()
    mocks.setChatCardStatus.mockImplementationOnce(async () => {
      queueMicrotask(() => settled.resolve())
      return { ok: { status: "applied" } }
    })

    render(() => (
      <QueryClientProvider client={qc}>
        <CardChatProvider sessionId={() => "main"}>
          <CardOutcomeProvider
            scope={{
              kind: "recipe_run_proposal",
              toolCallId: "code:call-dismiss-applied:1",
            }}
          >
            <RecipeRunProposalCard
              proposal={{ ...proposal, kgId: "" }}
              toolCallId="code:call-dismiss-applied:1"
            />
          </CardOutcomeProvider>
        </CardChatProvider>
      </QueryClientProvider>
    ))

    await fireEvent.click(screen.getByRole("button", { name: "Dismiss" }))
    await settled.promise
    expect(await screen.findByText("Run started")).toBeInTheDocument()
    expect(mocks.reportOutcome).not.toHaveBeenCalled()
  })

  it("renders a superseded proposal as terminal without offering Run now", () => {
    const qc = new QueryClient()
    qc.setQueryData(featuresQueryKey("user-1"), {
      features: { [FLAG_RECIPE_RUN_APPROVAL_NOTICES]: true },
    })
    render(() => (
      <QueryClientProvider client={qc}>
        <RecipeRunProposalCard
          proposal={{ ...proposal, kgId: "", status: "superseded" }}
          toolCallId="code:call-superseded:1"
        />
      </QueryClientProvider>
    ))
    expect(screen.queryByRole("button", { name: "Run now" })).toBeNull()
    expect(screen.getByText("Dismissed")).toBeInTheDocument()
  })
})
