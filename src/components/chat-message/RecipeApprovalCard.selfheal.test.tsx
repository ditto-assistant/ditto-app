import { createSignal, flush } from "solid-js"
import { DittoHTTPError } from "@/types/errors"
import { notifyError } from "@/lib/errors"
/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"

import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  readActor: () => "u1" as string | undefined,
  refreshActor: (_uid: string | undefined) => {},
  mutate: vi.fn(),
  createAutomation: vi.fn(),
  refreshDecision: vi.fn(),
  refetchDecision: vi.fn(),
  editSubmit: undefined as
    | ((spec: RecipeWriteSpec) => Promise<void>)
    | undefined,
  byKeyData: undefined as unknown,
  byKeyPending: false,
  cardStatus: undefined as
    | {
        status: "pending" | "applying" | "dismissed" | "applied" | "superseded"
        recipeId?: string
      }
    | undefined,
  cardStatusError: false,
  recordDecision: vi.fn(),
  decideAuthoring: vi.fn(),
  updateRecipe: vi.fn(),
  runNow: vi.fn(),
  decisionLookup: vi.fn(),
}))

vi.mock("@/lib/errors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/errors")>()),
  notifyError: vi.fn(),
  toUserFacingError: () => ({
    message: "Could not save this workflow. Try again.",
  }),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => {
      const uid = mocks.readActor()
      return uid ? { uid } : null
    },
  }),
}))
vi.mock("@/hooks/useChatAgents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useChatAgents")>()),
  useChatAgents: () => ({ isSuccess: true, data: { agents: [] } }),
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
      refetch: mocks.refetchDecision,
    }
  },
}))

vi.mock("@/hooks/useRecipes", () => ({
  useDeleteRecipe: () => ({ mutate: vi.fn(), isPending: false }),
  useRecipe: () => ({
    isSuccess: false,
    isError: false,
    isFetching: false,
    error: null,
    data: undefined,
  }),
  useRecipesList: () => ({ isSuccess: true, data: undefined }),
  useCreateRecipe: () => ({
    isPending: false,
    mutate: mocks.mutate,
  }),
  useUpdateRecipe: () => ({ isPending: false, mutate: mocks.updateRecipe }),
  useRunRecipeNow: () => ({ isPending: false, mutate: mocks.runNow }),
  useRecipeRunDetail: () => ({
    isSuccess: true,
    isError: false,
    dataUpdatedAt: 1,
    status: "success",
    fetchStatus: "idle",
    data: {
      id: "run-1",
      recipeId: "graph-workflow",
      userId: "u1",
      kgId: "app_team_owner",
      status: "running",
      trigger: "manual",
      createdAt: "2026-11-12T10:00:00Z",
      stepRuns: [],
      actions: [],
      events: [],
    },
  }),
  useRecipeRuns: () => ({ isSuccess: true, data: { runs: [] } }),
  useAnswerRecipeRun: () => ({ isPending: false, mutate: vi.fn() }),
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
  useDecideWorkflowAuthoring: () => mocks.decideAuthoring,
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
  AUTHORING_DECISION_TIMEOUT_MS,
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

const definitiveAuthoringError = () =>
  new DittoHTTPError(400, "Check the workflow", {
    payload: { code: "workflow_decision_invalid" },
  })

describe("RecipeApprovalCard self-heal", () => {
  beforeEach(() => {
    __resetSupersededProposals()
    vi.mocked(notifyError).mockClear()
    const [actor, setActor] = createSignal<string | undefined>("u1")
    mocks.readActor = actor
    mocks.refreshActor = setActor
    mocks.mutate.mockReset()
    mocks.createAutomation.mockReset()
    mocks.refreshDecision.mockReset()
    mocks.refetchDecision.mockReset().mockResolvedValue({ isSuccess: false })
    mocks.editSubmit = undefined
    mocks.byKeyData = undefined
    mocks.byKeyPending = false
    mocks.cardStatus = undefined
    mocks.cardStatusError = false
    mocks.recordDecision.mockReset()
    mocks.updateRecipe.mockReset()
    mocks.runNow.mockReset().mockResolvedValue({ id: "run-1" })
    mocks.decideAuthoring
      .mockReset()
      .mockImplementation(async (_id, request) => ({
        status: request.choice === "dismiss" ? "dismissed" : "applied",
        accepted: true,
        ...(request.choice === "apply"
          ? { recipeId: "shared-recipe", automationId: "shared-schedule" }
          : {}),
      }))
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
      ownerAgentId: "main",
      outputRouting: {
        destination: { kind: "owner_thread" },
        wake: { mode: "on_action_needed", allowStepOverride: true },
      },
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
    // The editor loads when Edit is chosen (DITTO-2802).
    await waitFor(() => expect(mocks.editSubmit).toBeTypeOf("function"))
    mocks.refreshDecision({ status: "dismissed" })
    flush()
    await expect(mocks.editSubmit!(proposal.spec)).rejects.toThrow(/dismissed/i)
    await expect(mocks.editSubmit!(proposal.spec)).rejects.toThrow(/dismissed/i)
    expect(mocks.mutate).not.toHaveBeenCalled()
    expect(mocks.createAutomation).not.toHaveBeenCalled()
    expect(mocks.recordDecision).not.toHaveBeenCalled()
  })

  it.each([undefined, "workflow-authoring:conflicting-call-context"])(
    "uses one server transaction across copies (caller key=%s)",
    async (operationKey) => {
      mocks.cardStatus = { status: "pending" }
      const operationId = "7fa8acdd-cd46-4352-bb87-a06587a6267f"
      const key = `workflow-authoring:${operationId}`
      let finish!: (value: unknown) => void
      mocks.decideAuthoring.mockReturnValue(
        new Promise((resolve) => {
          finish = resolve
        })
      )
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
      fireEvent.click(buttons[1])
      expect(mocks.decideAuthoring).toHaveBeenCalledTimes(1)
      expect(mocks.decideAuthoring).toHaveBeenCalledWith(operationId, {
        choice: "apply",
        approval: expect.objectContaining({
          workflow: expect.objectContaining({ name: "Email summary" }),
          scheduleAction: "set",
          schedule: expect.objectContaining({
            idempotencyKey: `${key}:schedule`,
            cronExpr: "0 9 * * *",
          }),
          recipeId: "",
          automationId: "",
        }),
      })
      expect(mocks.decisionLookup.mock.calls.map(([id]) => id)).toEqual([
        key,
        key,
      ])
      expect(mocks.mutate).not.toHaveBeenCalled()
      expect(mocks.updateRecipe).not.toHaveBeenCalled()
      expect(mocks.createAutomation).not.toHaveBeenCalled()
      expect(mocks.recordDecision).not.toHaveBeenCalled()
      finish({
        status: "applied",
        accepted: true,
        recipeId: "shared-recipe",
        automationId: "shared-schedule",
      })
      await waitFor(() =>
        expect(screen.getAllByRole("button", { name: /^open$/i })).toHaveLength(
          2
        )
      )
    }
  )

  it("does not create anything when Dismiss won on another client", async () => {
    mocks.cardStatus = { status: "pending" }
    mocks.decideAuthoring.mockResolvedValueOnce({
      status: "dismissed",
      accepted: false,
    })
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{
            ...proposal,
            authoringOperationId: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
          }}
          idempotencyKey="competing-apply"
        />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: /save workflow/i }))
    await waitFor(() =>
      expect(screen.getByText(/not saved/i)).toBeInTheDocument()
    )
    expect(mocks.mutate).not.toHaveBeenCalled()
    expect(mocks.updateRecipe).not.toHaveBeenCalled()
    expect(mocks.createAutomation).not.toHaveBeenCalled()
    expect(mocks.recordDecision).not.toHaveBeenCalled()
  })

  it("resumes stored edits after reload without re-sending or reconstructing approval", async () => {
    mocks.cardStatus = { status: "applying" }
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{
            ...proposal,
            authoringOperationId: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
          }}
          idempotencyKey="reload-apply"
        />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: /finish saving/i }))
    await waitFor(() =>
      expect(mocks.decideAuthoring).toHaveBeenCalledWith(
        "7fa8acdd-cd46-4352-bb87-a06587a6267f",
        { choice: "apply" }
      )
    )
    expect(mocks.mutate).not.toHaveBeenCalled()
    expect(mocks.createAutomation).not.toHaveBeenCalled()
  })

  it("resumes a durable approval even when the original proposal lacks a required input", async () => {
    mocks.cardStatus = { status: "applying" }
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{
            ...proposal,
            authoringOperationId: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
            spec: {
              ...proposal.spec,
              inputSchema: [
                {
                  name: "recipient",
                  label: "Recipient",
                  type: "string",
                  required: true,
                  description: "",
                },
              ],
            },
          }}
          idempotencyKey="reload-edited-approval"
        />
      ))
    )
    const resume = screen.getByRole("button", { name: /finish saving/i })
    expect(resume).not.toBeDisabled()
    expect(screen.getByRole("button", { name: /^edit$/i })).toBeDisabled()
    expect(screen.getByRole("button", { name: /don.t save/i })).toBeDisabled()
    fireEvent.click(resume)
    await waitFor(() =>
      expect(mocks.decideAuthoring).toHaveBeenCalledWith(
        "7fa8acdd-cd46-4352-bb87-a06587a6267f",
        { choice: "apply" }
      )
    )
    expect(mocks.mutate).not.toHaveBeenCalled()
    expect(mocks.createAutomation).not.toHaveBeenCalled()
  })

  it("sends captured update versions and explicit schedule removal in one approval", async () => {
    mocks.cardStatus = { status: "pending" }
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{
            ...proposal,
            kind: "recipe_update_proposal",
            authoringOperationId: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
            recipeId: "existing-recipe",
            recipeUpdatedAt: "2026-11-12T10:00:00.123456Z",
            automationId: "existing-schedule",
            automationUpdatedAt: "2026-11-12T10:01:00.123456Z",
            scheduleAction: "clear",
          }}
          idempotencyKey="update-apply"
        />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: /update workflow/i }))
    await waitFor(() =>
      expect(mocks.decideAuthoring).toHaveBeenCalledWith(
        "7fa8acdd-cd46-4352-bb87-a06587a6267f",
        {
          choice: "apply",
          approval: expect.objectContaining({
            recipeId: "existing-recipe",
            recipeUpdatedAt: "2026-11-12T10:00:00.123456Z",
            automationId: "existing-schedule",
            automationUpdatedAt: "2026-11-12T10:01:00.123456Z",
            scheduleAction: "clear",
            schedule: null,
          }),
        }
      )
    )
    expect(mocks.updateRecipe).not.toHaveBeenCalled()
    expect(mocks.createAutomation).not.toHaveBeenCalled()
    expect(mocks.recordDecision).not.toHaveBeenCalled()
  })

  it("ignores a legacy saved-recipe cache while the authoritative decision is pending", () => {
    mocks.cardStatus = { status: "pending" }
    mocks.byKeyData = { id: "unrelated-save", name: "Email summary" }
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{
            ...proposal,
            authoringOperationId: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
          }}
        />
      ))
    )
    expect(
      screen.getByRole("button", { name: /save workflow/i })
    ).toBeInTheDocument()
    expect(screen.queryByText(/workflow saved/i)).not.toBeInTheDocument()
  })

  it("runs an applied authoring workflow in its original graph", async () => {
    mocks.cardStatus = { status: "applied", recipeId: "graph-workflow" }
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{
            ...proposal,
            authoringOperationId: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
            kgId: "app_team_owner",
          }}
        />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: /run now/i }))
    await waitFor(() =>
      expect(mocks.runNow).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "graph-workflow",
          kgId: "app_team_owner",
        })
      )
    )
    expect(await screen.findByText("Running…")).toBeInTheDocument()
  })

  it("honors a server supersession over stale local history", () => {
    mocks.cardStatus = { status: "superseded" }
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{
            ...proposal,
            authoringOperationId: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
          }}
        />
      ))
    )
    expect(screen.getByText(/replaced by a newer version/i)).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /save workflow/i })
    ).not.toBeInTheDocument()
  })

  it("keeps actions closed when a status refresh failed despite stale pending data", () => {
    mocks.cardStatus = { status: "pending" }
    mocks.cardStatusError = true
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{
            ...proposal,
            authoringOperationId: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
          }}
        />
      ))
    )
    for (const button of screen.getAllByRole("button", {
      name: /save workflow|^edit$|don.t save/i,
    }))
      expect(button).toBeDisabled()
    expect(
      screen.getByText(/could not check this workflow/i)
    ).toBeInTheDocument()
  })

  it.each([
    ["apply", "actor", "resolve"],
    ["apply", "actor", "reject"],
    ["dismiss", "actor", "resolve"],
    ["dismiss", "actor", "reject"],
    ["apply", "operation", "resolve"],
    ["apply", "operation", "reject"],
    ["dismiss", "operation", "resolve"],
    ["dismiss", "operation", "reject"],
  ] as const)(
    "cleans only the original %s progress after %s switches and requests %s",
    async (choice, scope, outcome) => {
      mocks.cardStatus = { status: "pending" }
      let resolve!: (value: unknown) => void
      let reject!: (error: Error) => void
      mocks.decideAuthoring.mockReturnValueOnce(
        new Promise((done, fail) => {
          resolve = done
          reject = fail
        })
      )
      const firstId = "7fa8acdd-cd46-4352-bb87-a06587a6267f"
      const [operation, setOperation] = createSignal(firstId)
      render(
        withQuery(() => (
          <RecipeApprovalCard
            proposal={{ ...proposal, authoringOperationId: operation() }}
          />
        ))
      )
      fireEvent.click(
        screen.getByRole("button", {
          name: choice === "apply" ? /save workflow/i : /don.t save/i,
        })
      )
      flush()
      if (scope === "actor") mocks.refreshActor("u2")
      else setOperation("fa8f358d-713b-491b-ac97-681402baf2e8")
      mocks.refreshDecision({ status: "pending" })
      flush()
      if (outcome === "resolve")
        resolve({ status: "applying", accepted: choice === "apply" })
      else reject(new Error("offline"))
      // Let the old request's full await/catch/finally chain finish in its old scope.
      await new Promise((done) => setTimeout(done, 0))
      if (scope === "actor") mocks.refreshActor("u1")
      else setOperation(firstId)
      mocks.refreshDecision({ status: "pending" })
      flush()
      for (const name of [/save workflow/i, /don.t save/i]) {
        if (outcome === "reject")
          expect(screen.getByRole("button", { name })).toBeDisabled()
        else expect(screen.getByRole("button", { name })).not.toBeDisabled()
      }
      if (outcome === "reject")
        expect(
          screen.getByRole("button", {
            name: choice === "apply" ? /retry saving/i : /retry dismissal/i,
          })
        ).not.toBeDisabled()
      expect(mocks.mutate).not.toHaveBeenCalled()
      expect(mocks.recordDecision).not.toHaveBeenCalled()
    }
  )

  it("does not let old actor attempts clear a newer attempt under the original key", async () => {
    mocks.cardStatus = { status: "pending" }
    let rejectFirst!: (error: Error) => void
    let rejectSecond!: (error: Error) => void
    let finishLatest!: (value: unknown) => void
    mocks.decideAuthoring
      .mockReturnValueOnce(
        new Promise((_done, fail) => {
          rejectFirst = fail
        })
      )
      .mockReturnValueOnce(
        new Promise((_done, fail) => {
          rejectSecond = fail
        })
      )
      .mockReturnValueOnce(
        new Promise((done) => {
          finishLatest = done
        })
      )
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{
            ...proposal,
            authoringOperationId: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
          }}
        />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: /save workflow/i }))
    mocks.refreshActor("u2")
    mocks.refreshDecision({ status: "pending" })
    flush()
    fireEvent.click(screen.getByRole("button", { name: /don.t save/i }))
    mocks.refreshActor("u1")
    mocks.refreshDecision({ status: "applying" })
    flush()
    fireEvent.click(screen.getByRole("button", { name: /finish saving/i }))
    expect(mocks.decideAuthoring).toHaveBeenCalledTimes(3)
    rejectFirst(new Error("old actor apply failed"))
    rejectSecond(new Error("old actor dismissal failed"))
    await new Promise((done) => setTimeout(done, 0))
    mocks.refreshDecision({ status: "pending" })
    flush()
    expect(screen.getByRole("button", { name: /^saving/i })).toBeDisabled()
    expect(screen.getByRole("button", { name: /^edit$/i })).toBeDisabled()
    expect(screen.getByRole("button", { name: /don.t save/i })).toBeDisabled()
    finishLatest({
      status: "applied",
      accepted: true,
      recipeId: "latest-recipe",
    })
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /^open$/i })
      ).toBeInTheDocument()
    )
  })

  it("does not let an old surface overwrite a newer resumed request's progress", async () => {
    mocks.cardStatus = { status: "pending" }
    let rejectFirst!: (error: Error) => void
    let finishLatest!: (value: unknown) => void
    mocks.decideAuthoring
      .mockReturnValueOnce(
        new Promise((_done, fail) => {
          rejectFirst = fail
        })
      )
      .mockReturnValueOnce(
        new Promise((done) => {
          finishLatest = done
        })
      )
    const authored = {
      ...proposal,
      authoringOperationId: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
    }
    render(
      withQuery(() => (
        <>
          <RecipeApprovalCard proposal={authored} />
          <RecipeApprovalCard proposal={authored} />
        </>
      ))
    )
    fireEvent.click(
      screen.getAllByRole("button", { name: /save workflow/i })[0]
    )
    // The mock's refresh handle belongs to the second surface; that surface
    // learns the durable claim and can safely resume it from the ledger.
    mocks.refreshDecision({ status: "applying" })
    flush()
    fireEvent.click(screen.getByRole("button", { name: /finish saving/i }))
    rejectFirst(new Error("older surface lost its response"))
    await new Promise((done) => setTimeout(done, 0))
    mocks.refreshDecision({ status: "pending" })
    flush()
    for (const button of screen.getAllByRole("button", { name: /^saving/i }))
      expect(button).toBeDisabled()
    for (const button of screen.getAllByRole("button", { name: /^edit$/i }))
      expect(button).toBeDisabled()
    finishLatest({
      status: "applied",
      accepted: true,
      recipeId: "latest-recipe",
    })
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: /^open$/i })).toHaveLength(2)
    )
  })

  it("allows ledger-driven recovery from a request that never settles without reopening competing choices", async () => {
    vi.useFakeTimers()
    try {
      mocks.cardStatus = { status: "pending" }
      let lateFirst!: (value: unknown) => void
      let finishLatest!: (value: unknown) => void
      mocks.decideAuthoring
        .mockReturnValueOnce(
          new Promise((done) => {
            lateFirst = done
          })
        )
        .mockReturnValueOnce(
          new Promise((done) => {
            finishLatest = done
          })
        )
      render(
        withQuery(() => (
          <RecipeApprovalCard
            proposal={{
              ...proposal,
              authoringOperationId: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
            }}
          />
        ))
      )
      fireEvent.click(screen.getByRole("button", { name: /save workflow/i }))
      mocks.refreshDecision({ status: "applying" })
      flush()
      expect(screen.getByRole("button", { name: /^saving/i })).toBeDisabled()
      await vi.advanceTimersByTimeAsync(AUTHORING_DECISION_TIMEOUT_MS)
      flush()
      const resume = screen.getByRole("button", { name: /finish saving/i })
      expect(resume).not.toBeDisabled()
      expect(screen.getByRole("button", { name: /^edit$/i })).toBeDisabled()
      expect(screen.getByRole("button", { name: /don.t save/i })).toBeDisabled()
      fireEvent.click(resume)
      expect(mocks.decideAuthoring).toHaveBeenLastCalledWith(
        "7fa8acdd-cd46-4352-bb87-a06587a6267f",
        { choice: "apply" }
      )
      lateFirst({ status: "applied", accepted: true, recipeId: "late-recipe" })
      await vi.advanceTimersByTimeAsync(0)
      flush()
      expect(screen.getByRole("button", { name: /^saving/i })).toBeDisabled()
      expect(screen.getByRole("button", { name: /^edit$/i })).toBeDisabled()
      finishLatest({
        status: "applied",
        accepted: true,
        recipeId: "latest-recipe",
      })
      mocks.refreshDecision({ status: "applied", recipeId: "latest-recipe" })
      await vi.advanceTimersByTimeAsync(0)
      flush()
      expect(
        screen.getByRole("button", { name: /^open$/i })
      ).toBeInTheDocument()
      expect(mocks.mutate).not.toHaveBeenCalled()
      expect(mocks.recordDecision).not.toHaveBeenCalled()
    } finally {
      vi.clearAllTimers()
      vi.useRealTimers()
    }
  })

  it("keeps a live timed-out POST fenced even after a fresh pending ledger read", async () => {
    vi.useFakeTimers()
    try {
      mocks.cardStatus = { status: "pending" }
      mocks.decideAuthoring.mockReturnValueOnce(new Promise(() => {}))
      render(
        withQuery(() => (
          <RecipeApprovalCard
            proposal={{
              ...proposal,
              authoringOperationId: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
            }}
          />
        ))
      )
      fireEvent.click(screen.getByRole("button", { name: /save workflow/i }))
      await vi.advanceTimersByTimeAsync(AUTHORING_DECISION_TIMEOUT_MS)
      flush()
      expect(
        screen.getByRole("button", { name: /save workflow/i })
      ).toBeDisabled()
      expect(screen.getByRole("button", { name: /^edit$/i })).toBeDisabled()
      expect(screen.getByRole("button", { name: /don.t save/i })).toBeDisabled()
      mocks.refetchDecision.mockResolvedValueOnce({ isSuccess: true })
      fireEvent.click(screen.getByRole("button", { name: /try again/i }))
      await vi.advanceTimersByTimeAsync(0)
      flush()
      expect(
        screen.getByRole("button", { name: /save workflow/i })
      ).toBeDisabled()
    } finally {
      vi.clearAllTimers()
      vi.useRealTimers()
    }
  })

  it.each(
    (["apply", "dismiss"] as const).flatMap((choice) =>
      (["applied", "dismissed", "failure"] as const).map((outcome) => ({
        choice,
        outcome,
      }))
    )
  )(
    "reconciles a held pre-claim $choice POST that later returns $outcome",
    async ({ choice, outcome }) => {
      vi.useFakeTimers()
      try {
        mocks.cardStatus = { status: "pending" }
        let complete!: (value: unknown) => void
        let fail!: (error: Error) => void
        mocks.decideAuthoring.mockReturnValueOnce(
          new Promise((resolve, reject) => {
            complete = resolve
            fail = reject
          })
        )
        render(
          withQuery(() => (
            <RecipeApprovalCard
              proposal={{
                ...proposal,
                authoringOperationId: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
              }}
            />
          ))
        )
        fireEvent.click(
          screen.getByRole("button", {
            name: choice === "apply" ? /save workflow/i : /don.t save/i,
          })
        )
        await vi.advanceTimersByTimeAsync(AUTHORING_DECISION_TIMEOUT_MS)
        mocks.refetchDecision.mockResolvedValueOnce({ isSuccess: true })
        fireEvent.click(screen.getByRole("button", { name: /try again/i }))
        await vi.advanceTimersByTimeAsync(0)
        flush()
        for (const name of [/save workflow/i, /^edit$/i, /don.t save/i])
          expect(screen.getByRole("button", { name })).toBeDisabled()
        expect(mocks.decideAuthoring).toHaveBeenCalledTimes(1)
        if (outcome === "failure") fail(definitiveAuthoringError())
        else
          complete({
            status: outcome,
            accepted: true,
            ...(outcome === "applied" ? { recipeId: "late-recipe" } : {}),
          })
        await vi.advanceTimersByTimeAsync(0)
        flush()
        if (outcome === "applied")
          expect(
            screen.getByRole("button", { name: /^open$/i })
          ).toBeInTheDocument()
        else if (outcome === "dismissed")
          expect(screen.getByText(/not saved/i)).toBeInTheDocument()
        else {
          // A settled rejection still requires a read started after settlement.
          expect(
            screen.getByRole("button", { name: /save workflow/i })
          ).toBeDisabled()
          mocks.refetchDecision.mockResolvedValueOnce({ isSuccess: true })
          fireEvent.click(screen.getByRole("button", { name: /try again/i }))
          await vi.advanceTimersByTimeAsync(0)
          flush()
          for (const name of [/save workflow/i, /^edit$/i, /don.t save/i])
            expect(screen.getByRole("button", { name })).not.toBeDisabled()
        }
        expect(mocks.mutate).not.toHaveBeenCalled()
        expect(mocks.recordDecision).not.toHaveBeenCalled()
      } finally {
        vi.clearAllTimers()
        vi.useRealTimers()
      }
    }
  )

  it("does not retire a live POST fence using a GET started before its rejection", async () => {
    vi.useFakeTimers()
    try {
      mocks.cardStatus = { status: "pending" }
      let fail!: (error: Error) => void
      let finishRead!: (value: unknown) => void
      mocks.decideAuthoring.mockReturnValueOnce(
        new Promise((_resolve, reject) => {
          fail = reject
        })
      )
      mocks.refetchDecision.mockReturnValueOnce(
        new Promise((resolve) => {
          finishRead = resolve
        })
      )
      render(
        withQuery(() => (
          <RecipeApprovalCard
            proposal={{
              ...proposal,
              authoringOperationId: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
            }}
          />
        ))
      )
      fireEvent.click(screen.getByRole("button", { name: /save workflow/i }))
      await vi.advanceTimersByTimeAsync(AUTHORING_DECISION_TIMEOUT_MS)
      fail(definitiveAuthoringError())
      await vi.advanceTimersByTimeAsync(0)
      finishRead({ isSuccess: true })
      await vi.advanceTimersByTimeAsync(0)
      flush()
      expect(
        screen.getByRole("button", { name: /save workflow/i })
      ).toBeDisabled()
      mocks.refetchDecision.mockResolvedValueOnce({ isSuccess: true })
      fireEvent.click(screen.getByRole("button", { name: /try again/i }))
      await vi.advanceTimersByTimeAsync(0)
      flush()
      expect(
        screen.getByRole("button", { name: /save workflow/i })
      ).not.toBeDisabled()
    } finally {
      vi.clearAllTimers()
      vi.useRealTimers()
    }
  })

  it("keeps an older live POST fenced when a newer resumed request rolls back", async () => {
    vi.useFakeTimers()
    try {
      mocks.cardStatus = { status: "pending" }
      let failFirst!: (error: Error) => void
      let failResume!: (error: Error) => void
      mocks.decideAuthoring
        .mockReturnValueOnce(
          new Promise((_resolve, reject) => {
            failFirst = reject
          })
        )
        .mockReturnValueOnce(
          new Promise((_resolve, reject) => {
            failResume = reject
          })
        )
      render(
        withQuery(() => (
          <RecipeApprovalCard
            proposal={{
              ...proposal,
              authoringOperationId: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
            }}
          />
        ))
      )
      fireEvent.click(screen.getByRole("button", { name: /save workflow/i }))
      mocks.refreshDecision({ status: "applying" })
      await vi.advanceTimersByTimeAsync(AUTHORING_DECISION_TIMEOUT_MS)
      flush()
      fireEvent.click(screen.getByRole("button", { name: /finish saving/i }))
      failResume(definitiveAuthoringError())
      mocks.refreshDecision({ status: "pending" })
      await vi.advanceTimersByTimeAsync(0)
      mocks.refetchDecision.mockResolvedValueOnce({ isSuccess: true })
      fireEvent.click(screen.getByRole("button", { name: /try again/i }))
      await vi.advanceTimersByTimeAsync(0)
      flush()
      expect(
        screen.getByRole("button", { name: /save workflow/i })
      ).toBeDisabled()
      expect(screen.getByRole("button", { name: /^edit$/i })).toBeDisabled()
      expect(screen.getByRole("button", { name: /don.t save/i })).toBeDisabled()
      failFirst(definitiveAuthoringError())
      await vi.advanceTimersByTimeAsync(0)
      mocks.refetchDecision.mockResolvedValueOnce({ isSuccess: true })
      fireEvent.click(screen.getByRole("button", { name: /try again/i }))
      await vi.advanceTimersByTimeAsync(0)
      flush()
      expect(
        screen.getByRole("button", { name: /save workflow/i })
      ).not.toBeDisabled()
    } finally {
      vi.clearAllTimers()
      vi.useRealTimers()
    }
  })

  it.each(["actor", "operation"] as const)(
    "keeps late rejection cleanup scoped after a timed-out request changes %s",
    async (scope) => {
      vi.useFakeTimers()
      try {
        mocks.cardStatus = { status: "pending" }
        let fail!: (error: Error) => void
        mocks.decideAuthoring.mockReturnValueOnce(
          new Promise((_resolve, reject) => {
            fail = reject
          })
        )
        const original = "7fa8acdd-cd46-4352-bb87-a06587a6267f"
        const [operation, setOperation] = createSignal(original)
        render(
          withQuery(() => (
            <RecipeApprovalCard
              proposal={{ ...proposal, authoringOperationId: operation() }}
            />
          ))
        )
        fireEvent.click(screen.getByRole("button", { name: /save workflow/i }))
        if (scope === "actor") mocks.refreshActor("u2")
        else setOperation("3e38ded2-03d5-4c5a-b4c6-942932345152")
        mocks.refreshDecision({ status: "pending" })
        await vi.advanceTimersByTimeAsync(AUTHORING_DECISION_TIMEOUT_MS)
        flush()
        expect(
          screen.getByRole("button", { name: /save workflow/i })
        ).not.toBeDisabled()
        fail(definitiveAuthoringError())
        await vi.advanceTimersByTimeAsync(0)
        expect(mocks.refetchDecision).not.toHaveBeenCalled()
        if (scope === "actor") mocks.refreshActor("u1")
        else setOperation(original)
        mocks.refreshDecision({ status: "pending" })
        flush()
        expect(
          screen.getByRole("button", { name: /save workflow/i })
        ).toBeDisabled()
        mocks.refetchDecision.mockResolvedValueOnce({ isSuccess: true })
        fireEvent.click(screen.getByRole("button", { name: /try again/i }))
        await vi.advanceTimersByTimeAsync(0)
        flush()
        expect(
          screen.getByRole("button", { name: /save workflow/i })
        ).not.toBeDisabled()
      } finally {
        vi.clearAllTimers()
        vi.useRealTimers()
      }
    }
  )

  it("restores pending after an opposing dismissal observes another apply that later rolls back", async () => {
    mocks.cardStatus = { status: "pending" }
    mocks.decideAuthoring.mockImplementationOnce(async () => {
      mocks.refreshDecision({ status: "applying" })
      return { status: "applying", accepted: false }
    })
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{
            ...proposal,
            authoringOperationId: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
          }}
        />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: /don.t save/i }))
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /finish saving/i })
      ).not.toBeDisabled()
    )
    mocks.refreshDecision({ status: "pending" })
    flush()
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /save workflow/i })
      ).not.toBeDisabled()
    )
    expect(screen.getByRole("button", { name: /^edit$/i })).not.toBeDisabled()
    expect(
      screen.getByRole("button", { name: /don.t save/i })
    ).not.toBeDisabled()
    expect(mocks.decideAuthoring).toHaveBeenCalledTimes(1)
  })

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

  it.each(["applied", "dismissed", "superseded"] as const)(
    "honors a cached %s decision after a failed background refetch",
    (status) => {
      const receipt = {
        status,
        ...(status === "applied" ? { recipeId: "saved-terminal" } : {}),
      }
      mocks.cardStatus = receipt
      render(
        withQuery(() => (
          <RecipeApprovalCard
            proposal={{ ...proposal, authoringOperationId: "terminal-refetch" }}
          />
        ))
      )
      mocks.cardStatusError = true
      mocks.refreshDecision({ ...receipt })
      flush()
      expect(
        screen.queryByText(/could not check this workflow/i)
      ).not.toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: /try again/i })
      ).not.toBeInTheDocument()
      if (status === "applied")
        expect(screen.getByRole("button", { name: /^open$/i })).toBeEnabled()
      if (status === "dismissed")
        expect(screen.getByText(/not saved/i)).toBeInTheDocument()
      expect(mocks.decideAuthoring).not.toHaveBeenCalled()
    }
  )

  it.each([false, true])(
    "handles a resolved status error without releasing the fence (actor changed=%s)",
    async (changed) => {
      mocks.cardStatus = { status: "pending" }
      mocks.cardStatusError = true
      const error = new Error("status lookup unavailable")
      let finish!: (value: unknown) => void
      mocks.refetchDecision.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve
        })
      )
      render(
        withQuery(() => (
          <RecipeApprovalCard
            proposal={{
              ...proposal,
              authoringOperationId: "resolved-read-error",
            }}
          />
        ))
      )
      fireEvent.click(screen.getByRole("button", { name: /try again/i }))
      if (changed) {
        mocks.refreshActor("other-actor")
        flush()
      }
      finish({ isError: true, isSuccess: false, error })
      await new Promise((resolve) => setTimeout(resolve, 0))
      if (changed) expect(notifyError).not.toHaveBeenCalled()
      else {
        expect(notifyError).toHaveBeenCalledWith(
          error,
          expect.anything(),
          expect.objectContaining({
            operation: expect.stringMatching(/couldn.t check this workflow/i),
          })
        )
        for (const name of [/save workflow/i, /^edit$/i, /don.t save/i])
          expect(screen.getByRole("button", { name })).toBeDisabled()
      }
      expect(mocks.decideAuthoring).not.toHaveBeenCalled()
    }
  )

  it.each([
    [400, "workflow_decision_invalid"],
    [409, "workflow_decision_changed"],
  ] as const)(
    "reconciles a definitive wrapped %s/%s refusal",
    async (status, code) => {
      mocks.cardStatus = { status: "pending" }
      mocks.decideAuthoring.mockRejectedValueOnce(
        new Error("refused", { cause: { status, code } })
      )
      render(
        withQuery(() => (
          <RecipeApprovalCard
            proposal={{ ...proposal, authoringOperationId: "wrapped-refusal" }}
          />
        ))
      )
      fireEvent.click(screen.getByRole("button", { name: /save workflow/i }))
      const retry = await screen.findByRole("button", { name: /try again/i })
      expect(screen.getByRole("button", { name: /^edit$/i })).toBeDisabled()
      mocks.refetchDecision.mockResolvedValueOnce({ isSuccess: true })
      fireEvent.click(retry)
      await waitFor(() =>
        expect(screen.getByRole("button", { name: /^edit$/i })).toBeEnabled()
      )
      expect(screen.getByRole("button", { name: /don.t save/i })).toBeEnabled()
      expect(
        screen.queryByRole("button", { name: /retry saving/i })
      ).not.toBeInTheDocument()
      expect(mocks.decideAuthoring).toHaveBeenCalledTimes(1)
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
    mocks.decideAuthoring.mockReturnValue(
      new Promise((resolve) => {
        finish = () => resolve({ status: "dismissed", accepted: true })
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
      expect(mocks.decideAuthoring).toHaveBeenCalledTimes(1)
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
    mocks.decideAuthoring.mockReturnValue(
      new Promise((resolve) => {
        finish = () => resolve({ status: "dismissed", accepted: true })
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
      expect(mocks.decideAuthoring).toHaveBeenCalledTimes(1)
    } finally {
      finish()
    }
    await waitFor(() =>
      expect(screen.getByText(/not saved/i)).toBeInTheDocument()
    )
  })

  it("asks signed-out viewers to sign in while keeping authoring actions blocked", () => {
    mocks.refreshActor(undefined)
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
    expect(
      screen.getByRole("button", { name: /finish saving/i })
    ).not.toBeDisabled()
    expect(screen.getByRole("button", { name: /don.t save/i })).toBeDisabled()
    expect(screen.getByRole("button", { name: /^edit$/i })).toBeDisabled()
    expect(mocks.mutate).not.toHaveBeenCalled()
    expect(mocks.recordDecision).not.toHaveBeenCalled()
  })

  it("dismisses an async card through its operation endpoint", async () => {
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
      expect(mocks.decideAuthoring).toHaveBeenCalledWith(
        "7fa8acdd-cd46-4352-bb87-a06587a6267f",
        { choice: "dismiss" }
      )
    )
  })

  it("keeps a dismissal retryable if its decision could not be saved", async () => {
    mocks.cardStatus = { status: "pending" }
    mocks.decideAuthoring.mockRejectedValueOnce(new Error("offline"))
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
    const retry = await screen.findByRole("button", {
      name: /retry dismissal/i,
    })
    expect(screen.getByRole("button", { name: /don.t save/i })).toBeDisabled()
    expect(
      screen.getByRole("button", { name: /save workflow/i })
    ).toBeDisabled()
    expect(screen.getByRole("button", { name: /^edit$/i })).toBeDisabled()
    fireEvent.click(retry)
    await waitFor(() =>
      expect(screen.getByText(/not saved/i)).toBeInTheDocument()
    )
    expect(mocks.decideAuthoring.mock.calls.map((call) => call[1])).toEqual([
      { choice: "dismiss" },
      { choice: "dismiss" },
    ])
  })

  it.each(["network", "empty receipt", "5xx"] as const)(
    "retries only byte-identical edited approval after an uncertain %s response",
    async (kind) => {
      mocks.cardStatus = { status: "pending" }
      const error =
        kind === "network"
          ? new Error("offline")
          : new DittoHTTPError(
              kind === "5xx" ? 500 : 503,
              "Could not confirm",
              {
                payload:
                  kind === "5xx"
                    ? { code: "workflow_decision_failed" }
                    : undefined,
              }
            )
      let finish!: (value: unknown) => void
      mocks.decideAuthoring.mockRejectedValueOnce(error).mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve
        })
      )
      render(
        withQuery(() => (
          <RecipeApprovalCard
            proposal={{
              ...proposal,
              authoringOperationId: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
              kind: "recipe_update_proposal",
              recipeId: "existing-recipe",
              recipeUpdatedAt: "2026-11-12T10:00:00Z",
              automationId: "existing-schedule",
              automationUpdatedAt: "2026-11-12T10:01:00Z",
              scheduleAction: "clear",
            }}
          />
        ))
      )
      fireEvent.click(screen.getByRole("button", { name: /^edit$/i }))
      await waitFor(() => expect(mocks.editSubmit).toBeTypeOf("function"))
      const edited: RecipeWriteSpec = {
        ...proposal.spec,
        name: "Edited approval snapshot",
        steps: [
          { ...proposal.spec.steps[0], goal: "Use the exact approved edits" },
        ],
      }
      await expect(mocks.editSubmit!(edited)).rejects.toThrow()
      const originalWire = JSON.stringify(
        mocks.decideAuthoring.mock.calls[0][1]
      )
      expect(JSON.parse(originalWire).approval.workflow.name).toBe(
        "Edited approval snapshot"
      )
      mocks.refetchDecision.mockResolvedValueOnce({ isSuccess: true })
      fireEvent.click(screen.getByRole("button", { name: /try again/i }))
      await new Promise((resolve) => setTimeout(resolve, 0))
      for (const name of [/update workflow/i, /^edit$/i, /not now/i])
        expect(screen.getByRole("button", { name })).toBeDisabled()
      fireEvent.click(screen.getByRole("button", { name: /retry saving/i }))
      expect(mocks.decideAuthoring).toHaveBeenCalledTimes(2)
      expect(JSON.stringify(mocks.decideAuthoring.mock.calls[1][1])).toBe(
        originalWire
      )
      expect(
        screen.queryByRole("button", { name: /retry saving/i })
      ).not.toBeInTheDocument()
      finish({ status: "applied", accepted: true, recipeId: "existing-recipe" })
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: /^open$/i })
        ).toBeInTheDocument()
      )
      expect(mocks.mutate).not.toHaveBeenCalled()
      expect(mocks.updateRecipe).not.toHaveBeenCalled()
      expect(mocks.recordDecision).not.toHaveBeenCalled()
    }
  )

  it("reopens edits only after a definitive application 400 and a fresh pending read", async () => {
    mocks.cardStatus = { status: "pending" }
    mocks.decideAuthoring.mockRejectedValueOnce(definitiveAuthoringError())
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{
            ...proposal,
            authoringOperationId: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
          }}
        />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: /save workflow/i }))
    await screen.findByRole("button", { name: /retry saving/i })
    expect(screen.getByRole("button", { name: /^edit$/i })).toBeDisabled()
    mocks.refetchDecision.mockResolvedValueOnce({ isSuccess: true })
    fireEvent.click(screen.getByRole("button", { name: /try again/i }))
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^edit$/i })).not.toBeDisabled()
    )
    expect(
      screen.getByRole("button", { name: /save workflow/i })
    ).not.toBeDisabled()
    expect(
      screen.getByRole("button", { name: /don.t save/i })
    ).not.toBeDisabled()
    flush()
    expect(__resetSupersededProposals()).toEqual({ intents: 0, fences: 0 })
  })

  it("shares the captured uncertain intent across card surfaces", async () => {
    mocks.cardStatus = { status: "pending" }
    let finish!: (value: unknown) => void
    mocks.decideAuthoring
      .mockRejectedValueOnce(new Error("offline"))
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve
        })
      )
    const authored = {
      ...proposal,
      authoringOperationId: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
    }
    render(
      withQuery(() => (
        <>
          <RecipeApprovalCard proposal={authored} />
          <RecipeApprovalCard proposal={authored} />
        </>
      ))
    )
    fireEvent.click(
      screen.getAllByRole("button", { name: /save workflow/i })[0]
    )
    await waitFor(() =>
      expect(
        screen.getAllByRole("button", { name: /retry saving/i })
      ).toHaveLength(2)
    )
    fireEvent.click(screen.getAllByRole("button", { name: /retry saving/i })[1])
    expect(mocks.decideAuthoring.mock.calls[1][1]).toEqual(
      mocks.decideAuthoring.mock.calls[0][1]
    )
    expect(
      screen.queryByRole("button", { name: /retry saving/i })
    ).not.toBeInTheDocument()
    for (const button of screen.getAllByRole("button", { name: /^edit$/i }))
      expect(button).toBeDisabled()
    finish({ status: "applied", accepted: true, recipeId: "shared-recipe" })
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: /^open$/i })).toHaveLength(2)
    )
    flush()
    expect(__resetSupersededProposals()).toEqual({ intents: 0, fences: 0 })
  })

  it.each(["applied", "dismissed", "superseded"] as const)(
    "releases captured bodies on a terminal %s ledger result without late callback regrowth",
    async (status) => {
      vi.useFakeTimers()
      try {
        mocks.cardStatus = { status: "pending" }
        let fail!: (error: Error) => void
        mocks.decideAuthoring.mockReturnValueOnce(
          new Promise((_resolve, reject) => {
            fail = reject
          })
        )
        render(
          withQuery(() => (
            <RecipeApprovalCard
              proposal={{
                ...proposal,
                authoringOperationId: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
              }}
            />
          ))
        )
        fireEvent.click(screen.getByRole("button", { name: /save workflow/i }))
        await vi.advanceTimersByTimeAsync(AUTHORING_DECISION_TIMEOUT_MS)
        mocks.refreshDecision({
          status,
          ...(status === "applied" ? { recipeId: "terminal-recipe" } : {}),
        })
        flush()
        fail(new Error("late network response after terminal ledger"))
        await vi.advanceTimersByTimeAsync(0)
        flush()
        expect(
          screen.queryByRole("button", { name: /retry saving/i })
        ).not.toBeInTheDocument()
        expect(mocks.refetchDecision).toHaveBeenCalledTimes(1)
        expect(__resetSupersededProposals()).toEqual({ intents: 0, fences: 0 })
      } finally {
        vi.clearAllTimers()
        vi.useRealTimers()
      }
    }
  )

  it.each(["actor", "operation"] as const)(
    "releases terminal receipt bodies after the originating %s scope is no longer displayed",
    async (scope) => {
      mocks.cardStatus = { status: "pending" }
      let finish!: (value: unknown) => void
      mocks.decideAuthoring.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve
        })
      )
      const [operation, setOperation] = createSignal(
        "7fa8acdd-cd46-4352-bb87-a06587a6267f"
      )
      render(
        withQuery(() => (
          <RecipeApprovalCard
            proposal={{ ...proposal, authoringOperationId: operation() }}
          />
        ))
      )
      fireEvent.click(screen.getByRole("button", { name: /save workflow/i }))
      if (scope === "actor") mocks.refreshActor("u2")
      else setOperation("3e38ded2-03d5-4c5a-b4c6-942932345152")
      mocks.refreshDecision({ status: "pending" })
      flush()
      finish({
        status: "applied",
        accepted: true,
        recipeId: "original-scope-workflow",
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
      flush()
      expect(
        screen.queryByRole("button", { name: /^open$/i })
      ).not.toBeInTheDocument()
      expect(
        screen.getByRole("button", { name: /save workflow/i })
      ).not.toBeDisabled()
      expect(mocks.refetchDecision).not.toHaveBeenCalled()
      expect(__resetSupersededProposals()).toEqual({ intents: 0, fences: 0 })
    }
  )

  it("never falls back to legacy writes after an uncertain server response", async () => {
    mocks.cardStatus = { status: "pending" }
    mocks.decideAuthoring.mockRejectedValueOnce(new Error("offline"))
    render(
      withQuery(() => (
        <RecipeApprovalCard
          proposal={{
            ...proposal,
            authoringOperationId: "7fa8acdd-cd46-4352-bb87-a06587a6267f",
          }}
          idempotencyKey="call-offline-apply"
        />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: /save workflow/i }))
    await waitFor(() => expect(mocks.decideAuthoring).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument())
    expect(mocks.mutate).not.toHaveBeenCalled()
    expect(mocks.createAutomation).not.toHaveBeenCalled()
    expect(mocks.recordDecision).not.toHaveBeenCalled()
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
