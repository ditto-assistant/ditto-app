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

  it("forgets the draft when cleared", async () => {
    const resolve = vi.fn().mockResolvedValue(thread)
    const prefetch = createHomePlacementPrefetch(resolve)

    prefetch.warm(input(draft))
    prefetch.clear()
    await prefetch.take(input(draft))

    expect(resolve).toHaveBeenCalledTimes(2)
  })
})
