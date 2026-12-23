import { describe, expect, it, vi } from "vitest"
import type { HomePlacement } from "@/lib/homePlacement"
import { createHomePlacementPrefetch } from "./homePlacementPrefetch"

const input = (message: string, kgID = "") => ({
  agentId: "main",
  message,
  kgID,
})
const thread: HomePlacement = {
  kind: "thread",
  threadId: "thread-lisbon",
  title: "Lisbon trip",
}
const draft = "how do I get from the airport to Alfama"

describe("createHomePlacementPrefetch", () => {
  it("hands a send the answer that was asked for while typing, without asking again", async () => {
    const resolve = vi.fn().mockResolvedValue(thread)
    const prefetch = createHomePlacementPrefetch(resolve)

    prefetch.warm(input(draft))
    // A repeated pause on the same text does not ask twice.
    prefetch.warm(input(`  ${draft}  `))

    await expect(prefetch.take(input(draft))).resolves.toEqual(thread)
    expect(resolve).toHaveBeenCalledOnce()
  })

  it("asks afresh when the text changed after the prefetch", async () => {
    const resolve = vi
      .fn()
      .mockResolvedValueOnce(thread)
      .mockResolvedValueOnce({ kind: "main" })
    const prefetch = createHomePlacementPrefetch(resolve)

    prefetch.warm(input(draft))

    await expect(
      prefetch.take(input("what is the weather tomorrow"))
    ).resolves.toEqual({ kind: "main" })
    expect(resolve).toHaveBeenCalledTimes(2)
  })

  it("never reuses an answer across spaces or agents", async () => {
    const resolve = vi.fn().mockResolvedValue(thread)
    const prefetch = createHomePlacementPrefetch(resolve)

    prefetch.warm(input(draft, ""))
    await prefetch.take(input(draft, "app_design_owner"))

    expect(resolve).toHaveBeenCalledTimes(2)
    expect(resolve).toHaveBeenLastCalledWith(input(draft, "app_design_owner"))
  })

  it("spends an answer once", async () => {
    const resolve = vi.fn().mockResolvedValue(thread)
    const prefetch = createHomePlacementPrefetch(resolve)

    prefetch.warm(input(draft))
    await prefetch.take(input(draft))
    await prefetch.take(input(draft))

    expect(resolve).toHaveBeenCalledTimes(2)
  })

  it("does not ask about a draft too short to keep", () => {
    const resolve = vi.fn().mockResolvedValue(thread)
    const prefetch = createHomePlacementPrefetch(resolve)

    prefetch.warm(input("hello"))

    expect(resolve).not.toHaveBeenCalled()
  })

  it("asks again when the prefetched answer has gone stale", async () => {
    let time = 1_000
    const resolve = vi.fn().mockResolvedValue(thread)
    const prefetch = createHomePlacementPrefetch(resolve, () => time)

    prefetch.warm(input(draft))
    time += 31_000
    await prefetch.take(input(draft))

    expect(resolve).toHaveBeenCalledTimes(2)
  })

  it("cancels the question for a draft the user kept typing past", () => {
    const resolve = vi.fn().mockReturnValue(new Promise(() => {}))
    const prefetch = createHomePlacementPrefetch(resolve)

    prefetch.warm(input(draft))
    prefetch.warm(input(`${draft} and back`))

    const first = resolve.mock.calls[0]![0].signal as AbortSignal
    const second = resolve.mock.calls[1]![0].signal as AbortSignal
    expect(first.aborted).toBe(true)
    expect(second.aborted).toBe(false)
  })

  it("cancels the question when the draft is cut back below the threshold", () => {
    const resolve = vi.fn().mockReturnValue(new Promise(() => {}))
    const prefetch = createHomePlacementPrefetch(resolve)

    prefetch.warm(input(draft))
    prefetch.warm(input("hi"))

    expect(resolve).toHaveBeenCalledTimes(1)
    expect((resolve.mock.calls[0]![0].signal as AbortSignal).aborted).toBe(true)
  })

  it("lets a taken question finish, and cancels a cleared one", () => {
    const resolve = vi.fn().mockReturnValue(new Promise(() => {}))
    const prefetch = createHomePlacementPrefetch(resolve)

    prefetch.warm(input(draft))
    void prefetch.take(input(draft))
    const taken = resolve.mock.calls[0]![0].signal as AbortSignal
    expect(taken.aborted).toBe(false)

    prefetch.warm(input(draft))
    prefetch.clear()
    const cleared = resolve.mock.calls[1]![0].signal as AbortSignal
    expect(cleared.aborted).toBe(true)
  })

  it("forgets the draft when cleared", async () => {
    const resolve = vi.fn().mockResolvedValue(thread)
    const prefetch = createHomePlacementPrefetch(resolve)

    prefetch.warm(input(draft))
    prefetch.clear()
    await prefetch.take(input(draft))

    expect(resolve).toHaveBeenCalledTimes(2)
  })
})
