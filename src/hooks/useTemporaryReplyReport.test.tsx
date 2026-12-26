import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"

const createFeedbackReport = vi.hoisted(() => vi.fn())
vi.mock("@/api/feedbackReports", async (original) => ({
  ...(await original<typeof import("@/api/feedbackReports")>()),
  createFeedbackReport,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))

import FeedbackFlagDialog from "@/components/chat-message/FeedbackFlagDialog"
import {
  temporaryReplyText,
  useTemporaryReplyReport,
} from "./useTemporaryReplyReport"

const onStored = vi.fn()
const Harness = () => {
  const report = useTemporaryReplyReport()(() => "The offending reply")
  return (
    <FeedbackFlagDialog
      open
      note={report.note}
      onSubmit={async (reason, details) => {
        const stored = await report.submit(reason, details)
        if (stored) onStored()
        return stored
      }}
      onClose={() => {}}
    />
  )
}
const open = () =>
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <Harness />
    </QueryClientProvider>
  ))

describe("reporting a temporary chat reply", () => {
  beforeEach(() => {
    createFeedbackReport.mockReset()
    onStored.mockReset()
  })

  it("says the reply is shared, then files its text with the reason", async () => {
    createFeedbackReport.mockResolvedValue({ ok: { id: "report-1" } })
    open()
    expect(
      screen.getByText(/text of this reply is sent to the Ditto team/)
    ).toBeInTheDocument()

    await fireEvent.click(screen.getByRole("button", { name: "Harmful" }))
    await fireEvent.click(screen.getByRole("button", { name: "Submit report" }))

    await waitFor(() => expect(onStored).toHaveBeenCalledOnce())
    expect(createFeedbackReport).toHaveBeenCalledWith(
      "user-1",
      expect.objectContaining({
        summary: "[FLAG] Reason: harmful",
        userMessageQuote: "harmful",
        actualBehavior: "The offending reply",
      })
    )
  })

  it("stays open and says so when the report was not stored", async () => {
    createFeedbackReport.mockResolvedValue({ err: new Error("offline") })
    open()
    await fireEvent.click(screen.getByRole("button", { name: "Submit report" }))

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Failed to submit report"
    )
    expect(onStored).not.toHaveBeenCalled()
  })

  it("reports the error of a turn that failed before any text", () => {
    const text = { type: "text" as const, content: "Partial" }
    expect(temporaryReplyText({ output: [text], error: "Failed" })).toBe(
      "Partial"
    )
    expect(temporaryReplyText({ output: [], error: "Failed" })).toBe("Failed")
  })
})
