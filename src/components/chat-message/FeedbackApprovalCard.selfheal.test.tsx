/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  submitAsync: vi.fn(),
  discard: vi.fn(),
  handleImageClick: vi.fn(),
  byKeyData: undefined as unknown,
  byKeySuccess: false,
  draftData: undefined as unknown,
  draftSuccess: false,
  draftError: false,
}))
vi.mock("@/hooks/useImageViewerHandler", () => ({
  useImageViewerHandler: () => ({
    handleImageClick: mocks.handleImageClick,
  }),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useFeedbackReports", () => ({
  useCreateFeedbackReport: () => ({
    isPending: false,
    mutateAsync: mocks.mutateAsync,
  }),
  useSubmitFeedbackDraft: () => ({
    isPending: false,
    mutateAsync: mocks.submitAsync,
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
    get isPending() {
      return !mocks.draftSuccess && !mocks.draftError
    },
  }),
  // The dialog's hooks; the dialog stays closed in these tests.
  useFeedbackMessages: () => ({ data: [], isSuccess: true, isPending: false }),
  useSendFeedbackFollowUp: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useAddFeedbackAttachment: () => ({ isPending: false, mutate: vi.fn() }),
  useSetFeedbackAttachmentIncluded: () => ({
    isPending: false,
    mutate: vi.fn(),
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
    mocks.mutateAsync.mockReset()
    mocks.submitAsync.mockReset()
    mocks.discard.mockReset()
    mocks.handleImageClick.mockReset()
    mocks.byKeyData = undefined
    mocks.byKeySuccess = false
    mocks.draftData = undefined
    mocks.draftSuccess = false
    mocks.draftError = false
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
    mocks.mutateAsync.mockResolvedValue({ id: "r1" })
    render(withQuery(() => <FeedbackApprovalCard proposal={legacyProposal} />))
    fireEvent.click(screen.getByRole("button", { name: /send to team/i }))
    await waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalledTimes(1))
    expect(mocks.mutateAsync.mock.calls[0][0]).toMatchObject({
      title: "Settings crash",
      sourceToolCallId: "call-1",
    })
    expect(mocks.submitAsync).not.toHaveBeenCalled()
  })

  it("draft Send submits the server-side draft instead of creating a report", async () => {
    mocks.draftData = draftRow
    mocks.draftSuccess = true
    mocks.submitAsync.mockResolvedValue({ ...draftRow, status: "new" })
    render(withQuery(() => <FeedbackApprovalCard proposal={draftProposal} />))
    expect(screen.getByText(/1 of 2 attachments/i)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: /send to team/i }))
    await waitFor(() => expect(mocks.submitAsync).toHaveBeenCalledTimes(1))
    expect(mocks.submitAsync.mock.calls[0][0]).toMatchObject({
      reportId: "draft-1",
      toolCallId: "call-1",
    })
    expect(mocks.mutateAsync).not.toHaveBeenCalled()
  })

  it("previews fetched images in the card and review while retaining attachment names", () => {
    mocks.draftData = {
      ...draftRow,
      attachments: draftRow.attachments.map((att) => ({
        ...att,
        url: `https://example.test/${att.filename}`,
      })),
    }
    mocks.draftSuccess = true
    render(withQuery(() => <FeedbackApprovalCard proposal={draftProposal} />))

    expect(
      screen.getByRole("img", { name: "shot.png" }).getAttribute("src")
    ).toBe("https://example.test/shot.png")
    fireEvent.click(
      screen.getByRole("button", { name: /review feedback draft/i })
    )
    expect(screen.getAllByText("shot.png").length).toBeGreaterThan(0)
    expect(
      document.querySelectorAll('img[src="https://example.test/shot.png"]')
        .length
    ).toBe(2)
    fireEvent.click(screen.getByRole("button", { name: "shot.png" }))
    expect(mocks.handleImageClick).toHaveBeenLastCalledWith(
      "https://example.test/shot.png",
      expect.objectContaining({ type: "image", filename: "shot.png" })
    )
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(
      document.querySelector('a[href="https://example.test/shot.png"]')
    ).toBeNull()
  })

  it("routes other attachment clicks through the viewer as files", () => {
    mocks.draftData = {
      ...draftRow,
      attachments: draftRow.attachments.map((att) =>
        att.kind === "file"
          ? { ...att, url: "https://example.test/log.txt" }
          : att
      ),
    }
    mocks.draftSuccess = true
    render(withQuery(() => <FeedbackApprovalCard proposal={draftProposal} />))
    fireEvent.click(
      screen.getByRole("button", { name: /review feedback draft/i })
    )
    fireEvent.click(screen.getByRole("button", { name: "log.txt" }))
    expect(mocks.handleImageClick).toHaveBeenCalledWith(
      "https://example.test/log.txt",
      expect.objectContaining({ type: "file", filename: "log.txt" })
    )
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

  it("dismissing a draft discards it and files nothing", () => {
    mocks.draftData = draftRow
    mocks.draftSuccess = true
    render(withQuery(() => <FeedbackApprovalCard proposal={draftProposal} />))
    fireEvent.click(screen.getByRole("button", { name: /dismiss/i }))
    expect(screen.getByText(/dismissed — nothing was sent/i)).toBeTruthy()
    expect(mocks.discard).toHaveBeenCalledWith({ reportId: "draft-1" })
    expect(mocks.submitAsync).not.toHaveBeenCalled()
    expect(mocks.mutateAsync).not.toHaveBeenCalled()
  })
})
