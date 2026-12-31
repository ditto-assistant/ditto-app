import { flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import type { JSX } from "@solidjs/web"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { ComposioActionProposalResponse } from "@/api/composio"

// DITTO-2161: one Approve click must decide the card for good. The action ran
// on the first click in production, but the card kept painting a cached
// `pending` and offered Approve again after a remount or reload.

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  approve: vi.fn(),
  deny: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/api/composio", () => ({
  getComposioActionProposal: mocks.get,
  approveComposioActionProposal: mocks.approve,
  editComposioActionDraft: vi.fn(),
  denyComposioActionProposal: mocks.deny,
}))

import {
  ComposioActionApprovalCard,
  composioActionProposalQueryKey,
  resolveComposioProposalStatus,
} from "./ComposioActionApprovalCard"
import { type ComposioActionProposal } from "./composioActionApprovalCardProtocol"

const PROPOSAL_ID = "4fe876a5-485a-4fa8-b771-b9c1570f2832"

const envelope = (
  status: ComposioActionProposal["status"] = "awaiting_confirmation"
): ComposioActionProposal => ({
  kind: "composio_action_proposal",
  proposalId: PROPOSAL_ID,
  status,
  message: "",
  spec: {
    proposalId: PROPOSAL_ID,
    appName: "Supabase",
    toolkitSlug: "supabase",
    actionName: "Update Table Rows",
    toolSlug: "SUPABASE_UPDATE_TABLE_ROWS",
    arguments: { table: "qa_items", filters: { name: "eq.zebra81" } },
    expiresAt: "2026-11-03T03:46:31Z",
  },
})

const row = (
  status: ComposioActionProposalResponse["status"],
  extra: Partial<ComposioActionProposalResponse> = {}
): ComposioActionProposalResponse => ({
  proposalId: PROPOSAL_ID,
  status,
  toolkitSlug: "supabase",
  appName: "Supabase",
  toolSlug: "SUPABASE_UPDATE_TABLE_ROWS",
  actionName: "Update Table Rows",
  arguments: { table: "qa_items" },
  expiresAt: "2026-11-03T03:46:31Z",
  createdAt: "2026-11-03T03:16:31Z",
  ...extra,
})

const never = () => new Promise<never>(() => {})

// The app's defaults (src/lib/queryClient.ts): five minutes fresh. That
// default is what kept the pre-click `pending` alive, so the tests use it.
const newClient = () =>
  new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 5 * 60 * 1000 } },
  })

const mount = (client: QueryClient, ui: () => JSX.Element) =>
  render(() => (
    <QueryClientProvider client={client}>{ui()}</QueryClientProvider>
  ))

const approveButton = () => screen.queryByRole("button", { name: /approve/i })

describe("resolveComposioProposalStatus", () => {
  it("lets a terminal envelope beat a stale pending row", () => {
    expect(resolveComposioProposalStatus("pending", "approved")).toBe(
      "approved"
    )
  })
  it("lets the live row decide between two terminal states", () => {
    expect(resolveComposioProposalStatus("failed", "approved")).toBe("failed")
  })
  it("keeps executing over pending from either side", () => {
    expect(resolveComposioProposalStatus("pending", "executing")).toBe(
      "executing"
    )
    expect(
      resolveComposioProposalStatus("executing", "awaiting_confirmation")
    ).toBe("executing")
  })
  it("falls back to the envelope before the row loads", () => {
    expect(
      resolveComposioProposalStatus(undefined, "awaiting_confirmation")
    ).toBe("awaiting_confirmation")
  })
})

describe("ComposioActionApprovalCard decision durability", () => {
  beforeEach(() => {
    mocks.get.mockReset()
    mocks.approve.mockReset()
    mocks.deny.mockReset()
  })

  it("does not re-offer Approve when a cached pending row meets an approved envelope", async () => {
    // The reload case: IndexedDB restored the row fetched before the click,
    // the conversation's stored envelope was rewritten to approved, and the
    // revalidation has not answered yet.
    const client = newClient()
    client.setQueryData(
      composioActionProposalQueryKey("u1", PROPOSAL_ID),
      row("pending")
    )
    mocks.get.mockImplementation(never)
    mount(client, () => (
      <ComposioActionApprovalCard proposal={envelope("approved")} />
    ))
    flush()
    expect(screen.getByText(/approved and completed/i)).toBeTruthy()
    expect(approveButton()).toBeNull()
  })

  it("draws a card whose stored proposal has no arguments", () => {
    const stored = envelope()
    Reflect.deleteProperty(stored.spec, "arguments")
    mocks.get.mockImplementation(never)
    mount(newClient(), () => <ComposioActionApprovalCard proposal={stored} />)
    flush()
    expect(screen.getByText("Review details")).toBeTruthy()
  })

  it("revalidates a cached pending row on mount instead of trusting it", async () => {
    const client = newClient()
    client.setQueryData(
      composioActionProposalQueryKey("u1", PROPOSAL_ID),
      row("pending")
    )
    mocks.get.mockResolvedValue({ ok: row("approved") })
    mount(client, () => <ComposioActionApprovalCard proposal={envelope()} />)
    await waitFor(() =>
      expect(screen.getByText(/approved and completed/i)).toBeTruthy()
    )
    expect(mocks.get).toHaveBeenCalled()
    expect(approveButton()).toBeNull()
  })

  it("keeps one approval decided across a remount with the pre-click envelope", async () => {
    const client = newClient()
    mocks.get.mockImplementation(never)
    mocks.get.mockResolvedValueOnce({ ok: row("pending") })
    mocks.approve.mockResolvedValue({
      ok: row("approved", {
        result: { updated: 1 },
        executedAt: "2026-11-03T03:16:48Z",
      }),
    })
    const first = mount(client, () => (
      <ComposioActionApprovalCard proposal={envelope()} />
    ))
    await waitFor(() => expect(approveButton()).toBeEnabled())
    fireEvent.click(approveButton()!)
    flush()
    await waitFor(() =>
      expect(screen.getByText(/approved and completed/i)).toBeTruthy()
    )
    expect(mocks.approve).toHaveBeenCalledTimes(1)
    // The outcome is in the shared cache that IndexedDB persists, not only
    // in the component that was clicked.
    expect(
      client.getQueryData<ComposioActionProposalResponse>(
        composioActionProposalQueryKey("u1", PROPOSAL_ID)
      )?.status
    ).toBe("approved")
    // Decided cards collapse automatically; expanding reveals the returned result without a reload.
    expect(screen.queryByText(/"updated": 1/)).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /show details/i }))
    flush()
    expect(screen.getByText(/"updated": 1/)).toBeTruthy()

    first.unmount()
    // Remount (the message re-rendered, or the page reloaded and restored the
    // cache) with the envelope as it was before the click and a revalidation
    // that has not answered.
    mount(client, () => <ComposioActionApprovalCard proposal={envelope()} />)
    flush()
    expect(screen.getByText(/approved and completed/i)).toBeTruthy()
    expect(approveButton()).toBeNull()
    expect(mocks.approve).toHaveBeenCalledTimes(1)
  })

  it("lets only one copy of a card send a decision while one is in flight", async () => {
    const client = newClient()
    mocks.get.mockResolvedValue({ ok: row("pending") })
    let finish: (value: {
      ok: ComposioActionProposalResponse
    }) => void = () => {}
    mocks.approve.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    mount(client, () => (
      <>
        <ComposioActionApprovalCard proposal={envelope()} />
        <ComposioActionApprovalCard proposal={envelope()} />
      </>
    ))
    await waitFor(() => {
      const buttons = screen.getAllByRole("button", { name: /approve/i })
      expect(buttons).toHaveLength(2)
      for (const button of buttons) expect(button).toBeEnabled()
    })
    fireEvent.click(screen.getAllByRole("button", { name: /approve/i })[0])
    flush()
    // The other copy's buttons are disabled while the request is out, and a
    // click on them sends nothing.
    await waitFor(() =>
      expect(
        screen
          .getAllByRole("button", { name: /reject/i })
          .every((button) => (button as HTMLButtonElement).disabled)
      ).toBe(true)
    )
    const rejects = screen.getAllByRole("button", { name: /reject/i })
    fireEvent.click(rejects[1])
    flush()
    expect(mocks.approve).toHaveBeenCalledTimes(1)
    expect(mocks.deny).not.toHaveBeenCalled()

    finish({ ok: row("approved") })
    await waitFor(() =>
      expect(screen.getAllByText(/approved and completed/i)).toHaveLength(2)
    )
    expect(approveButton()).toBeNull()
  })

  it("stops polling and says so when checks on a running approval fail", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const client = newClient()
      client.setQueryData(
        composioActionProposalQueryKey("u1", PROPOSAL_ID),
        row("executing")
      )
      mocks.get.mockResolvedValue({ err: new Error("session expired") })
      mount(client, () => <ComposioActionApprovalCard proposal={envelope()} />)
      await waitFor(() =>
        expect(
          screen.getByText(/couldn't check whether it finished/i)
        ).toBeTruthy()
      )
      const callsAtError = mocks.get.mock.calls.length
      await vi.advanceTimersByTimeAsync(20_000)
      expect(mocks.get.mock.calls.length).toBe(callsAtError)
      expect(approveButton()).toBeNull()

      // A manual check recovers once the server answers again.
      mocks.get.mockResolvedValue({ ok: row("approved") })
      fireEvent.click(screen.getByRole("button", { name: /check again/i }))
      await waitFor(() =>
        expect(screen.getByText(/approved and completed/i)).toBeTruthy()
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it("shows the manual check when the first status check of an executing card fails", async () => {
    const client = newClient()
    mocks.get.mockResolvedValue({ err: new Error("session expired") })
    mount(client, () => (
      <ComposioActionApprovalCard proposal={envelope("executing")} />
    ))
    await waitFor(() =>
      expect(
        screen.getByText(/couldn't check whether it finished/i)
      ).toBeTruthy()
    )
    expect(screen.getByRole("button", { name: /check again/i })).toBeTruthy()
    expect(approveButton()).toBeNull()
  })

  it("keeps a rejection decided across a remount", async () => {
    const client = newClient()
    mocks.get.mockResolvedValue({ ok: row("pending") })
    mocks.deny.mockResolvedValue({ ok: row("denied") })
    const first = mount(client, () => (
      <ComposioActionApprovalCard proposal={envelope()} />
    ))
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /reject/i })).toBeEnabled()
    )
    fireEvent.click(screen.getByRole("button", { name: /reject/i }))
    flush()
    await waitFor(() =>
      expect(screen.getByText(/rejected — nothing was changed/i)).toBeTruthy()
    )
    first.unmount()
    mocks.get.mockImplementation(never)
    mount(client, () => <ComposioActionApprovalCard proposal={envelope()} />)
    flush()
    expect(screen.getByText(/rejected — nothing was changed/i)).toBeTruthy()
    expect(approveButton()).toBeNull()
  })
})
