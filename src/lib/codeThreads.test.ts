import { createEffect, createRoot, flush } from "solid-js"
import { describe, expect, it } from "vitest"
import { codeThreadJobId, rememberCodeThread } from "@/lib/codeThreads"

describe("rememberCodeThread", () => {
  it("settles on a thread's newest run whatever order runs arrive in", () => {
    rememberCodeThread("t-order", "run-2", "2026-09-27T10:02:00Z")
    rememberCodeThread("t-order", "run-1", "2026-09-27T10:01:00Z")
    rememberCodeThread("t-order", "run-3", "2026-09-27T10:03:00Z")
    flush()
    expect(codeThreadJobId("t-order")).toBe("run-3")
  })

  it("retains a recently updated thread when the registry reaches its cap", () => {
    rememberCodeThread("t-eviction", "old", 1)
    for (let i = 0; i < 199; i++)
      rememberCodeThread(`older-${i}`, `job-${i}`, 2)
    rememberCodeThread("t-eviction", "new", 3)
    rememberCodeThread("newest-thread", "newest-job", 4)
    flush()
    expect(codeThreadJobId("t-eviction")).toBe("new")
    expect(codeThreadJobId("older-0")).toBeUndefined()
    expect(codeThreadJobId("newest-thread")).toBe("newest-job")
  })

  it("does not loop when an effect that reads the registry records runs", async () => {
    let runs = 0
    const dispose = createRoot((dispose) => {
      createEffect(
        () => codeThreadJobId("t-loop"),
        () => {
          runs += 1
          // The Code panel records every listed run of a thread from an effect.
          rememberCodeThread("t-loop", "a", "2026-09-27T10:00:00Z")
          rememberCodeThread("t-loop", "b", "2026-09-27T10:05:00Z")
        }
      )
      return dispose
    })
    await Promise.resolve()
    expect(runs).toBeLessThan(5)
    expect(codeThreadJobId("t-loop")).toBe("b")
    dispose()
  })
})
