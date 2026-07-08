/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  byKeyData: undefined as unknown,
  byKeyPending: false,
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useFeedbackReports", () => ({
  useCreateFeedbackReport: () => ({
    isPending: false,
    mutateAsync: mocks.mutateAsync,
  }),
  useFeedbackReportByToolCall: () => ({
    get data() {
      return mocks.byKeyData
    },
    get isPending() {
      return mocks.byKeyPending
    },
  }),
}))

import { FeedbackApprovalCard } from "./FeedbackApprovalCard"

const withQuery = (ui: () => JSX.Element) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return () => (
    <QueryClientProvider client={queryClient}>{ui()}</QueryClientProvider>
  )
}

const proposal = {
  kind: "feedback_proposal" as const,
  status: "awaiting_confirmation",
  message: "",
  spec: {
    category: "bug",
    title: "Settings crash",
    summary: "Settings screen crashes on open.",
    userMessageQuote: "the settings screen crashes every time",
    sourceToolCallId: "call-1",
    reproductionSteps: [],
  },
}

describe("FeedbackApprovalCard self-heal", () => {
  beforeEach(() => {
    mocks.mutateAsync.mockReset()
    mocks.byKeyData = undefined
    mocks.byKeyPending = false
  })

  it("renders the Send button when the report has not been filed yet", () => {
    render(withQuery(() => <FeedbackApprovalCard proposal={proposal} />))
    expect(screen.getByRole("button", { name: /send to team/i })).toBeTruthy()
    expect(screen.getByText(/nothing is sent until you approve/i)).toBeTruthy()
  })

  it("self-heals to the terminal state when the by-tool-call lookup finds the report", () => {
    mocks.byKeyData = { id: "r1", title: "Settings crash" }
    render(withQuery(() => <FeedbackApprovalCard proposal={proposal} />))
    expect(screen.getByText(/sent to the ditto team/i)).toBeTruthy()
    expect(screen.queryByRole("button", { name: /send to team/i })).toBeNull()
  })

  it("sends the proposal spec including the tool-call id on Send", async () => {
    mocks.mutateAsync.mockResolvedValue({ id: "r1" })
    render(withQuery(() => <FeedbackApprovalCard proposal={proposal} />))
    fireEvent.click(screen.getByRole("button", { name: /send to team/i }))
    await waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalledTimes(1))
    expect(mocks.mutateAsync.mock.calls[0][0]).toMatchObject({
      title: "Settings crash",
      sourceToolCallId: "call-1",
    })
  })

  it("dismissing files nothing", () => {
    render(withQuery(() => <FeedbackApprovalCard proposal={proposal} />))
    fireEvent.click(screen.getByRole("button", { name: /dismiss/i }))
    expect(screen.getByText(/dismissed — nothing was sent/i)).toBeTruthy()
    expect(mocks.mutateAsync).not.toHaveBeenCalled()
  })
})
