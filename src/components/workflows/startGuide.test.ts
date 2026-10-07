import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  message: "",
  waiting: false,
  setMessage: vi.fn(),
  handleSubmit: vi.fn(),
  focusMainInput: vi.fn(),
  requestMainAgent: vi.fn(),
  toastInfo: vi.fn(),
}))

vi.mock("@/contexts/ComposeContext", () => ({
  useOptionalComposeContext: () => ({
    message: () => mocks.message,
    setMessage: mocks.setMessage,
    isWaitingForResponse: () => mocks.waiting,
    handleSubmit: mocks.handleSubmit,
    focusMainInput: mocks.focusMainInput,
  }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  requestMainAgent: mocks.requestMainAgent,
}))
vi.mock("@/i18n", () => ({
  msg: (text: string) => text,
  useT: () => (text: string) => text,
}))
vi.mock("sonner-solid", () => ({ toast: { info: mocks.toastInfo } }))

import { startGuidePrompt, useStartGuide } from "./startGuide"

const prompt = startGuidePrompt("Plan a trip")

describe("starting a guide from outside a chat", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mocks.message = ""
    mocks.waiting = false
    for (const m of [
      mocks.setMessage,
      mocks.handleSubmit,
      mocks.focusMainInput,
      mocks.requestMainAgent,
      mocks.toastInfo,
    ])
      m.mockReset()
    mocks.setMessage.mockImplementation((next: string) => {
      mocks.message = next
    })
  })
  afterEach(() => vi.useRealTimers())

  it("opens the chat and sends the request once the composer is up", async () => {
    mocks.handleSubmit
      .mockResolvedValueOnce({ status: "unavailable" })
      .mockResolvedValueOnce({ status: "started" })
    useStartGuide()("Plan a trip")
    expect(mocks.requestMainAgent).toHaveBeenCalled()
    expect(mocks.message).toBe(prompt)
    await vi.runAllTimersAsync()
    expect(mocks.handleSubmit).toHaveBeenCalledTimes(2)
  })

  it("leaves an unsent message alone and says why the guide did not start", async () => {
    mocks.message = "half a thought"
    useStartGuide()("Plan a trip")
    await vi.runAllTimersAsync()
    expect(mocks.requestMainAgent).toHaveBeenCalled()
    expect(mocks.setMessage).not.toHaveBeenCalled()
    expect(mocks.handleSubmit).not.toHaveBeenCalled()
    expect(mocks.message).toBe("half a thought")
    expect(mocks.toastInfo).toHaveBeenCalledTimes(1)
  })

  it("leaves the request in the composer while Ditto is replying", async () => {
    mocks.waiting = true
    useStartGuide()("Plan a trip")
    await vi.runAllTimersAsync()
    expect(mocks.message).toBe(prompt)
    expect(mocks.handleSubmit).not.toHaveBeenCalled()
  })

  // A submit sends whatever the composer holds. Once the person has changed
  // the request while the composer was coming up, it is theirs to send.
  it("stops retrying once the person changes the request", async () => {
    mocks.handleSubmit.mockImplementation(async () => {
      mocks.message = `${prompt} Actually, wait`
      return { status: "unavailable" }
    })
    useStartGuide()("Plan a trip")
    await vi.runAllTimersAsync()
    expect(mocks.handleSubmit).toHaveBeenCalledTimes(1)
  })
})
