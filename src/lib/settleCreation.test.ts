import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CreationRefusedError, settleCreation } from "./settleCreation"

describe("settleCreation (DITTO-5034)", () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it("finds what was created while the answer is still missing", async () => {
    const lookUp = vi
      .fn<() => Promise<string | undefined>>()
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce("agent")
    const settled = settleCreation(new Promise<string>(() => {}), lookUp)
    await vi.advanceTimersByTimeAsync(8_000)
    await expect(settled).resolves.toBe("agent")
    await vi.advanceTimersByTimeAsync(60_000)
    expect(lookUp).toHaveBeenCalledTimes(2)
  })

  it("asks nothing extra when the answer comes in time", async () => {
    const lookUp = vi.fn(async () => undefined)
    await expect(
      settleCreation(Promise.resolve("agent"), lookUp)
    ).resolves.toBe("agent")
    await vi.advanceTimersByTimeAsync(60_000)
    expect(lookUp).not.toHaveBeenCalled()
  })

  it("looks after a lost answer before it calls the creation failed", async () => {
    const lost = new Error("offline")
    const found = settleCreation(Promise.reject(lost), async () => "agent")
    await expect(found).resolves.toBe("agent")

    const lookUp = vi.fn(async () => {
      throw new Error("still offline")
    })
    const failed = settleCreation(Promise.reject(lost), lookUp)
    const outcome = expect(failed).rejects.toBe(lost)
    await vi.advanceTimersByTimeAsync(4_000)
    await outcome
    expect(lookUp).toHaveBeenCalledTimes(2)
  })

  it("fails at once when the server refused", async () => {
    const lookUp = vi.fn(async () => "agent")
    const refused = new CreationRefusedError("no")
    await expect(settleCreation(Promise.reject(refused), lookUp)).rejects.toBe(
      refused
    )
    expect(lookUp).not.toHaveBeenCalled()
  })
})
