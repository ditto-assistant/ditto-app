import { createRoot, flush } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createCopyFeedback } from "./createCopyFeedback"

const copyTextToClipboard = vi.hoisted(() => vi.fn(async () => true))
vi.mock("@/lib/clipboard", () => ({ copyTextToClipboard }))

beforeEach(() => {
  vi.useFakeTimers()
  copyTextToClipboard.mockReset().mockResolvedValue(true)
})
afterEach(() => vi.useRealTimers())

const setup = () => createRoot(() => createCopyFeedback())

it("says a text was copied for a moment, and only that text", async () => {
  const feedback = setup()
  expect(await feedback.copy("a")).toBe(true)
  flush()
  expect(feedback.copied("a")).toBe(true)
  expect(feedback.copied("b")).toBe(false)

  vi.advanceTimersByTime(2_000)
  flush()
  expect(feedback.outcome()).toBeUndefined()
})

it("keeps a failure until the next copy", async () => {
  const feedback = setup()
  copyTextToClipboard.mockResolvedValueOnce(false)
  expect(await feedback.copy("a")).toBe(false)
  vi.advanceTimersByTime(60_000)
  flush()
  expect(feedback.outcome()).toBe("failed")

  await feedback.copy("a")
  flush()
  expect(feedback.outcome()).toBe("copied")
})

it("ignores a copy that finishes after a reset", async () => {
  const feedback = setup()
  const pending = feedback.copy("a")
  feedback.reset()
  await pending
  flush()
  expect(feedback.outcome()).toBeUndefined()
})
