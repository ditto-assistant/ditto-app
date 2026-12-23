import { createRoot, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { registerSurfaceLeaveGuard } from "@/lib/surfaceLeaveGuard"
import { useStartFeedbackReport } from "./useStartFeedbackReport"

const mocks = vi.hoisted(() => ({
  uid: "feedback-user",
  setMessage: vi.fn(),
  requestNewChat: vi.fn(),
}))

vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({
    message: () => "",
    setMessage: mocks.setMessage,
    focusMainInput: vi.fn(),
  }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  requestNewChat: mocks.requestNewChat,
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => null,
    setActiveThreadId: vi.fn(),
  }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: mocks.uid }) }),
}))

// The account menu keeps focus out of its trigger only when this returns
// true, so a deferred or refused start must say so.
describe("useStartFeedbackReport", () => {
  let dispose: (() => void) | undefined
  const start = () =>
    createRoot((d) => {
      dispose = d
      return useStartFeedbackReport()
    })

  beforeEach(() => {
    mocks.uid = "feedback-user"
    vi.clearAllMocks()
  })
  afterEach(() => dispose?.())

  it("reports that it started when nothing holds the navigation", () => {
    expect(start()()).toBe(true)
    flush()
    expect(mocks.requestNewChat).toHaveBeenCalledOnce()
  })

  it("reports that it did not start while a leave guard decides", async () => {
    let decide: ((allowed: boolean) => void) | undefined
    const unregister = registerSurfaceLeaveGuard({
      shouldBlock: () => true,
      beforeLeave: () =>
        new Promise<boolean>((resolve) => {
          decide = resolve
        }),
    })
    try {
      expect(start()()).toBe(false)
      expect(mocks.requestNewChat).not.toHaveBeenCalled()
      decide!(false)
      await Promise.resolve()
      expect(mocks.requestNewChat).not.toHaveBeenCalled()
    } finally {
      unregister()
    }
  })

  it("reports that it did not start without an account", () => {
    mocks.uid = ""
    expect(start()()).toBe(false)
    expect(mocks.requestNewChat).not.toHaveBeenCalled()
  })
})
