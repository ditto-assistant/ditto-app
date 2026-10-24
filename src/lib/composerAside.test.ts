import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  ASIDE_BUSY_POLL_MS,
  ASIDE_BUSY_WAIT_MS,
  createAsideQueue,
  restoreAsideList,
  restoreAsideText,
} from "@/lib/composerAside"

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((yes) => {
    resolve = yes
  })
  return { promise, resolve }
}

describe("createAsideQueue", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it("runs overlapping asides one after another, never at once", async () => {
    let busy = false
    const enqueue = createAsideQueue({ isBusy: () => busy })
    const events: string[] = []
    const firstDone = deferred<string>()
    const first = enqueue(async () => {
      events.push("first:start")
      busy = true
      const value = await firstDone.promise
      busy = false
      events.push("first:end")
      return value
    })
    const second = enqueue(async () => {
      events.push("second:start")
      return "second"
    })
    await vi.advanceTimersByTimeAsync(ASIDE_BUSY_POLL_MS * 3)
    expect(events).toEqual(["first:start"])
    firstDone.resolve("first")
    await vi.advanceTimersByTimeAsync(ASIDE_BUSY_POLL_MS)
    await expect(first).resolves.toBe("first")
    await expect(second).resolves.toBe("second")
    expect(events).toEqual(["first:start", "first:end", "second:start"])
  })

  it("waits for a busy composer instead of submitting into its guard", async () => {
    let busy = true
    const enqueue = createAsideQueue({ isBusy: () => busy })
    const task = vi.fn(async () => "sent")
    const run = enqueue(task)
    await vi.advanceTimersByTimeAsync(ASIDE_BUSY_POLL_MS * 10)
    expect(task).not.toHaveBeenCalled()
    busy = false
    await vi.advanceTimersByTimeAsync(ASIDE_BUSY_POLL_MS)
    await expect(run).resolves.toBe("sent")
    expect(task).toHaveBeenCalledOnce()
  })

  it("runs anyway after the wait so the composer can say why", async () => {
    const enqueue = createAsideQueue({ isBusy: () => true })
    const task = vi.fn(async () => "blocked")
    const run = enqueue(task)
    await vi.advanceTimersByTimeAsync(ASIDE_BUSY_WAIT_MS + ASIDE_BUSY_POLL_MS)
    await expect(run).resolves.toBe("blocked")
  })

  it("keeps going after an aside fails", async () => {
    const enqueue = createAsideQueue({ isBusy: () => false })
    const failed = enqueue(async () => {
      throw new Error("nope")
    })
    const next = enqueue(async () => "ok")
    await expect(failed).rejects.toThrow("nope")
    await expect(next).resolves.toBe("ok")
  })
})

describe("restoring the composer after an aside", () => {
  it("puts the draft back when nothing changed during the submit", () => {
    // Sent: the composer cleared. Refused: the aside text is still there.
    expect(restoreAsideText("my draft", "voice prompt", "")).toBe("my draft")
    expect(restoreAsideText("my draft", "voice prompt", "voice prompt")).toBe(
      "my draft"
    )
  })

  it("keeps text typed while the aside was submitting", () => {
    expect(restoreAsideText("my draft", "voice prompt", "and more")).toBe(
      "my draft and more"
    )
    expect(
      restoreAsideText("my draft", "voice prompt", "voice prompt and more")
    ).toBe("my draft and more")
    expect(restoreAsideText("", "voice prompt", "new words")).toBe("new words")
  })

  it("keeps attachments added while the aside was submitting", () => {
    expect(restoreAsideList(["a.png"], [])).toEqual(["a.png"])
    expect(restoreAsideList(["a.png"], ["b.png"])).toEqual(["a.png", "b.png"])
    expect(restoreAsideList(["a.png"], ["a.png", "b.png"])).toEqual([
      "a.png",
      "b.png",
    ])
  })
})
