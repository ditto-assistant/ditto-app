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
import { ConfirmCancelledError } from "@/lib/confirmIdentity"
import type {
  AccountMergeDecline,
  AccountMergeRequest,
} from "@/api/accountMerge"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"
import { MergeStoreSubscriptionNotice } from "@/components/merge/mergeParts"

const state = vi.hoisted(() => ({
  requests: [] as AccountMergeRequest[],
  pendingIncomingCount: undefined as number | undefined,
  declines: [] as AccountMergeDecline[],
  declinesError: undefined as unknown,
  declinesRefetch: vi.fn(async () => {}),
  approveMutate: vi.fn(),
  cancelMutate: vi.fn(async () => {}),
  declineAllMutate: vi.fn(async () => ({ declined: 0 })),
  undoDeclineMutate: vi.fn(async () => {}),
  removeAccount: vi.fn(async () => {}),
  accountSessions: [] as { id: string; uid: string }[],
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({
      uid: "dst",
      email: "hello@simplish.ai",
      displayName: "Christian",
    }),
    accountSessions: () => state.accountSessions,
    removeAccount: state.removeAccount,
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
      return {
        requests: state.requests,
        pendingIncomingCount: state.pendingIncomingCount,
      }
    },
    isSuccess: true,
    isError: false,
  }),
  useAccountMergeDeclines: () => ({
    get data() {
      return state.declinesError ? undefined : { declines: state.declines }
    },
    get error() {
      return state.declinesError
    },
    get isSuccess() {
      return !state.declinesError
    },
    get isError() {
      return Boolean(state.declinesError)
    },
    isFetching: false,
    refetch: state.declinesRefetch,
  }),
  useApproveAccountMerge: () => ({
    isPending: false,
    mutate: state.approveMutate,
  }),
  useCancelAccountMerge: () => ({
    isPending: false,
    mutate: state.cancelMutate,
  }),
  useDeclineAllAccountMerges: () => ({
    isPending: false,
    mutate: state.declineAllMutate,
  }),
  useUndoAccountMergeDecline: () => ({
    isPending: false,
    mutate: state.undoDeclineMutate,
  }),
  useRetryAccountMerge: () => ({ isPending: false, mutate: vi.fn() }),
}))

vi.mock("@/lib/errors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/errors")>()),
  sendErrorFeedback: vi.fn(),
}))

import {
  clearSeenMergeRequestStatesForTest,
  isMergeConnectionInterrupted,
  isPostMoveMergeState,
  reconcileAccountMergeRequests,
  recordAccountMergeRequestState,
} from "@/hooks/useAccountMerge"
import { DittoBackendError, DittoHTTPError } from "@/types/errors"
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
  state.pendingIncomingCount = undefined
  state.declines = []
  state.declinesError = undefined
  state.declinesRefetch.mockReset().mockResolvedValue(undefined)
  state.accountSessions = []
  state.approveMutate.mockReset()
  state.cancelMutate.mockReset().mockResolvedValue(undefined)
  state.declineAllMutate.mockReset().mockResolvedValue({ declined: 0 })
  state.undoDeclineMutate.mockReset().mockResolvedValue(undefined)
  state.removeAccount.mockReset().mockResolvedValue(undefined)
  clearSeenMergeRequestStatesForTest()
})

afterEach(() => {
  cleanup()
  document.body.innerHTML = ""
})

describe("MergeStoreSubscriptionNotice", () => {
  const shown = (codes: string[]) => {
    render(() => (
      <MergeStoreSubscriptionNotice
        notMoved={codes.map((code) => ({ code }))}
        sourceIsActive={false}
      />
    ))
    return screen.queryByTestId("store-subscription-notice")
  }

  it("speaks of store subscriptions when the account has a plan", () => {
    expect(shown(["api_keys", "subscription"])).toHaveTextContent(
      "If you subscribed through an app store"
    )
  })

  it("shows nothing when the account has no plan", () => {
    expect(shown(["api_keys"])).toBeNull()
  })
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

  it("distinguishes background execution (stage ''), retryable pre-move failures, and permanent refusals", () => {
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
      makeRequest({
        id: "req-failed-enc",
        status: "failed",
        stage: "",
        errorCode: "account_merge_encryption_unavailable",
        role: "target",
        completedAt: undefined,
      }),
      makeRequest({
        id: "req-failed-blocked",
        status: "failed",
        stage: "",
        errorCode: "account_merge_blocked",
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
    const retryButtons = screen.getAllByTestId("merge-retry")
    expect(retryButtons).toHaveLength(2)
    expect(retryButtons[0]).toHaveTextContent("Try again")
    expect(retryButtons[1]).toHaveTextContent("Try again")
  })

  it("offers Try again on a pre-move failure only to the receiving account", () => {
    state.requests = [
      makeRequest({
        id: "req-failed-pre-source",
        status: "failed",
        stage: "",
        errorCode: "account_merge_failed",
        role: "source",
        completedAt: undefined,
      }),
    ]
    renderRequests()
    expect(screen.getByText("The merge didn't go through")).toBeInTheDocument()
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

  it("stays quiet when the person closes the confirmation", async () => {
    state.requests = [
      makeRequest({
        id: "req-pending",
        status: "pending",
        stage: "",
        role: "target",
        completedAt: undefined,
      }),
    ]
    state.approveMutate.mockRejectedValue(new ConfirmCancelledError())

    renderRequests()
    await fireEvent.click(screen.getByRole("button", { name: "Review" }))
    flush()
    await fireEvent.input(screen.getByTestId("approve-merge-email"), {
      target: { value: "christian@gmail.com" },
    })
    flush()
    await fireEvent.click(screen.getByTestId("approve-merge-submit"))

    await waitFor(() => expect(state.approveMutate).toHaveBeenCalledOnce())
    flush()
    expect(screen.queryByTestId("approve-merge-notice")).toBeNull()
    expect(screen.getByTestId("approve-merge-dialog")).toBeInTheDocument()
  })

  it("does not show an approval failure notice when post-approval cleanup throws", async () => {
    const approved = makeRequest({
      id: "req-pending",
      status: "running",
      stage: "",
      role: "target",
      completedAt: undefined,
    })
    state.requests = [
      makeRequest({
        id: "req-pending",
        status: "pending",
        stage: "",
        role: "target",
        completedAt: undefined,
      }),
    ]
    state.accountSessions = [{ id: "slot-src", uid: "src" }]
    state.approveMutate.mockResolvedValue(approved)
    state.removeAccount.mockRejectedValue(new Error("storage unavailable"))

    renderRequests()
    await fireEvent.click(screen.getByRole("button", { name: "Review" }))
    flush()
    await fireEvent.input(screen.getByTestId("approve-merge-email"), {
      target: { value: "christian@gmail.com" },
    })
    flush()
    await fireEvent.click(screen.getByTestId("approve-merge-submit"))

    await waitFor(() =>
      expect(screen.queryByTestId("approve-merge-dialog")).toBeNull()
    )
    expect(screen.queryByTestId("approve-merge-notice")).toBeNull()
  })
})

describe("useAccountMerge reconciliation and error classification", () => {
  it("does not invalidate all caches on initial load of historical completed merges", () => {
    const client = new QueryClient()
    const spy = vi
      .spyOn(client, "invalidateQueries")
      .mockResolvedValue(undefined)

    const triggered = reconcileAccountMergeRequests(
      "dst",
      [makeRequest({ id: "req-old", status: "completed" })],
      client
    )
    expect(triggered).toBe(false)
    expect(spy).not.toHaveBeenCalled()
  })

  it("invalidates all target caches when a recorded running merge transitions to completed", () => {
    const client = new QueryClient()
    const spy = vi
      .spyOn(client, "invalidateQueries")
      .mockResolvedValue(undefined)

    recordAccountMergeRequestState("dst", {
      id: "req-remount",
      status: "running",
      stage: "",
    })

    const triggered = reconcileAccountMergeRequests(
      "dst",
      [
        makeRequest({
          id: "req-remount",
          status: "completed",
          stage: "deletion_requested",
        }),
      ],
      client
    )
    expect(triggered).toBe(true)
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it("preserves another account's running state across account switches while pruning stale keys for the active account", () => {
    const client = new QueryClient()
    const spy = vi
      .spyOn(client, "invalidateQueries")
      .mockResolvedValue(undefined)

    recordAccountMergeRequestState("account-a", {
      id: "req-1",
      status: "running",
      stage: "",
    })
    recordAccountMergeRequestState("account-b", {
      id: "req-b-old",
      status: "running",
      stage: "",
    })
    // Reconciling account-b prunes account-b's missing req-b-old without
    // discarding account-a's in-flight state.
    expect(reconcileAccountMergeRequests("account-b", [], client)).toBe(false)
    // Switching back to account-a after its merge completes still detects the
    // transition and invalidates target caches.
    expect(
      reconcileAccountMergeRequests(
        "account-a",
        [makeRequest({ id: "req-1", status: "completed" })],
        client
      )
    ).toBe(true)
    expect(spy).toHaveBeenCalledTimes(1)

    // Meanwhile account-b's pruned req-b-old is treated as first sight if seen
    // later as completed, so it does not trigger spurious broad invalidation.
    spy.mockClear()
    expect(
      reconcileAccountMergeRequests(
        "account-b",
        [makeRequest({ id: "req-b-old", status: "completed" })],
        client
      )
    ).toBe(false)
    expect(spy).not.toHaveBeenCalled()
  })

  it("classifies 502/504 and fetch drops as connection interrupted, but not backend error codes", () => {
    expect(isMergeConnectionInterrupted(new TypeError("Failed to fetch"))).toBe(
      true
    )
    expect(
      isMergeConnectionInterrupted(new DittoHTTPError(502, "Bad Gateway"))
    ).toBe(true)
    expect(
      isMergeConnectionInterrupted(new DittoHTTPError(504, "Gateway Timeout"))
    ).toBe(true)
    expect(
      isMergeConnectionInterrupted(
        new DittoHTTPError(500, "Internal Server Error")
      )
    ).toBe(false)
    expect(
      isMergeConnectionInterrupted(
        new DittoBackendError({
          status: 504,
          code: "account_merge_saving",
          message: "still saving",
        })
      )
    ).toBe(false)
    expect(isPostMoveMergeState("running", "")).toBe(false)
    expect(isPostMoveMergeState("running", "requested")).toBe(false)
    expect(isPostMoveMergeState("running", "data_moved")).toBe(true)
    expect(isPostMoveMergeState("completed", "deletion_requested")).toBe(true)
  })

  it("orders incoming pending requests newest first, offers Decline all and Decline for good, and lets declined senders be undone", async () => {
    state.requests = [
      makeRequest({
        id: "req-older",
        status: "pending",
        stage: "",
        role: "target",
        source: { uid: "src-1", email: "older@example.com", displayName: "" },
        sourceApprovedAt: "2026-12-30T01:00:00Z",
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        completedAt: undefined,
      }),
      makeRequest({
        id: "req-newer",
        status: "pending",
        stage: "",
        role: "target",
        source: { uid: "src-2", email: "newer@example.com", displayName: "" },
        sourceApprovedAt: "2026-12-30T05:00:00Z",
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        completedAt: undefined,
      }),
    ]
    state.pendingIncomingCount = 12
    state.declines = [
      {
        id: "dec-1",
        email: "blocked@example.com",
        displayName: "Blocked User",
        createdAt: "2026-12-29T10:00:00Z",
      },
    ]

    renderRequests()
    expect(
      screen.getByText(/Showing the newest 2 of 12 incoming merge requests/)
    ).toBeInTheDocument()

    const html = document.body.innerHTML
    expect(html.indexOf("newer@example.com")).toBeLessThan(
      html.indexOf("older@example.com")
    )

    await fireEvent.click(screen.getByTestId("merge-decline-all"))
    expect(state.declineAllMutate).toHaveBeenCalledWith({})

    const forGoodButtons = screen.getAllByTestId("merge-decline-for-good")
    await fireEvent.click(forGoodButtons[0])
    expect(state.cancelMutate).toHaveBeenCalledWith({
      id: "req-newer",
      decline: true,
      forGood: true,
    })

    expect(screen.getByText("blocked@example.com")).toBeInTheDocument()
    await fireEvent.click(screen.getByTestId("merge-decline-undo"))
    expect(state.undoDeclineMutate).toHaveBeenCalledWith({ id: "dec-1" })
  })

  it("renders outgoing requests above the incoming-requests header and falls back cleanly on invalid decline timestamps", () => {
    state.requests = [
      makeRequest({
        id: "req-outgoing",
        status: "pending",
        stage: "",
        role: "source",
        source: { uid: "dst", email: "hello@simplish.ai", displayName: "" },
        target: { uid: "", email: "target@example.com", displayName: "" },
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        completedAt: undefined,
      }),
      makeRequest({
        id: "req-in-1",
        status: "pending",
        stage: "",
        role: "target",
        source: { uid: "src-1", email: "first@example.com", displayName: "" },
        sourceApprovedAt: "2026-12-30T01:00:00Z",
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        completedAt: undefined,
      }),
      makeRequest({
        id: "req-in-2",
        status: "pending",
        stage: "",
        role: "target",
        source: { uid: "src-2", email: "second@example.com", displayName: "" },
        sourceApprovedAt: "2026-12-30T05:00:00Z",
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        completedAt: undefined,
      }),
    ]
    state.pendingIncomingCount = 2
    state.declines = [
      {
        id: "dec-bad-date",
        email: "bad-date@example.com",
        displayName: "",
        createdAt: "not-a-timestamp",
      },
    ]

    renderRequests()
    const html = document.body.innerHTML
    expect(html.indexOf("target@example.com")).toBeLessThan(
      html.indexOf("2 incoming merge requests")
    )
    expect(html.indexOf("2 incoming merge requests")).toBeLessThan(
      html.indexOf("second@example.com")
    )
    expect(document.body.textContent).not.toContain("Declined for good .")
    expect(
      screen.getByText("Future merge requests from this account are hidden.")
    ).toBeInTheDocument()
  })

  it("shows a retry row when declined merge senders fail with 5xx, but stays hidden on 404", async () => {
    state.declinesError = new DittoHTTPError(500, "Server error")
    renderRequests()
    expect(
      screen.getByText("Couldn't load declined merge senders")
    ).toBeInTheDocument()
    await fireEvent.click(screen.getByTestId("merge-declines-retry"))
    expect(state.declinesRefetch).toHaveBeenCalledTimes(1)

    cleanup()
    state.declinesError = new DittoHTTPError(404, "Not found")
    renderRequests()
    expect(
      screen.queryByText("Couldn't load declined merge senders")
    ).not.toBeInTheDocument()
  })
})
