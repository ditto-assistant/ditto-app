/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AccountMergeRequest } from "@/api/accountMerge"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"

const state = vi.hoisted(() => ({
  requests: [] as AccountMergeRequest[],
  approveMutate: vi.fn(),
  invalidateAfterAccountMerge: vi.fn(async () => {}),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({
      uid: "dst",
      email: "hello@simplish.ai",
      displayName: "Christian",
    }),
    accountSessions: () => [],
    removeAccount: vi.fn(async () => {}),
  }),
}))

vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useAccessibleKnowledgeGraphs: () => ({
    data: { knowledgeGraphs: [] },
    isSuccess: true,
    isError: false,
  }),
}))

vi.mock("@/hooks/useAccountMerge", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useAccountMerge")>()),
  useAccountMergeRequests: () => ({
    get data() {
      return { requests: state.requests }
    },
    isSuccess: true,
    isError: false,
  }),
  useApproveAccountMerge: () => ({
    isPending: false,
    mutate: state.approveMutate,
  }),
  useCancelAccountMerge: () => ({ isPending: false, mutate: vi.fn() }),
  useRetryAccountMerge: () => ({ isPending: false, mutate: vi.fn() }),
  invalidateAfterAccountMerge: state.invalidateAfterAccountMerge,
}))

vi.mock("@/lib/errors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/errors")>()),
  sendErrorFeedback: vi.fn(),
}))

import AccountMergeRequests from "./AccountMergeRequests"

const makeRequest = (
  overrides: Partial<AccountMergeRequest> = {}
): AccountMergeRequest => ({
  id: "req-1",
  source: { uid: "src", email: "christian@gmail.com", displayName: "" },
  target: { uid: "dst", email: "hello@simplish.ai", displayName: "" },
  plan: { spaces: [] },
  status: "completed",
  stage: "deletion_requested",
  role: "target",
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  completedAt: "2026-11-20T12:00:00Z",
  summary: { spaces: [], credits: 0, notMoved: [] },
  ...overrides,
})

function renderRequests() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>
      <ConfirmationDialogProvider>
        <AccountMergeRequests />
      </ConfirmationDialogProvider>
    </QueryClientProvider>
  ))
}

beforeEach(() => {
  state.requests = []
  state.approveMutate.mockReset()
  state.invalidateAfterAccountMerge.mockClear()
})

afterEach(() => {
  cleanup()
  document.body.innerHTML = ""
})

describe("AccountMergeRequests", () => {
  it("renders a clean fallback when the merged source account was tombstoned", () => {
    state.requests = [
      makeRequest({
        source: { uid: "deleted:uuid-1", email: "", displayName: "" },
        target: { uid: "dst", email: "hello@simplish.ai", displayName: "" },
        status: "completed",
      }),
    ]
    renderRequests()
    expect(
      screen.getByText("Merged another account into hello@simplish.ai")
    ).toBeInTheDocument()
  })

  it("renders the source email in history when still present", () => {
    state.requests = [makeRequest({ status: "completed" })]
    renderRequests()
    expect(
      screen.getByText("Merged christian@gmail.com into hello@simplish.ai")
    ).toBeInTheDocument()
  })

  it("renders a clean fallback for outgoing pending requests with a redacted target", () => {
    state.requests = [
      makeRequest({
        status: "pending",
        stage: "",
        role: "source",
        target: { uid: "", email: "", displayName: "" },
        completedAt: undefined,
      }),
    ]
    renderRequests()
    expect(
      screen.getByText("Waiting for the other account to approve")
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        /Ditto deletes christian@gmail\.com after the other account approves\./
      )
    ).toBeInTheDocument()
  })

  it("uses role-aware target fallbacks for source-role running and failed rows", () => {
    state.requests = [
      makeRequest({
        id: "req-running",
        status: "running",
        stage: "data_moved",
        role: "source",
        target: { uid: "", email: "", displayName: "" },
        completedAt: undefined,
      }),
      makeRequest({
        id: "req-failed",
        status: "failed",
        stage: "data_moved",
        errorCode: "finish_failed",
        role: "source",
        target: { uid: "", email: "", displayName: "" },
        completedAt: undefined,
      }),
    ]
    renderRequests()
    expect(
      screen.getByText(
        /Spaces and credits from christian@gmail\.com are moving into the other account\./
      )
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        /Spaces and credits are already in the other account\. Try again to finish copying files and deleting christian@gmail\.com\./
      )
    ).toBeInTheDocument()
  })

  it("distinguishes background execution (stage '') from file-copy finishing and pre-move failures", () => {
    state.requests = [
      makeRequest({
        id: "req-exec",
        status: "running",
        stage: "",
        role: "target",
        completedAt: undefined,
      }),
      makeRequest({
        id: "req-failed-pre",
        status: "failed",
        stage: "",
        errorCode: "account_merge_failed",
        role: "target",
        completedAt: undefined,
      }),
    ]
    renderRequests()
    expect(screen.getByText("Merging accounts")).toBeInTheDocument()
    expect(
      screen.getByText(
        /Moving Spaces, memories and credits from christian@gmail\.com/
      )
    ).toBeInTheDocument()
    expect(screen.getByText("The merge didn't go through")).toBeInTheDocument()
    expect(screen.getByText(/Nothing was moved\./)).toBeInTheDocument()
    expect(screen.queryByTestId("merge-retry")).toBeNull()
  })

  it("shows an inline Connection interrupted notice inside ApproveMergeDialog on network drop while online", async () => {
    state.requests = [
      makeRequest({
        id: "req-pending",
        status: "pending",
        stage: "",
        role: "target",
        completedAt: undefined,
      }),
    ]
    state.approveMutate.mockRejectedValue(new TypeError("Failed to fetch"))

    renderRequests()
    await fireEvent.click(screen.getByRole("button", { name: "Review" }))
    flush()
    await fireEvent.input(screen.getByTestId("approve-merge-email"), {
      target: { value: "christian@gmail.com" },
    })
    flush()
    await fireEvent.click(screen.getByTestId("approve-merge-submit"))

    const notice = await waitFor(() =>
      screen.getByTestId("approve-merge-notice")
    )
    expect(notice).toHaveTextContent("Connection interrupted")
    expect(notice).not.toHaveTextContent("You're offline")
  })

  it("invalidates target caches even if a running merge completes while unmounted", () => {
    state.requests = [
      makeRequest({
        id: "req-remount",
        status: "running",
        stage: "",
        role: "target",
        completedAt: undefined,
      }),
    ]
    const first = renderRequests()
    expect(state.invalidateAfterAccountMerge).not.toHaveBeenCalled()
    first.unmount()

    state.requests = [
      makeRequest({
        id: "req-remount",
        status: "completed",
        stage: "deletion_requested",
        role: "target",
      }),
    ]
    renderRequests()
    expect(state.invalidateAfterAccountMerge).toHaveBeenCalledTimes(1)
  })
})
