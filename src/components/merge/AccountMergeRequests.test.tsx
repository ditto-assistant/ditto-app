/// <reference lib="dom" />
import { cleanup, render, screen } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AccountMergeRequest } from "@/api/accountMerge"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"

const state = vi.hoisted(() => ({
  requests: [] as AccountMergeRequest[],
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({
      uid: "dst",
      email: "hello@simplish.ai",
      displayName: "Christian",
    }),
  }),
}))

vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useAccessibleKnowledgeGraphs: () => ({
    data: [],
    isSuccess: true,
    isError: false,
  }),
}))

vi.mock("@/hooks/useAccountMerge", () => ({
  useAccountMergeRequests: () => ({
    get data() {
      return { requests: state.requests }
    },
    isSuccess: true,
    isError: false,
  }),
  useApproveAccountMerge: () => ({ isPending: false, mutate: vi.fn() }),
  useCancelAccountMerge: () => ({ isPending: false, mutate: vi.fn() }),
  useRetryAccountMerge: () => ({ isPending: false, mutate: vi.fn() }),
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
})
