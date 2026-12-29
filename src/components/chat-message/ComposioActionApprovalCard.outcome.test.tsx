/// <reference lib="dom" />
import { flush } from "solid-js"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { beforeEach, describe, expect, it, vi } from "vitest"

// DITTO-2468: the decision resumes the agent waiting on the card, including
// when the decision's own response is lost after the server committed it.
const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  approve: vi.fn(),
  deny: vi.fn(),
  report: vi.fn(),
}))

vi.mock("@/api/composio", () => ({
  getComposioActionProposal: mocks.get,
  approveComposioActionProposal: mocks.approve,
  editComposioActionDraft: vi.fn(),
  denyComposioActionProposal: mocks.deny,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("./cardOutcome", () => ({ useCardOutcome: () => mocks.report }))

import { ComposioActionApprovalCard } from "./ComposioActionApprovalCard"
import { type ComposioActionProposal } from "./composioActionApprovalCardProtocol"

const proposal: ComposioActionProposal = {
  kind: "composio_action_proposal",
  status: "awaiting_confirmation",
  message: "",
  spec: {
    proposalId: "proposal-1",
    appName: "Notion",
    toolkitSlug: "notion",
    actionName: "Delete page",
    toolSlug: "NOTION_DELETE_PAGE",
    arguments: { page_id: "page-1" },
    expiresAt: "2099-01-01T00:00:00Z",
  },
} as ComposioActionProposal

const row = (status: string) => ({
  proposalId: "proposal-1",
  status,
  toolkitSlug: "notion",
  appName: "Notion",
  toolSlug: "NOTION_DELETE_PAGE",
  actionName: "Delete page",
  arguments: { page_id: "page-1" },
  expiresAt: "2099-01-01T00:00:00Z",
  createdAt: "2026-11-06T00:00:00Z",
})

// The buttons render before the card's first read settles; wait for it, so
// the decision's refetch is a fetch of its own rather than that first read.
const settled = async () => {
  await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(1))
  await new Promise((resolve) => setTimeout(resolve, 0))
}

const renderCard = () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <ComposioActionApprovalCard proposal={proposal} />
    </QueryClientProvider>
  ))
}

describe("ComposioActionApprovalCard outcome", () => {
  beforeEach(() => {
    mocks.get.mockReset()
    mocks.approve.mockReset()
    mocks.deny.mockReset()
    mocks.report.mockReset()
  })

  it("reports a denial the server committed although its response errored", async () => {
    mocks.get
      .mockResolvedValueOnce({ ok: row("pending") })
      .mockResolvedValue({ ok: row("denied") })
    mocks.deny.mockResolvedValue({ err: new Error("connection reset") })
    renderCard()
    await settled()
    fireEvent.click(await screen.findByRole("button", { name: /reject/i }))
    await waitFor(() => {
      flush()
      expect(mocks.report).toHaveBeenCalledWith("rejected", "Delete page")
    })
    expect(mocks.report).toHaveBeenCalledTimes(1)
  })

  it("reports nothing when the refetch shows the proposal still pending", async () => {
    mocks.get.mockResolvedValue({ ok: row("pending") })
    mocks.approve.mockResolvedValue({ err: new Error("connection reset") })
    renderCard()
    await settled()
    fireEvent.click(await screen.findByRole("button", { name: /approve/i }))
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2))
    await Promise.resolve()
    flush()
    expect(mocks.report).not.toHaveBeenCalled()
  })

  it("reports an approval from the decision's own response", async () => {
    mocks.get.mockResolvedValue({ ok: row("pending") })
    mocks.approve.mockResolvedValue({ ok: row("approved") })
    renderCard()
    await settled()
    fireEvent.click(await screen.findByRole("button", { name: /approve/i }))
    await waitFor(() =>
      expect(mocks.report).toHaveBeenCalledWith("approved", "Delete page")
    )
  })

  it("follows a run the recovery read finds executing, and reports only once it settles", async () => {
    mocks.get
      .mockResolvedValueOnce({ ok: row("pending") })
      .mockResolvedValueOnce({ ok: row("executing") })
      .mockResolvedValue({ ok: row("approved") })
    mocks.approve.mockResolvedValue({ err: new Error("connection reset") })
    renderCard()
    await settled()
    fireEvent.click(await screen.findByRole("button", { name: /approve/i }))
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2))
    await Promise.resolve()
    flush()
    // Still running: "executing" is not an outcome.
    expect(mocks.report).not.toHaveBeenCalled()
    await waitFor(
      () => {
        flush()
        expect(mocks.report).toHaveBeenCalledWith("approved", "Delete page")
      },
      { timeout: 4000 }
    )
    expect(mocks.report).toHaveBeenCalledTimes(1)
  }, 10_000)

  it("reports the settled outcome when the approval itself answers executing", async () => {
    mocks.get
      .mockResolvedValueOnce({ ok: row("pending") })
      .mockResolvedValue({ ok: row("approved") })
    mocks.approve.mockResolvedValue({ ok: row("executing") })
    renderCard()
    await settled()
    fireEvent.click(await screen.findByRole("button", { name: /approve/i }))
    await waitFor(
      () => {
        flush()
        expect(mocks.report).toHaveBeenCalledWith("approved", "Delete page")
      },
      { timeout: 4000 }
    )
    expect(mocks.report).toHaveBeenCalledTimes(1)
  }, 10_000)

  it("stops following a recovered executing run once a status check fails", async () => {
    mocks.get
      .mockResolvedValueOnce({ ok: row("pending") })
      .mockResolvedValueOnce({ ok: row("executing") })
      .mockResolvedValue({ err: new Error("session expired") })
    mocks.approve.mockResolvedValue({ err: new Error("connection reset") })
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      renderCard()
      await settled()
      fireEvent.click(await screen.findByRole("button", { name: /approve/i }))
      await waitFor(
        () => {
          flush()
          expect(
            screen.getByText(/couldn't check whether it finished/i)
          ).toBeTruthy()
        },
        { timeout: 4000 }
      )
      const callsAtError = mocks.get.mock.calls.length
      await vi.advanceTimersByTimeAsync(3500)
      expect(mocks.get.mock.calls.length).toBe(callsAtError)
      expect(screen.getByRole("button", { name: /check again/i })).toBeTruthy()
      expect(mocks.report).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  }, 15_000)
})
