import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"
import type { Memory } from "@/types/memory"
import InterruptedReplyNotice from "./InterruptedReplyNotice"

const mocks = vi.hoisted(() => ({
  remove: vi.fn(),
  retry: vi.fn(),
  held: null as Promise<void> | null,
}))
vi.mock("@/hooks/useConversationHistory", () => ({
  useConversationHistory: () => ({ removeInterruptedMessage: mocks.remove }),
}))
vi.mock("@/lib/retryReply", () => ({
  requestRetryReply: (request: { prompt: string; onSending: () => void }) => {
    mocks.retry(request)
    if (mocks.held) return mocks.held.then(() => ({ status: "blocked" }))
    request.onSending()
    return Promise.resolve({ status: "started" })
  },
}))

const turn = (output: string): Memory => ({
  id: "pending-1",
  timestamp: new Date(),
  input: [{ type: "text", content: "Plan my week" }],
  output: output ? [{ type: "text", content: output }] : [],
  interrupted: true,
  score: 0,
  vector_distance: 0,
  depth: 0,
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  mocks.held = null
})

it("says the reply was cut off when part of it streamed", () => {
  render(() => <InterruptedReplyNotice message={turn("Monday: ")} />)
  expect(screen.getByRole("status")).toHaveTextContent("The reply was cut off.")
})

it("says Ditto couldn't reply when nothing streamed", () => {
  render(() => <InterruptedReplyNotice message={turn("")} />)
  expect(screen.getByRole("status")).toHaveTextContent("Ditto couldn’t reply.")
})

it("drops the failed turn and resends its prompt on Retry", () => {
  render(() => <InterruptedReplyNotice message={turn("Monday: ")} />)
  fireEvent.click(screen.getByRole("button", { name: "Try this reply again" }))
  expect(mocks.remove).toHaveBeenCalledWith("pending-1")
  expect(mocks.retry).toHaveBeenCalledWith(
    expect.objectContaining({ prompt: "Plan my week" })
  )
})

it("stays, and can be tried again, when the resend is held back", async () => {
  const decision = Promise.withResolvers<void>()
  mocks.held = decision.promise
  render(() => <InterruptedReplyNotice message={turn("Monday: ")} />)
  const button = screen.getByRole("button", { name: "Try this reply again" })
  fireEvent.click(button)
  await waitFor(() => expect(button).toBeDisabled())
  decision.resolve()
  await waitFor(() => expect(button).toBeEnabled())
  expect(mocks.remove).not.toHaveBeenCalled()
  mocks.held = null
  fireEvent.click(button)
  await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith("pending-1"))
})
