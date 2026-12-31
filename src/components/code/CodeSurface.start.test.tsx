import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { LLMModel } from "@/api/services"
import { DittoHTTPError } from "@/types/errors"
import { CodeSurface } from "./CodeSurface"
import {
  codeTaskStartFailure,
  registerCodeTaskResubmit,
  setCodeTaskDraft,
  setCodeTaskStartFailure,
  setCodeTaskStarting,
  startCodeTaskFromComposer,
} from "./codeComposer"
import { setCodeRuntime, showCodeStartPanel } from "./codeModeState"

const mocks = vi.hoisted(() => ({
  createAgentJob: vi.fn(),
  notifyError: vi.fn(),
  personalPRInbox: false,
  dittoCodeHarness: "",
  keys: [] as
    | { provider: string; configured: boolean; enabled: boolean }[]
    | undefined,
  models: [] as LLMModel[],
}))

vi.mock("@/api/agentJobs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/agentJobs")>()),
  createAgentJob: mocks.createAgentJob,
}))
vi.mock("@/lib/errors", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/errors")>()
  return {
    ...real,
    notifyError: (...args: Parameters<typeof real.notifyError>) => {
      mocks.notifyError(...args)
      return real.toUserFacingError(args[0], args[1], {
        operation: args[2]?.operation,
      })
    },
  }
})
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "code-user" }),
    accountScopedStateVersion: () => 0,
  }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    kgID: "kg-a",
    ready: true,
    canWrite: true,
  }),
  writableActiveGraphTarget: () => ({ kgID: "kg-a" }),
}))
vi.mock("@/hooks/useAgentJobs", () => ({
  invalidateAgentJobScope: vi.fn(),
  useAgentJobActions: () => ({
    approveJob: vi.fn(),
    deleteJob: vi.fn(),
    cancelJob: vi.fn(),
  }),
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ showConfirmationDialog: vi.fn() }),
}))
vi.mock("@/hooks/useDittoCodeSettings", () => ({
  useDittoCodeSettings: () => ({
    get harness() {
      return mocks.dittoCodeHarness
    },
    model: "",
    customInstructions: "",
  }),
}))
vi.mock("@/hooks/useAllServices", () => ({
  useAllServices: () => ({
    promptModels: () => mocks.models,
    isLoadingPromptModels: () => false,
    hasNextPromptModels: () => false,
    isFetchingNextPromptModels: () => false,
  }),
}))
vi.mock("@/hooks/useKeyStorage", () => ({
  useSavedKeys: () => () => mocks.keys,
}))
vi.mock("@/hooks/useFeatures", () => ({
  useFeature: (flag: string) => () =>
    flag === "personal_pr_inbox" ? mocks.personalPRInbox : false,
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({ openThread: vi.fn() }),
}))
vi.mock("@/hooks/useMediaQuery", () => ({ useMediaQuery: () => () => true }))
vi.mock("./CodeGateCard", () => ({
  CodeGateCard: () => null,
  useCodeGate: () => ({ state: () => "ready" }),
}))
vi.mock("./CodeSidebarPanel", () => ({ CodeSidebarPanel: () => null }))
vi.mock("@/components/shell/DesktopSubscriptionLauncher", () => ({
  default: () => <div data-testid="desktop-subscription-launcher" />,
}))
vi.mock("./CodeRemotePanel", () => ({
  CodeConnectedHostsStrip: () => null,
}))
vi.mock("./PersonalPullRequests", () => ({
  PersonalPullRequests: () => <div data-testid="personal-pr-inbox" />,
}))
vi.mock("./useCodeTasks", () => ({
  useCodeTaskList: () => ({ jobs: () => [] }),
  useCodeTask: () => () => undefined,
}))

const renderSurface = () =>
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <CodeSurface />
    </QueryClientProvider>
  ))

const input = (prompt: string) => ({
  prompt,
  displayPrompt: prompt,
  contextMentions: [],
})

const scope = { uid: "code-user", kgID: "kg-a" }

describe("Code task start progress", () => {
  afterEach(() => {
    showCodeStartPanel(scope, "new")
    setCodeTaskStarting(false)
    setCodeTaskStartFailure(null)
    setCodeTaskDraft("")
    setCodeRuntime("code-user", { harness: undefined, model: undefined })
    mocks.personalPRInbox = false
    mocks.dittoCodeHarness = ""
    mocks.keys = []
    mocks.models = []
    mocks.createAgentJob.mockReset()
    mocks.notifyError.mockReset()
  })

  it("starts with only the composer's heading, and offers subscription sessions under Your computers", async () => {
    mocks.personalPRInbox = true
    renderSurface()
    expect(screen.queryByTestId("desktop-subscription-launcher")).toBeNull()
    expect(screen.queryByTestId("personal-pr-inbox")).toBeNull()
    await fireEvent.click(
      screen.getByRole("button", { name: "Run it on your computers instead" })
    )
    expect(
      await screen.findByTestId("desktop-subscription-launcher")
    ).toBeInTheDocument()
    await fireEvent.click(screen.getByRole("button", { name: "Code" }))
    await waitFor(() =>
      expect(screen.queryByTestId("desktop-subscription-launcher")).toBeNull()
    )
  })

  it("says the task is starting while the request is in flight", async () => {
    renderSurface()
    expect(screen.queryByTestId("code-start-pending")).toBeNull()
    // The composer owns this flag for the whole submit (consent + start).
    setCodeTaskStarting(true)
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Starting your task…"
      )
    )
    setCodeTaskStarting(false)
    await waitFor(() =>
      expect(screen.queryByTestId("code-start-pending")).toBeNull()
    )
  })

  it("shows a failed start with its reference and a retry", async () => {
    mocks.createAgentJob.mockRejectedValue(
      new DittoHTTPError(500, "dispatch exploded", {
        payload: { code: "internal", retryable: true, action: "retry" },
        referenceId: "req-start-123",
      })
    )
    const resubmit = vi.fn()
    const unregister = registerCodeTaskResubmit(resubmit)
    renderSurface()
    setCodeTaskDraft("Fix the flaky test")

    const result = await startCodeTaskFromComposer(input("Fix the flaky test"))
    expect(result.status).toBe("failed")
    // The toast gets the retry too, and never the raw backend text.
    expect(mocks.notifyError).toHaveBeenCalledOnce()
    expect(mocks.notifyError.mock.calls[0]![2]).toMatchObject({
      operation: "Couldn't start the task",
    })
    expect(typeof mocks.notifyError.mock.calls[0]![2].onRetry).toBe("function")

    const failure = await screen.findByTestId("code-start-failure")
    expect(failure).toHaveTextContent("req-start-123")
    expect(failure).not.toHaveTextContent("dispatch exploded")
    await fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(resubmit).toHaveBeenCalledOnce()
    unregister()
  })

  it("offers no retry for a start that timed out and may be running", async () => {
    mocks.createAgentJob.mockRejectedValue(
      new DOMException("signal timed out", "TimeoutError")
    )
    renderSurface()
    const result = await startCodeTaskFromComposer(input("Ship it"))
    expect(result.status).toBe("failed")
    const failure = await screen.findByTestId("code-start-failure")
    expect(failure).toHaveTextContent("taking longer than usual")
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
  })

  it.each([
    ["a dropped connection", new TypeError("Failed to fetch")],
    [
      "a gateway error",
      new DittoHTTPError(502, "bad gateway", { referenceId: "req-gw-1" }),
    ],
  ])(
    "offers no retry after %s, where the task may exist",
    async (_kind, error) => {
      mocks.createAgentJob.mockRejectedValue(error)
      renderSurface()
      const first = await startCodeTaskFromComposer(input("Ship it"))
      expect(first.status).toBe("failed")
      const failure = await screen.findByTestId("code-start-failure")
      expect(failure).toHaveTextContent("Couldn't confirm the task started")
      expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
      expect(mocks.notifyError.mock.calls[0]![2].onRetry).toBeUndefined()
      // Sending the same prompt again is held, as after a timeout.
      const again = await startCodeTaskFromComposer(input("Ship it"))
      expect(again.status).toBe("blocked")
      expect(mocks.createAgentJob).toHaveBeenCalledOnce()
    }
  )

  it("drops the failure notice once the prompt is edited", async () => {
    mocks.createAgentJob.mockRejectedValue(
      new DittoHTTPError(500, "nope", { referenceId: "req-x" })
    )
    renderSurface()
    setCodeTaskDraft("First try")
    await startCodeTaskFromComposer(input("First try"))
    await screen.findByTestId("code-start-failure")
    setCodeTaskDraft("First try, reworded")
    await waitFor(() => expect(codeTaskStartFailure()).toBeNull())
  })

  it("preserves the selected coding model when an account-default BYO harness key is unavailable", async () => {
    mocks.dittoCodeHarness = "claude-code"
    mocks.keys = [{ provider: "claude", configured: false, enabled: false }]
    setCodeRuntime("code-user", { model: "openrouter::openai/gpt-5.5" })
    mocks.createAgentJob.mockResolvedValue({
      id: "job-1",
      kgId: "kg-a",
      status: "pending",
      prompt: "Ship it",
      model: "openrouter::openai/gpt-5.5",
    })
    renderSurface()

    const result = await startCodeTaskFromComposer(input("Ship it"))
    expect(result.status).toBe("started")
    expect(mocks.createAgentJob).toHaveBeenCalledWith(
      "code-user",
      expect.objectContaining({
        harness: "ditto-code",
        model: "openrouter::openai/gpt-5.5",
      }),
      expect.anything()
    )
  })

  it("runs a chosen BYO harness with no feature flags (multi_harness is retired)", async () => {
    mocks.dittoCodeHarness = "codex"
    mocks.keys = [{ provider: "openai", configured: true, enabled: true }]
    setCodeRuntime("code-user", { harness: "codex" })
    mocks.createAgentJob.mockResolvedValue({
      id: "job-2",
      kgId: "kg-a",
      status: "pending",
      prompt: "Ship it",
      model: "openai/gpt-6-sol",
    })
    renderSurface()

    const result = await startCodeTaskFromComposer(input("Ship it"))
    expect(result.status).toBe("started")
    expect(mocks.createAgentJob).toHaveBeenCalledWith(
      "code-user",
      expect.objectContaining({
        harness: "codex",
      }),
      expect.anything()
    )
  })

  it("does not downgrade a saved BYO harness while saved keys have not loaded yet", async () => {
    mocks.keys = undefined
    setCodeRuntime("code-user", { harness: "codex" })
    mocks.createAgentJob.mockResolvedValue({
      id: "job-3",
      kgId: "kg-a",
      status: "pending",
      prompt: "Ship it",
      model: "openai/gpt-6-sol",
    })
    renderSurface()

    const result = await startCodeTaskFromComposer(input("Ship it"))
    expect(result.status).toBe("started")
    expect(mocks.createAgentJob).toHaveBeenCalledWith(
      "code-user",
      expect.objectContaining({
        harness: "codex",
      }),
      expect.anything()
    )
  })

  it("drops a disabled saved model override once the lazy model catalog finishes loading", async () => {
    mocks.models = [
      {
        name: "openai/gpt-5.5",
        displayName: "GPT-5.5",
        catalogProvider: "openrouter",
        supportsTools: true,
        isDisabled: false,
      } as LLMModel,
      {
        name: "legacy/disabled-model",
        displayName: "Disabled",
        catalogProvider: "openrouter",
        supportsTools: true,
        isDisabled: true,
      } as LLMModel,
    ]
    setCodeRuntime("code-user", {
      harness: "ditto-code",
      model: "openrouter::legacy/disabled-model",
    })
    mocks.createAgentJob.mockResolvedValue({
      id: "job-4",
      kgId: "kg-a",
      status: "pending",
      prompt: "Ship it",
      model: "openai/gpt-6-sol",
    })
    renderSurface()

    // Allow CodeModelCatalogSync's Solid 2 createEffect(compute, effect) to flush.
    await Promise.resolve()
    const result = await startCodeTaskFromComposer(input("Ship it"))
    expect(result.status).toBe("started")
    const [, payload] = mocks.createAgentJob.mock.calls.at(-1) as [
      string,
      Record<string, unknown>,
    ]
    expect(payload.model).toBeUndefined()
  })

  it("keeps the personal pull request inbox hidden when personal_pr_inbox is off", () => {
    mocks.personalPRInbox = false
    showCodeStartPanel(scope, "pull-requests")
    renderSurface()
    expect(screen.queryByTestId("personal-pr-inbox")).toBeNull()
  })

  it("shows the personal pull request inbox on request when personal_pr_inbox is enabled", () => {
    mocks.personalPRInbox = true
    showCodeStartPanel(scope, "pull-requests")
    renderSurface()
    expect(screen.getByTestId("personal-pr-inbox")).toBeInTheDocument()
  })
})
