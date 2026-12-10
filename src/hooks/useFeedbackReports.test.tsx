import { flush } from "solid-js"
/// <reference lib="dom" />
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import {
  focusManager,
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { FeedbackReport, FeedbackReportSpec } from "@/api/feedbackReports"
import { DittoHTTPError } from "@/types/errors"
import {
  useCreateFeedbackReport,
  useFeedbackMessages,
  useFeedbackReport,
  useFeedbackReportByToolCall,
  useFeedbackReports,
  useFeedbackSummary,
} from "./useFeedbackReports"

const mocks = vi.hoisted(() => ({
  uid: "u1" as string | undefined,
  createFeedbackReport: vi.fn(),
  getFeedbackReportByToolCall: vi.fn(),
  getFeedbackReport: vi.fn(),
  listFeedbackMessages: vi.fn(),
  listFeedbackReports: vi.fn(),
  getFeedbackSummary: vi.fn(),
}))

vi.mock("@/api/feedbackReports", () => ({
  createFeedbackReport: mocks.createFeedbackReport,
  getFeedbackReportByToolCall: mocks.getFeedbackReportByToolCall,
  getFeedbackReport: mocks.getFeedbackReport,
  listFeedbackMessages: mocks.listFeedbackMessages,
  listFeedbackReports: mocks.listFeedbackReports,
  getFeedbackSummary: mocks.getFeedbackSummary,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => (mocks.uid ? { uid: mocks.uid } : undefined) }),
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

const report: FeedbackReport = {
  id: "r1",
  userId: "u1",
  category: "bug",
  status: "new",
  title: "Export freezes",
  summary: "The export freezes at 50%.",
  createdAt: "2026-07-10T15:00:00Z",
  reproductionSteps: [],
  attachments: [],
}

const spec: FeedbackReportSpec = {
  category: "bug",
  title: report.title,
  summary: report.summary,
  userMessageQuote: "the export freezes",
  sourceToolCallId: "call-1",
}

describe("feedback report query cache", () => {
  let queryClient: QueryClient

  beforeEach(() => {
    mocks.uid = "u1"
    mocks.listFeedbackReports.mockReset()
    mocks.getFeedbackSummary.mockReset()
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    mocks.createFeedbackReport.mockReset()
    mocks.getFeedbackReportByToolCall.mockReset()
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    focusManager.setFocused(undefined)
  })

  it("keeps real feedback queries pending and disabled while auth is unresolved", async () => {
    mocks.uid = undefined
    let reports!: ReturnType<typeof useFeedbackReports>
    let summary!: ReturnType<typeof useFeedbackSummary>
    const Harness = () => {
      reports = useFeedbackReports()
      summary = useFeedbackSummary()
      return null
    }
    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))
    await waitFor(() => {
      expect(reports.status).toBe("pending")
      expect(summary.status).toBe("pending")
      expect(reports.fetchStatus).toBe("idle")
      expect(summary.fetchStatus).toBe("idle")
    })
    expect(reports.isSuccess).toBe(false)
    expect(mocks.listFeedbackReports).not.toHaveBeenCalled()
    expect(mocks.getFeedbackSummary).not.toHaveBeenCalled()
  })

  it("replaces the cached pre-approval null after Send succeeds", async () => {
    queryClient.setQueryData(
      ["feedback-report-by-tool-call", "call-1", "u1"],
      null
    )
    flush()
    mocks.createFeedbackReport.mockResolvedValue({ ok: report })

    let mutation!: ReturnType<typeof useCreateFeedbackReport>
    const Harness = () => {
      mutation = useCreateFeedbackReport()
      return null
    }
    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))

    await mutation.mutate(spec)

    expect(
      queryClient.getQueryData(["feedback-report-by-tool-call", "call-1", "u1"])
    ).toEqual(report)
  })

  it("refetches a cached pre-approval null when the card remounts", async () => {
    queryClient.setQueryData(
      ["feedback-report-by-tool-call", "call-1", "u1"],
      null
    )
    flush()
    mocks.getFeedbackReportByToolCall.mockResolvedValue(report)

    let query!: ReturnType<typeof useFeedbackReportByToolCall>
    const Harness = () => {
      query = useFeedbackReportByToolCall(() => "call-1")
      return null
    }
    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))

    await waitFor(() => expect(query.data).toEqual(report))
    expect(mocks.getFeedbackReportByToolCall).toHaveBeenCalledOnce()
  })

  it("refreshes mounted list, detail and counts, pauses while hidden, and refreshes on return", async () => {
    vi.useFakeTimers()
    focusManager.setFocused(true)
    let current = report
    mocks.listFeedbackReports.mockImplementation(async () => [current])
    mocks.getFeedbackReport.mockImplementation(async () => current)
    mocks.getFeedbackSummary.mockImplementation(async () => ({
      total: 1,
      counts: { [current.status]: 1 },
    }))
    let list!: ReturnType<typeof useFeedbackReports>
    let detail!: ReturnType<typeof useFeedbackReport>
    let summary!: ReturnType<typeof useFeedbackSummary>
    const Harness = () => {
      list = useFeedbackReports()
      detail = useFeedbackReport(() => "r1")
      summary = useFeedbackSummary()
      return (
        <span>
          {list.isSuccess ? list.data?.[0]?.status : ""}/
          {detail.isSuccess ? detail.data?.status : ""}/
          {summary.isSuccess ? (summary.data?.counts.resolved ?? 0) : 0}
        </span>
      )
    }
    const view = render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))
    await vi.advanceTimersByTimeAsync(10)
    expect(view.container.textContent).toBe("new/new/0")
    current = { ...report, status: "resolved" }
    await vi.advanceTimersByTimeAsync(60_010)
    expect(view.container.textContent).toBe("resolved/resolved/1")
    focusManager.setFocused(false)
    const before = mocks.getFeedbackReport.mock.calls.length
    current = { ...report, status: "in_progress" }
    await vi.advanceTimersByTimeAsync(120_010)
    expect(mocks.getFeedbackReport.mock.calls.length).toBe(before)
    focusManager.setFocused(true)
    await vi.advanceTimersByTimeAsync(10)
    expect(view.container.textContent).toBe("in_progress/in_progress/0")
  })

  it("does not poll draft details while the user edits", async () => {
    vi.useFakeTimers()
    focusManager.setFocused(true)
    mocks.getFeedbackReport.mockReset()
    mocks.getFeedbackReport.mockResolvedValue({ ...report, status: "draft" })
    const Harness = () => {
      const draft = useFeedbackReport(() => "r1")
      return <span>{draft.isSuccess ? draft.data?.status : ""}</span>
    }
    const view = render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))
    await vi.advanceTimersByTimeAsync(10)
    expect(view.container.textContent).toBe("draft")
    const before = mocks.getFeedbackReport.mock.calls.length
    await vi.advanceTimersByTimeAsync(120_010)
    focusManager.setFocused(false)
    focusManager.setFocused(true)
    await vi.advanceTimersByTimeAsync(10)
    expect(mocks.getFeedbackReport.mock.calls.length).toBe(before)
  })

  it("stops polling and refetching a 404 report on interval, focus, reconnect, and remount", async () => {
    vi.useFakeTimers()
    focusManager.setFocused(true)
    onlineManager.setOnline(true)
    mocks.getFeedbackReport.mockReset()
    mocks.getFeedbackReport.mockRejectedValue(
      new DittoHTTPError(404, "feedback report not found")
    )
    const Harness = () => {
      const detail = useFeedbackReport(() => "missing-draft")
      return (
        <span>
          {detail.isSuccess && detail.data === null ? "missing" : "loading"}
        </span>
      )
    }
    const first = render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))
    await vi.advanceTimersByTimeAsync(10)
    expect(first.container.textContent).toBe("missing")
    expect(mocks.getFeedbackReport).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(180_010)
    focusManager.setFocused(false)
    focusManager.setFocused(true)
    onlineManager.setOnline(false)
    onlineManager.setOnline(true)
    await vi.advanceTimersByTimeAsync(10)
    expect(mocks.getFeedbackReport).toHaveBeenCalledTimes(1)

    first.unmount()
    render(() => (
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    ))
    await vi.advanceTimersByTimeAsync(10)
    expect(mocks.getFeedbackReport).toHaveBeenCalledTimes(1)
  })

  it("does not retry or focus-refetch feedback messages after a 404", async () => {
    vi.useFakeTimers()
    focusManager.setFocused(true)
    const retryQueryClient = new QueryClient({
      defaultOptions: { queries: { retryDelay: 10 } },
    })
    mocks.listFeedbackMessages.mockReset()
    mocks.listFeedbackMessages.mockRejectedValue(
      new DittoHTTPError(404, "feedback report not found")
    )
    const Harness = () => {
      const messages = useFeedbackMessages(() => "missing-draft")
      return <span>{messages.isError ? "missing" : "loading"}</span>
    }
    const view = render(() => (
      <QueryClientProvider client={retryQueryClient}>
        <Harness />
      </QueryClientProvider>
    ))
    await vi.advanceTimersByTimeAsync(200)
    expect(view.container.textContent).toBe("missing")
    expect(mocks.listFeedbackMessages).toHaveBeenCalledTimes(1)

    focusManager.setFocused(false)
    focusManager.setFocused(true)
    await vi.advanceTimersByTimeAsync(50)
    expect(mocks.listFeedbackMessages).toHaveBeenCalledTimes(1)
  })
})
