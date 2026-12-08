import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { usePairFeedback } from "./usePairFeedback"

const { submitPairFeedback } = vi.hoisted(() => ({
  submitPairFeedback: vi.fn(),
}))

vi.mock("@/api/pairFeedback", () => ({
  submitPairFeedback: (...args: unknown[]) => submitPairFeedback(...args),
  deletePairFeedback: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))

vi.mock("@/lib/analytics", () => ({
  track: vi.fn(),
}))

function ReportHarness() {
  const feedback = usePairFeedback({
    pairId: "pair-9",
    kgID: "app_1_user",
  })
  return (
    <button
      type="button"
      onClick={() => void feedback.submitFlag("offensive", "  too far  ")}
    >
      Flag
    </button>
  )
}

describe("usePairFeedback reports", () => {
  afterEach(() => {
    cleanup()
    submitPairFeedback.mockReset()
  })

  it("stores the report on the pair feedback endpoint with the flag comment", async () => {
    submitPairFeedback.mockResolvedValue({
      ok: {
        success: true,
        pairId: "pair-9",
        feedbackType: "dislike",
        comment: "[FLAG] Reason: offensive\nDetails: too far",
      },
    })
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <ReportHarness />
      </QueryClientProvider>
    ))
    fireEvent.click(screen.getByRole("button", { name: "Flag" }))
    await waitFor(() => expect(submitPairFeedback).toHaveBeenCalledOnce())
    expect(submitPairFeedback).toHaveBeenCalledWith({
      pairId: "pair-9",
      kgId: "app_1_user",
      feedbackType: "dislike",
      comment: "[FLAG] Reason: offensive\nDetails: too far",
    })
  })
})
