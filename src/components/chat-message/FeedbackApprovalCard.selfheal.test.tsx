import { flush } from "solid-js"
/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"

import { beforeEach, describe, expect, it, vi } from "vitest"
import { DittoHTTPError } from "@/types/errors"

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  submitAsync: vi.fn(),
  discard: vi.fn(),
  report: vi.fn(),
  byKeyData: undefined as unknown,
  byKeySuccess: false,
  draftData: undefined as unknown,
  draftSuccess: false,
  draftError: false,
  draftErrorValue: null as unknown,
  refetch: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useFeedbackReports", () => ({
  useCreateFeedbackReport: () => ({
    isPending: false,
    mutate: mocks.mutate,
  }),
  useSubmitFeedbackDraft: () => ({
    isPending: false,
    mutate: mocks.submitAsync,
  }),
  useDeleteFeedbackDraft: () => ({ isPending: false, mutate: mocks.discard }),
  useFeedbackReportByToolCall: () => ({
    get data() {
      return mocks.byKeyData
    },
    get isSuccess() {
      return mocks.byKeySuccess
    },
    get isPending() {
      return !mocks.byKeySuccess
    },
  }),
  useFeedbackReport: () => ({
    get data() {
      return mocks.draftData
    },
    get isSuccess() {
      return mocks.draftSuccess
    },
    get isError() {
      return mocks.draftError
    },
    get error() {
      return mocks.draftErrorValue
    },
    get isPending() {
      return !mocks.draftSuccess && !mocks.draftError
    },
    refetch: mocks.refetch,
  }),
  // The dialog's hooks; the dialog stays closed in these tests.
  useFeedbackMessages: () => ({ data: [], isSuccess: true, isPending: false }),
  useSendFeedbackFollowUp: () => ({ isPending: false, mutate: vi.fn() }),
  useAddFeedbackAttachment: () => ({ isPending: false, mutate: vi.fn() }),
  useSetFeedbackAttachmentIncluded: () => ({
    isPending: false,
    mutate: vi.fn(),
  }),
}))

vi.mock("./cardOutcome", () => ({ useCardOutcome: () => mocks.report }))

import { FeedbackApprovalCard } from "./FeedbackApprovalCard"
import type { JSX } from "@solidjs/web"

const withQuery = (ui: () => JSX.Element) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return () => (
    <QueryClientProvider client={queryClient}>{ui()}</QueryClientProvider>
  )
}

const legacyProposal = {
  kind: "feedback_proposal" as const,
  status: "awaiting_confirmation",
  message: "",
  attachments: [],
  spec: {
    category: "bug",
    title: "Settings crash",
    summary: "Settings screen crashes on open.",
    userMessageQuote: "the settings screen crashes every time",
    sourceToolCallId: "call-1",
    reproductionSteps: [],
  },
}

const draftProposal = {
  ...legacyProposal,
  draftId: "draft-1",
  draftRevision: 1,
  attachments: [
    { id: "a1", kind: "image", filename: "shot.png", included: true },
    { id: "a2", kind: "file", filename: "log.txt", included: false },
  ],
}

const draftRow = {
  id: "draft-1",
  userId: "u1",
  category: "bug",
  status: "draft",
  title: "Settings crash",
  summary: "Settings screen crashes on open.",
  createdAt: "2026-09-12T00:00:00Z",
  draftRevision: 1,
  reproductionSteps: [],
  attachments: draftProposal.attachments.map((a) => ({
    ...a,
    addedBy: "agent",
  })),
  engineering: null,
}

describe("FeedbackApprovalCard", () => {
  beforeEach(() => {
    mocks.mutate.mockReset()
    mocks.submitAsync.mockReset()
    mocks.discard.mockReset()
    mocks.report.mockReset()
    mocks.byKeyData = undefined
    mocks.byKeySuccess = false
    mocks.draftData = undefined
    mocks.draftSuccess = false
    mocks.draftError = false
    mocks.draftErrorValue = null
    mocks.refetch.mockReset()
  })

  it("renders a compact card with Send and Review for an unsent legacy proposal", () => {
    render(withQuery(() => <FeedbackApprovalCard proposal={legacyProposal} />))
    expect(screen.getByRole("button", { name: /send to team/i })).toBeTruthy()
    expect(screen.getByRole("button", { name: /^review$/i })).toBeTruthy()
    // Compact: the quote is not shown inline (it lives in the review dialog).
    expect(
      screen.queryByText(/the settings screen crashes every time/i)
    ).toBeNull()
  })

  it("self-heals a legacy card to sent when the by-tool-call lookup finds the report", () => {
    mocks.byKeyData = {
      ...draftRow,
      id: "r1",
      status: "new",
      ticketNumber: 7,
    }
    mocks.byKeySuccess = true
    render(withQuery(() => <FeedbackApprovalCard proposal={legacyProposal} />))
    expect(screen.getByText(/sent to the ditto team/i)).toBeTruthy()
    expect(screen.getByText("FB-7")).toBeTruthy()
    expect(screen.queryByRole("button", { name: /send to team/i })).toBeNull()
  })

  it("legacy Send creates the report with the tool-call id", async () => {
    mocks.mutate.mockResolvedValue({ id: "r1" })
    render(withQuery(() => <FeedbackApprovalCard proposal={legacyProposal} />))
    fireEvent.click(screen.getByRole("button", { name: /send to team/i }))
    flush()
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledTimes(1))
    expect(mocks.mutate.mock.calls[0][0]).toMatchObject({
      title: "Settings crash",
      sourceToolCallId: "call-1",
    })
    expect(mocks.submitAsync).not.toHaveBeenCalled()
  })

  it("legacy Send without sourceToolCallId preserves the created report id for standing approval", async () => {
    mocks.mutate.mockResolvedValue({ id: "r-legacy-99" })
    const noSourceProposal = {
      ...legacyProposal,
      spec: { ...legacyProposal.spec, sourceToolCallId: undefined },
    }
    render(
      withQuery(() => (
        <FeedbackApprovalCard
          proposal={noSourceProposal}
          idempotencyKey="call-legacy-99"
        />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: /send to team/i }))
    flush()
    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledTimes(1))
    expect(await screen.findByText(/sent to the ditto team/i)).toBeTruthy()
  })

  it("draft Send submits the server-side draft instead of creating a report", async () => {
    mocks.draftData = draftRow
    mocks.draftSuccess = true
    mocks.submitAsync.mockResolvedValue({ ...draftRow, status: "new" })
    render(withQuery(() => <FeedbackApprovalCard proposal={draftProposal} />))
    expect(screen.getByText(/1 of 2 attachments/i)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: /send to team/i }))
    flush()
    await waitFor(() => expect(mocks.submitAsync).toHaveBeenCalledTimes(1))
    expect(mocks.submitAsync.mock.calls[0][0]).toMatchObject({
      reportId: "draft-1",
      toolCallId: "call-1",
    })
    expect(mocks.mutate).not.toHaveBeenCalled()
  })

  it("a draft card renders the server's latest title and heals to sent", () => {
    mocks.draftData = { ...draftRow, title: "Settings screen crashes on open" }
    mocks.draftSuccess = true
    render(withQuery(() => <FeedbackApprovalCard proposal={draftProposal} />))
    expect(screen.getByText("Settings screen crashes on open")).toBeTruthy()
    mocks.draftData = { ...draftRow, status: "new", ticketNumber: 3 }
    render(withQuery(() => <FeedbackApprovalCard proposal={draftProposal} />))
    expect(screen.getByText(/sent to the ditto team/i)).toBeTruthy()
  })

  it("an older card for a revised draft reads as superseded", () => {
    mocks.draftData = { ...draftRow, draftRevision: 2 }
    mocks.draftSuccess = true
    render(withQuery(() => <FeedbackApprovalCard proposal={draftProposal} />))
    expect(screen.getByText(/updated — see the newer draft/i)).toBeTruthy()
    expect(screen.queryByRole("button", { name: /send to team/i })).toBeNull()
  })

  it("an updated card shows its own revision while the cached draft is older, and refetches", () => {
    // backend#2908: update_feedback_draft's card mounted within staleTime of
    // the first card's fetch, so the cache still held revision 1.
    mocks.draftData = draftRow
    mocks.draftSuccess = true
    const updated = {
      ...draftProposal,
      draftRevision: 2,
      spec: { ...draftProposal.spec, title: "Settings crashes on iPad only" },
    }
    render(withQuery(() => <FeedbackApprovalCard proposal={updated} />))
    flush()
    expect(screen.getByText("Settings crashes on iPad only")).toBeTruthy()
    expect(screen.queryByText("Settings crash")).toBeNull()
    expect(screen.getByRole("button", { name: /send to team/i })).toBeTruthy()
    expect(mocks.refetch).toHaveBeenCalledTimes(1)
  })

  it("a current cached draft does not trigger a refetch", () => {
    mocks.draftData = draftRow
    mocks.draftSuccess = true
    render(withQuery(() => <FeedbackApprovalCard proposal={draftProposal} />))
    flush()
    expect(mocks.refetch).not.toHaveBeenCalled()
  })

  it("dismissing a draft discards it and files nothing", () => {
    mocks.draftData = draftRow
    mocks.draftSuccess = true
    render(withQuery(() => <FeedbackApprovalCard proposal={draftProposal} />))
    fireEvent.click(screen.getByRole("button", { name: /dismiss/i }))
    flush()
    expect(screen.getByText(/dismissed — nothing was sent/i)).toBeTruthy()
    expect(mocks.discard).toHaveBeenCalledWith({ reportId: "draft-1" })
    expect(mocks.submitAsync).not.toHaveBeenCalled()
    expect(mocks.mutate).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: /show details/i }))
    flush()
    expect(
      screen.getByRole("button", {
        name: "Review feedback draft: Settings crash",
      })
    ).toBeTruthy()
  })

  it("tells the agent about a dismissal even when the draft cannot be deleted", async () => {
    mocks.draftData = draftRow
    mocks.draftSuccess = true
    mocks.discard.mockRejectedValue(new Error("Network down"))
    render(withQuery(() => <FeedbackApprovalCard proposal={draftProposal} />))
    fireEvent.click(screen.getByRole("button", { name: /dismiss/i }))
    flush()
    expect(screen.getByText(/dismissed — nothing was sent/i)).toBeTruthy()
    await waitFor(() =>
      expect(mocks.report).toHaveBeenCalledWith("dismissed", "Settings crash")
    )
    expect(mocks.report).toHaveBeenCalledTimes(1)
  })

  it("tells the agent about a dismissal at once, without waiting for the delete", () => {
    mocks.draftData = draftRow
    mocks.draftSuccess = true
    mocks.discard.mockReturnValue(new Promise(() => {}))
    render(withQuery(() => <FeedbackApprovalCard proposal={draftProposal} />))
    fireEvent.click(screen.getByRole("button", { name: /dismiss/i }))
    flush()
    expect(mocks.discard).toHaveBeenCalledWith({ reportId: "draft-1" })
    expect(mocks.report).toHaveBeenCalledWith("dismissed", "Settings crash")
  })

  it("marks a draft card dismissed on 404 or null result, but keeps it pending on transient server errors", () => {
    mocks.draftError = true
    mocks.draftErrorValue = new DittoHTTPError(500, "internal error")
    const transient = render(
      withQuery(() => <FeedbackApprovalCard proposal={draftProposal} />)
    )
    expect(screen.getByRole("button", { name: /send to team/i })).toBeTruthy()
    expect(screen.queryByText(/dismissed — nothing was sent/i)).toBeNull()
    transient.unmount()

    mocks.draftError = false
    mocks.draftErrorValue = null
    mocks.draftSuccess = true
    mocks.draftData = null
    const notFoundNull = render(
      withQuery(() => <FeedbackApprovalCard proposal={draftProposal} />)
    )
    expect(screen.getByText(/dismissed — nothing was sent/i)).toBeTruthy()
    expect(screen.queryByRole("button", { name: /send to team/i })).toBeNull()
    notFoundNull.unmount()

    mocks.draftSuccess = false
    mocks.draftData = undefined
    mocks.draftError = true
    mocks.draftErrorValue = new DittoHTTPError(404, "feedback report not found")
    render(withQuery(() => <FeedbackApprovalCard proposal={draftProposal} />))
    expect(screen.getByText(/dismissed — nothing was sent/i)).toBeTruthy()
    expect(screen.queryByRole("button", { name: /send to team/i })).toBeNull()
  })
})
