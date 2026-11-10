/// <reference lib="dom" />
import { flush } from "solid-js"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import type { JSX } from "@solidjs/web"
import { beforeEach, describe, expect, it, vi } from "vitest"

// FB-82 (ditto-app#3758): a follow-up card used to keep "sent" in component
// state only, so a remount, a reload or another device offered Send again.
const mocks = vi.hoisted(() => ({
  send: vi.fn(),
  setStatus: vi.fn(),
  report: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("./cardOutcome", () => ({ useCardOutcome: () => mocks.report }))
vi.mock("@/api/feedbackReports", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/feedbackReports")>()),
  sendFeedbackFollowUp: mocks.send,
}))
vi.mock("@/api/recipes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/recipes")>()),
  setChatCardStatus: mocks.setStatus,
}))

import { FeedbackFollowUpCard } from "./FeedbackFollowUpCard"

const proposal = (status = "pending_approval") => ({
  kind: "feedback_followup_proposal" as const,
  status,
  message: "",
  reportId: "r1",
  ticketLabel: "FB-12",
  title: "Voice input stops",
  body: "Still broken on iOS.",
})

const withQuery = (client: QueryClient, ui: () => JSX.Element) => () => (
  <QueryClientProvider client={client}>{ui()}</QueryClientProvider>
)
const newClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } })

const sendButton = () =>
  screen.queryByRole("button", { name: /send follow-up/i })

describe("FeedbackFollowUpCard", () => {
  beforeEach(() => {
    mocks.send.mockReset()
    mocks.setStatus.mockReset()
    mocks.report.mockReset()
    mocks.setStatus.mockResolvedValue({ ok: { status: "dismissed" } })
  })

  it("shows a card the stored history marks sent as sent, without Send (reload, another device)", () => {
    render(
      withQuery(newClient(), () => (
        <FeedbackFollowUpCard
          proposal={proposal("applied")}
          toolCallId="tc-1"
        />
      ))
    )
    expect(screen.getByText(/follow-up sent to the ditto team/i)).toBeTruthy()
    expect(sendButton()).toBeNull()
  })

  it("shows a card the stored history marks dismissed as dismissed", () => {
    render(
      withQuery(newClient(), () => (
        <FeedbackFollowUpCard
          proposal={proposal("dismissed")}
          toolCallId="tc-1"
        />
      ))
    )
    expect(screen.getByText(/nothing was sent/i)).toBeTruthy()
    expect(sendButton()).toBeNull()
  })

  it("sends with the card's tool call and stays sent after a remount over stale history", async () => {
    mocks.send.mockResolvedValue({
      id: "m1",
      reportId: "r1",
      authorType: "human",
      visibility: "user",
      body: "Still broken on iOS.",
      createdAt: "2026-11-03T00:00:00Z",
    })
    const client = newClient()
    const first = render(
      withQuery(client, () => (
        <FeedbackFollowUpCard proposal={proposal()} toolCallId="tc-1" />
      ))
    )
    fireEvent.click(sendButton()!)
    await waitFor(() => {
      flush()
      expect(screen.getByText(/follow-up sent to the ditto team/i)).toBeTruthy()
    })
    expect(mocks.send).toHaveBeenCalledTimes(1)
    expect(mocks.send).toHaveBeenCalledWith(
      "u1",
      "r1",
      "Still broken on iOS.",
      "tc-1"
    )
    first.unmount()

    // The chat history in memory still holds the pending card.
    render(
      withQuery(client, () => (
        <FeedbackFollowUpCard proposal={proposal()} toolCallId="tc-1" />
      ))
    )
    expect(screen.getByText(/follow-up sent to the ditto team/i)).toBeTruthy()
    expect(sendButton()).toBeNull()
  })

  it("records a dismissal on the stored card", async () => {
    render(
      withQuery(newClient(), () => (
        <FeedbackFollowUpCard proposal={proposal()} toolCallId="tc-1" />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: /dismiss/i }))
    flush()
    expect(screen.getByText(/nothing was sent/i)).toBeTruthy()
    await waitFor(() =>
      expect(mocks.setStatus).toHaveBeenCalledWith("u1", "tc-1", {
        status: "dismissed",
      })
    )
  })

  it("tells the agent about a dismissal the stored card could not record", async () => {
    mocks.setStatus.mockRejectedValue(new Error("Network down"))
    render(
      withQuery(newClient(), () => (
        <FeedbackFollowUpCard proposal={proposal()} toolCallId="tc-1" />
      ))
    )
    fireEvent.click(screen.getByRole("button", { name: /dismiss/i }))
    flush()
    expect(screen.getByText(/nothing was sent/i)).toBeTruthy()
    await waitFor(() =>
      expect(mocks.report).toHaveBeenCalledWith("dismissed", "FB-12")
    )
    expect(mocks.report).toHaveBeenCalledTimes(1)
  })

  it("keeps Send available when the send fails, instead of claiming it was sent", async () => {
    mocks.send.mockRejectedValue(new Error("Network down"))
    render(
      withQuery(newClient(), () => (
        <FeedbackFollowUpCard proposal={proposal()} toolCallId="tc-1" />
      ))
    )
    fireEvent.click(sendButton()!)
    await waitFor(() => {
      flush()
      expect(screen.getByRole("alert").textContent).toContain("Network down")
    })
    expect(screen.queryByText(/follow-up sent to the ditto team/i)).toBeNull()
    expect(sendButton()).toBeTruthy()
  })
})
