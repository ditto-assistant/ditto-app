/// <reference lib="dom" />
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { FeedbackReport, FeedbackReportSpec } from "@/api/feedbackReports"
import {
  useCreateFeedbackReport,
  useFeedbackReportByToolCall,
} from "./useFeedbackReports"

const mocks = vi.hoisted(() => ({
  createFeedbackReport: vi.fn(),
  getFeedbackReportByToolCall: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}))

vi.mock("@/api/feedbackReports", () => ({
  createFeedbackReport: mocks.createFeedbackReport,
  getFeedbackReportByToolCall: mocks.getFeedbackReportByToolCall,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("sonner-solid", () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}))

const report: FeedbackReport = {
  id: "r1",
  userId: "u1",
  category: "bug",
  status: "new",
  title: "Export freezes",
  summary: "The export freezes at 50%.",
  createdAt: "2026-07-10T15:00:00Z",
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
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    mocks.createFeedbackReport.mockReset()
    mocks.getFeedbackReportByToolCall.mockReset()
    mocks.toastSuccess.mockReset()
    mocks.toastError.mockReset()
  })

  afterEach(() => cleanup())

  it("replaces the cached pre-approval null after Send succeeds", async () => {
    queryClient.setQueryData(
      ["feedback-report-by-tool-call", "call-1", "u1"],
      null
    )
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

    await mutation.mutateAsync(spec)

    expect(
      queryClient.getQueryData(["feedback-report-by-tool-call", "call-1", "u1"])
    ).toEqual(report)
  })

  it("dismisses the success toast after five seconds", async () => {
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

    await mutation.mutateAsync(spec)

    expect(mocks.toastSuccess).toHaveBeenCalledWith(
      "Feedback sent to the Ditto team",
      { duration: 5000 }
    )
  })

  it("refetches a cached pre-approval null when the card remounts", async () => {
    queryClient.setQueryData(
      ["feedback-report-by-tool-call", "call-1", "u1"],
      null
    )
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
})
