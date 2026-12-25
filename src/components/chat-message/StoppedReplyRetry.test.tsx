import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { Memory } from "@/types/memory"
import StoppedReplyRetry from "./StoppedReplyRetry"

const mocks = vi.hoisted(() => ({
  retry: vi.fn(),
  focus: vi.fn(),
  error: vi.fn(),
  writable: true,
}))
vi.mock("@/lib/retryReply", () => ({ requestRetryReply: mocks.retry }))
vi.mock("@/lib/toast", () => ({ toast: { error: mocks.error } }))
vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({ focusMainInput: mocks.focus }),
}))
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useSelectedKgWritable: () => () => mocks.writable,
}))

const message = {
  id: "pair-1",
  timestamp: new Date(),
  input: [{ type: "text", content: "Plan my week" }],
  output: [{ type: "text", content: "Monday: " }],
} as Memory

const button = () =>
  screen.getByRole("button", { name: "Try this reply again" })

beforeEach(() => {
  mocks.writable = true
  mocks.retry.mockResolvedValue({ status: "started" })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it("sends the same prompt once, however often it is pressed", async () => {
  render(() => <StoppedReplyRetry message={message} />)
  fireEvent.click(button(), { detail: 1 })
  fireEvent.click(button(), { detail: 1 })
  await waitFor(() => expect(mocks.retry).toHaveBeenCalled())
  expect(mocks.retry.mock.calls).toEqual([[{ prompt: "Plan my week" }]])
  expect(button()).toHaveAttribute("aria-disabled", "true")
  expect(mocks.focus).not.toHaveBeenCalled()
})

it("moves keyboard focus to the composer once sent", async () => {
  render(() => <StoppedReplyRetry message={message} />)
  fireEvent.click(button(), { detail: 0 })
  await waitFor(() => expect(mocks.focus).toHaveBeenCalledTimes(1))
})

it("can be pressed again when the send did not go out", async () => {
  mocks.retry.mockResolvedValue({ status: "unavailable" })
  render(() => <StoppedReplyRetry message={message} />)
  fireEvent.click(button(), { detail: 0 })
  await waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(1))
  expect(button()).not.toHaveAttribute("aria-disabled")
  expect(mocks.focus).not.toHaveBeenCalled()
})

it("is not offered where the person can only read", () => {
  mocks.writable = false
  render(() => <StoppedReplyRetry message={message} />)
  expect(screen.queryByRole("button")).toBeNull()
})
