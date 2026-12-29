import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  beginSharedAgentsLoading,
  confirmOwnThread,
  finishSharedAgentsLoading,
  forgetOwnThreads,
  setSharedAgentsRegistry,
  SharedAgentSummarySchema,
} from "@/api/agentShares"
import { sharedAgentNoteWasShown } from "./sharedAgentNote"

const toastInfo = vi.hoisted(() => vi.fn())
vi.mock("@/lib/toast", () => ({ toast: { info: toastInfo } }))

const t = ((key: string) => key) as Parameters<
  typeof sharedAgentNoteWasShown
>[2]
const shared = SharedAgentSummarySchema.parse({
  id: "agent",
  ownerUid: "owner",
  name: "Trip planner",
  mainThreadId: "thread",
  shareId: "share",
  ownerAccountAnswers: true,
})

describe("sharedAgentNoteWasShown", () => {
  let space: string | undefined
  let release: () => void
  const start = () => {
    const done = vi.fn()
    const result = sharedAgentNoteWasShown("thread", () => space, t)
    void result.then(done)
    return { result, done }
  }

  beforeEach(() => {
    vi.useFakeTimers()
    toastInfo.mockClear()
    release = beginSharedAgentsLoading()
  })
  afterEach(() => {
    vi.useRealTimers()
    setSharedAgentsRegistry([])
    finishSharedAgentsLoading()
    forgetOwnThreads()
  })

  it.each([
    ["a personal chat", ""],
    ["a Space that isn't known yet", undefined],
  ])("holds a send back when the note comes up in %s", async (_, kgID) => {
    space = kgID
    const { result, done } = start()
    await vi.advanceTimersByTimeAsync(500)
    expect(done).not.toHaveBeenCalled()
    setSharedAgentsRegistry([shared])
    release()
    await expect(result).resolves.toBe(false)
    expect(toastInfo).toHaveBeenCalledOnce()
  })

  it.each([
    ["a personal chat", ""],
    ["a Space that isn't known yet", undefined],
  ])("goes on with an own chat in %s", async (_, kgID) => {
    space = kgID
    const { result, done } = start()
    await vi.advanceTimersByTimeAsync(500)
    expect(done).not.toHaveBeenCalled()
    confirmOwnThread("thread")
    await expect(result).resolves.toBe(true)
    expect(toastInfo).not.toHaveBeenCalled()
  })

  it("goes on in a Space chat as soon as its Space is known", async () => {
    space = undefined
    const { done } = start()
    await vi.advanceTimersByTimeAsync(500)
    expect(done).not.toHaveBeenCalled()
    space = "kg-work"
    await vi.advanceTimersByTimeAsync(100)
    expect(done).toHaveBeenCalledWith(true)
  })

  it("still waits for the owner once the chat is known to be personal", async () => {
    space = undefined
    const { result, done } = start()
    space = ""
    await vi.advanceTimersByTimeAsync(500)
    expect(done).not.toHaveBeenCalled()
    setSharedAgentsRegistry([shared])
    release()
    await expect(result).resolves.toBe(false)
  })

  it("never waits in a known Space", async () => {
    space = "kg-work"
    const { result } = start()
    await expect(result).resolves.toBe(true)
  })
})
