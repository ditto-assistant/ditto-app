import { flush } from "solid-js"
/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, Show } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import FeedbackTabContent from "./FeedbackTabContent"
import { registerSurfaceLeaveGuard } from "@/lib/surfaceLeaveGuard"

const mocks = vi.hoisted(() => ({
  message: "",
  setMessage: vi.fn(),
  focusMainInput: vi.fn(),
  handleSubmit: vi.fn(),
  requestNewChat: vi.fn(),
  activeThreadId: null as string | null,
  setActiveThreadId: vi.fn(),
  uid: "feedback-user",
  queuePrefill: vi.fn(),
  searchParams: {} as Record<string, string | undefined>,
  setSearchParams: vi.fn(),
  reportId: undefined as (() => string | undefined) | undefined,
  reports: {
    isSuccess: true,
    isPending: false,

    isRefetchError: false,
    isError: false,
    data: [] as unknown[],
    error: undefined as Error | undefined,
    refetch: vi.fn(),
  },
  summary: {
    isSuccess: true,
    counts: { new: 2, resolved: 2, closed: 1, draft: 1 },
    data: { counts: { new: 2, resolved: 2, closed: 1, draft: 1 }, total: 6 },
  },
}))

vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({
    message: () => mocks.message,
    setMessage: mocks.setMessage,
    focusMainInput: mocks.focusMainInput,
    handleSubmit: mocks.handleSubmit,
  }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  requestNewChat: mocks.requestNewChat,
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => mocks.activeThreadId,
    setActiveThreadId: mocks.setActiveThreadId,
  }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: mocks.uid }) }),
}))
vi.mock("@/lib/pendingComposerPrefill", () => ({
  queueComposerPrefill: mocks.queuePrefill,
}))

vi.mock("@solidjs/router", () => ({
  useSearchParams: () => [mocks.searchParams, mocks.setSearchParams],
}))

vi.mock("@/hooks/useFeedbackReports", () => ({
  useFeedbackReport: (id: () => string | undefined) => {
    mocks.reportId = id
    return { isSuccess: false, data: undefined }
  },
  useFeedbackReports: () => mocks.reports,
  useFeedbackSummary: () => mocks.summary,
}))

vi.mock("@/components/chat-message/FeedbackReportDialog", () => ({
  // Renders its state so the list's badge rule is observable.
  FeedbackEngineeringBadge: (props: { state?: string }) =>
    props.state ? (
      <span data-testid="engineering-badge">{props.state}</span>
    ) : null,
  // A Solid component runs once: read `open` inside JSX so it stays reactive.
  FeedbackReportDialog: (props: { open: boolean }) => (
    <Show when={props.open}>
      <div data-testid="feedback-report-dialog" />
    </Show>
  ),
  FeedbackStatusBadge: () => null,
}))

describe("FeedbackTabContent empty state", () => {
  beforeEach(() => {
    mocks.message = ""
    mocks.uid = "feedback-user"
    mocks.setMessage.mockClear()
    mocks.focusMainInput.mockClear()
    mocks.handleSubmit.mockClear()
    mocks.requestNewChat.mockClear()
    mocks.activeThreadId = null
    mocks.setActiveThreadId.mockClear()
    mocks.queuePrefill.mockClear()
    mocks.searchParams = {}
    mocks.setSearchParams.mockClear()
    mocks.reportId = undefined
    mocks.reports = {
      isSuccess: true,
      isPending: false,

      isRefetchError: false,
      isError: false,
      data: [],
      error: undefined,
      refetch: vi.fn(),
    }
    mocks.summary = {
      isSuccess: true,
      counts: { new: 2, resolved: 2, closed: 1, draft: 1 },
      data: { counts: { new: 2, resolved: 2, closed: 1, draft: 1 }, total: 6 },
    }
  })

  afterEach(() => cleanup())

  it("opens the report a feedback notification links to and consumes the link", async () => {
    mocks.searchParams = { report: "rep-42" }
    render(() => <FeedbackTabContent />)
    flush()

    await waitFor(() =>
      expect(screen.getByTestId("feedback-report-dialog")).toBeInTheDocument()
    )
    expect(mocks.reportId?.()).toBe("rep-42")
    expect(mocks.setSearchParams).toHaveBeenCalledWith(
      { report: undefined },
      { replace: true, scroll: false }
    )
  })

  it("opens no report without a report link", () => {
    render(() => <FeedbackTabContent />)
    flush()

    expect(screen.queryByTestId("feedback-report-dialog")).toBeNull()
    expect(mocks.setSearchParams).not.toHaveBeenCalled()
  })

  it("starts a report draft in chat without sending it", async () => {
    render(() => <FeedbackTabContent />)

    expect(
      screen.getByRole("group", { name: "Filter feedback" })
    ).toBeInTheDocument()
    expect(
      screen.getByText(/nothing is sent until you choose to send it/i)
    ).toBeInTheDocument()

    await fireEvent.click(
      screen.getByRole("button", { name: "Start a report in chat" })
    )
    flush()

    expect(mocks.requestNewChat).toHaveBeenCalledOnce()
    expect(mocks.setMessage).toHaveBeenCalledWith(
      "Help me draft a report about a problem or idea. Don't send it yet."
    )
    await waitFor(() => expect(mocks.focusMainInput).toHaveBeenCalledOnce())
    expect(mocks.handleSubmit).not.toHaveBeenCalled()
  })

  it("preserves an existing chat draft when opening report help", async () => {
    mocks.message = "Keep this draft intact"
    render(() => <FeedbackTabContent />)

    await fireEvent.click(
      screen.getByRole("button", { name: "Start a report in chat" })
    )
    flush()

    expect(mocks.requestNewChat).toHaveBeenCalledOnce()
    expect(mocks.setMessage).not.toHaveBeenCalled()
    await waitFor(() => expect(mocks.focusMainInput).toHaveBeenCalledOnce())
    expect(mocks.handleSubmit).not.toHaveBeenCalled()
  })

  it("does not change the active thread while the account identity is unresolved", async () => {
    mocks.uid = ""
    mocks.activeThreadId = "current-thread"
    render(() => <FeedbackTabContent />)
    fireEvent.click(
      screen.getByRole("button", { name: "Start a report in chat" })
    )
    flush()
    expect(mocks.queuePrefill).not.toHaveBeenCalled()
    expect(mocks.setActiveThreadId).not.toHaveBeenCalled()
    expect(mocks.requestNewChat).not.toHaveBeenCalled()
  })

  it("routes a selected thread draft to a fresh main chat without overwriting its draft", async () => {
    mocks.activeThreadId = "selected-thread"
    mocks.message = "Keep this thread draft intact"
    render(() => <FeedbackTabContent />)

    await fireEvent.click(
      screen.getByRole("button", { name: "Start a report in chat" })
    )
    flush()

    expect(mocks.queuePrefill).toHaveBeenCalledWith(
      "feedback-user",
      "main",
      "Help me draft a report about a problem or idea. Don't send it yet.",
      { onBlocked: "discard" }
    )
    expect(mocks.setActiveThreadId).toHaveBeenCalledWith(null)
    expect(mocks.requestNewChat).toHaveBeenCalledOnce()
    expect(mocks.setMessage).not.toHaveBeenCalled()
    await waitFor(() => expect(mocks.focusMainInput).toHaveBeenCalledOnce())
    expect(mocks.handleSubmit).not.toHaveBeenCalled()
  })

  it.each([
    [null, false],
    ["selected-thread", false],
    [null, true],
    ["selected-thread", true],
  ] as const)(
    "defers all report mutations until leave approval: thread=%s allowed=%s",
    async (threadId, allowed) => {
      mocks.activeThreadId = threadId
      let decide: ((allowed: boolean) => void) | undefined
      const beforeLeave = vi.fn(
        () =>
          new Promise<boolean>((resolve) => {
            decide = resolve
          })
      )
      const unregister = registerSurfaceLeaveGuard({
        shouldBlock: () => true,
        beforeLeave,
      })
      const expectUnchanged = () => {
        expect(mocks.requestNewChat).not.toHaveBeenCalled()
        expect(mocks.setActiveThreadId).not.toHaveBeenCalled()
        expect(mocks.queuePrefill).not.toHaveBeenCalled()
        expect(mocks.setMessage).not.toHaveBeenCalled()
        expect(mocks.focusMainInput).not.toHaveBeenCalled()
      }
      try {
        render(() => <FeedbackTabContent />)
        await fireEvent.click(
          screen.getByRole("button", { name: "Start a report in chat" })
        )
        flush()
        expect(beforeLeave).toHaveBeenCalledOnce()
        expectUnchanged()
        decide!(allowed)
        await Promise.resolve()
        if (!allowed) {
          expectUnchanged()
          expect(mocks.activeThreadId).toBe(threadId)
        } else {
          await waitFor(() =>
            expect(mocks.requestNewChat).toHaveBeenCalledOnce()
          )
          if (threadId) {
            expect(mocks.setActiveThreadId).toHaveBeenCalledWith(null)
            expect(mocks.queuePrefill).toHaveBeenCalledWith(
              "feedback-user",
              "main",
              "Help me draft a report about a problem or idea. Don't send it yet.",
              { onBlocked: "discard" }
            )
            expect(mocks.setMessage).not.toHaveBeenCalled()
          } else {
            expect(mocks.setMessage).toHaveBeenCalledWith(
              "Help me draft a report about a problem or idea. Don't send it yet."
            )
            expect(mocks.queuePrefill).not.toHaveBeenCalled()
          }
          await waitFor(() =>
            expect(mocks.focusMainInput).toHaveBeenCalledOnce()
          )
        }
        expect(mocks.handleSubmit).not.toHaveBeenCalled()
      } finally {
        unregister()
      }
    }
  )

  it("keeps the filter reset when a successful report list becomes empty", async () => {
    const [reports, setReports] = createSignal<unknown[]>([
      {
        id: "r1",
        status: "closed",
        title: "Example",
        summary: "Done",
        category: "bug",
        createdAt: "2026-10-01T00:00:00Z",
        attachments: [],
      },
    ])
    Object.defineProperty(mocks.reports, "data", {
      configurable: true,
      get: reports,
    })
    render(() => <FeedbackTabContent />)
    expect(
      screen.getByRole("button", { name: "Start a report in chat" })
    ).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "Open" }))
    flush()
    setReports([])
    flush()
    await waitFor(() =>
      expect(
        screen.getByText("Nothing here for this filter.")
      ).toBeInTheDocument()
    )
    fireEvent.click(screen.getByRole("button", { name: "All" }))
    flush()
    expect(
      screen.getByRole("button", { name: "Start a report in chat" })
    ).toBeInTheDocument()
  })

  it("uses Closed for the aggregate of resolved and closed reports", () => {
    render(() => <FeedbackTabContent />)

    expect(screen.getByText(/2 open · 1 drafts · 3 closed/)).toBeInTheDocument()
    expect(screen.queryByText(/resolved/i)).toBeNull()
  })

  it("keeps settled reports on screen when a background refresh fails", () => {
    // The list polls every minute; a failed refetch must not swap the rows
    // the user is reading for the first-load error state.
    mocks.reports = {
      isSuccess: false,
      isPending: false,
      isRefetchError: true,
      isError: true,
      data: [
        {
          id: "r1",
          status: "in_progress",
          title: "Still visible after a failed refresh",
          summary: "s",
          category: "bug",
          createdAt: "2026-10-01T00:00:00Z",
          attachments: [],
        },
      ],
      error: new Error("network"),
      refetch: vi.fn(),
    }
    render(() => <FeedbackTabContent />)

    expect(
      screen.getByText("Still visible after a failed refresh")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("group", { name: "Filter feedback" })
    ).toBeInTheDocument()
    expect(screen.queryByText("Couldn't load your feedback")).toBeNull()
  })

  it("hides the engineering badge only on a resolved report whose fix shipped", () => {
    const report = (id: string, status: string, state?: string) => ({
      id,
      status,
      title: `Report ${id}`,
      summary: "s",
      category: "bug",
      createdAt: "2026-10-01T00:00:00Z",
      attachments: [],
      ...(state ? { engineering: { state } } : {}),
    })
    mocks.reports = {
      isSuccess: true,
      isPending: false,
      isRefetchError: false,
      isError: false,
      data: [
        // Would read "Resolved Resolved".
        report("shipped-resolved", "resolved", "shipped"),
        report("shipped-open", "in_progress", "shipped"),
        report("working-resolved", "resolved", "in_progress"),
      ],
      error: undefined,
      refetch: vi.fn(),
    }
    render(() => <FeedbackTabContent />)

    const badgeFor = (id: string) =>
      screen
        .getByText(`Report ${id}`)
        .closest("button")!
        .querySelector('[data-testid="engineering-badge"]')
    expect(badgeFor("shipped-resolved")).toBeNull()
    expect(badgeFor("shipped-open")).toHaveTextContent("shipped")
    expect(badgeFor("working-resolved")).toHaveTextContent("in_progress")
  })
})
