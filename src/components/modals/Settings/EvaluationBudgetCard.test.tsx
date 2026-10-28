import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { User } from "firebase/auth"
import type { EvaluationRun } from "@/api/evaluationRuns"
import { DittoBackendError } from "@/types/errors"
import EvaluationBudgetCard from "./EvaluationBudgetCard"
const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  approve: vi.fn(),
  cancel: vi.fn(),
  user: (() => null) as () => User | null,
  native: false,
}))
vi.mock("@/api/evaluationRuns", () => ({
  getEvaluationRuns: mocks.get,
  approveEvaluationRun: mocks.approve,
  cancelEvaluationRun: mocks.cancel,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mocks.user() }),
}))
vi.mock("@/lib/platform", () => ({ isNativePlatform: () => mocks.native }))
vi.mock("@/lib/errors", () => ({
  notifyError: () => ({
    message: "Unable to change this budget. Refresh its status.",
  }),
}))
const run = (): EvaluationRun => ({
  id: "run-1",
  agentId: "agent-1",
  appId: "app-1",
  estimateMicrousd: 1_000_000,
  capMicrousd: 2_000_000,
  capCredits: 2_000_000_000,
  chargedCredits: 0,
  heldCredits: 0,
  state: "proposed",
  expiresAt: new Date(Date.now() + 60000).toISOString(),
})
describe("evaluation budget approval", () => {
  let client: QueryClient
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.native = false
    mocks.user = () => ({ uid: "miner", email: "miner@example.com" }) as User
    mocks.get.mockResolvedValue({ enabled: true, runs: [run()] })
    mocks.approve.mockResolvedValue(run())
    mocks.cancel.mockResolvedValue(run())
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  })
  afterEach(() => client.clear())
  const mount = () =>
    render(() => (
      <QueryClientProvider client={client}>
        <EvaluationBudgetCard />
      </QueryClientProvider>
    ))
  it("shows the separate submission fee, estimate and exact approved maximum", async () => {
    mount()
    expect(await screen.findByText(/submission fee is 0.05 TAO/)).toBeVisible()
    expect(screen.getByText("$1.00")).toBeVisible()
    const button = screen.getByRole("button", {
      name: "Approve up to $2.00 for this evaluation",
    })
    expect(mocks.approve).not.toHaveBeenCalled()
    fireEvent.click(button)
    await waitFor(() => expect(mocks.approve).toHaveBeenCalledOnce())
    expect(mocks.approve.mock.calls[0][0].uid).toBe("miner")
    expect(mocks.approve.mock.calls[0][1].capMicrousd).toBe(2_000_000)
  })
  it("refuses an expired proposal without an approval request", async () => {
    const expired = run()
    expired.expiresAt = new Date(Date.now() - 1).toISOString()
    mocks.get.mockResolvedValue({ enabled: true, runs: [expired] })
    mount()
    expect(
      await screen.findByRole("button", { name: /Approve up to/ })
    ).toBeDisabled()
    expect(mocks.approve).not.toHaveBeenCalled()
  })
  it("can request cancellation of an approved unused budget", async () => {
    mocks.get.mockResolvedValue({
      enabled: true,
      runs: [{ ...run(), state: "approved" }],
    })
    mount()
    fireEvent.click(
      await screen.findByRole("button", { name: "Cancel unused budget" })
    )
    await waitFor(() =>
      expect(mocks.cancel).toHaveBeenCalledWith(
        expect.objectContaining({ uid: "miner" }),
        "run-1"
      )
    )
  })
  it.each(["proposed", "approved"] as const)(
    "does not offer another action for a stopped %s run with held credits",
    async (state) => {
      mocks.get.mockResolvedValue({
        enabled: true,
        runs: [{ ...run(), state, stopRequested: true, heldCredits: 100 }],
      })
      mount()
      expect(
        await screen.findByText(/Waiting for provider receipts/)
      ).toBeVisible()
      expect(screen.queryByRole("button", { name: /Approve up to/ })).toBeNull()
      expect(
        screen.queryByRole("button", { name: "Cancel unused budget" })
      ).toBeNull()
      expect(mocks.approve).not.toHaveBeenCalled()
      expect(mocks.cancel).not.toHaveBeenCalled()
    }
  )
  it("refreshes an accepted stop awaiting receipts without reporting a failed cancellation", async () => {
    const approved = { ...run(), state: "approved" as const, heldCredits: 100 }
    mocks.get.mockResolvedValueOnce({ enabled: true, runs: [approved] })
    mocks.get.mockResolvedValue({
      enabled: true,
      runs: [{ ...approved, stopRequested: true }],
    })
    mocks.cancel.mockRejectedValue(
      new DittoBackendError({
        status: 409,
        code: "evaluation_stopped_pending_receipts",
        message: "Evaluation stopped. Waiting for provider receipts.",
      })
    )
    mount()
    fireEvent.click(
      await screen.findByRole("button", { name: "Cancel unused budget" })
    )
    expect(
      await screen.findByText(/Waiting for provider receipts/)
    ).toBeVisible()
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole("alert")).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Cancel unused budget" })
    ).toBeNull()
    expect(mocks.cancel).toHaveBeenCalledOnce()
    expect(mocks.approve).not.toHaveBeenCalled()
  })
  it("never manufactures a proposal or approval when billing is disabled", async () => {
    mocks.get.mockResolvedValue({ enabled: false, runs: [] })
    const view = mount()
    await waitFor(() => expect(mocks.get).toHaveBeenCalledOnce())
    expect(view.container).toBeEmptyDOMElement()
    expect(mocks.approve).not.toHaveBeenCalled()
  })
  it("does not retain another account's pending proposal", async () => {
    const [user, setUser] = createSignal<User | null>({ uid: "first" } as User)
    mocks.user = user
    mocks.get.mockImplementation(async (account: User) => ({
      enabled: true,
      runs: account.uid === "first" ? [run()] : [],
    }))
    mount()
    await screen.findByRole("button", { name: /Approve up to/ })
    setUser({ uid: "second" } as User)
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /Approve up to/ })
      ).not.toBeInTheDocument()
    )
    expect(await screen.findByText(/No evaluation is waiting/)).toBeVisible()
  })
  it("names the payer and whole confirmation comparison before approval", async () => {
    mocks.get.mockResolvedValue({
      enabled: true,
      runs: [
        {
          ...run(),
          phase: "confirmation",
          capMicrousd: 14_000_000,
          agentId: "challenger-agent",
        },
      ],
    })
    mount()
    expect(await screen.findByText("Confirmation comparison")).toBeVisible()
    expect(screen.getByText(/whole comparison/)).toBeVisible()
    expect(screen.getByText(/miner@example.com/)).toBeVisible()
    expect(screen.getByText(/challenger-agent/)).toBeVisible()
    expect(
      screen.getByRole("button", {
        name: "Approve up to $14.00 for this evaluation",
      })
    ).toBeEnabled()
    expect(mocks.approve).not.toHaveBeenCalled()
  })
})
