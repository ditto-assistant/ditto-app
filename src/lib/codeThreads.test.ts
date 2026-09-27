import { createEffect, createRoot } from "solid-js"
import { describe, expect, it } from "vitest"
import { codeThreadJobId, rememberCodeThread } from "@/lib/codeThreads"

describe("rememberCodeThread", () => {
  it("settles on a thread's newest run whatever order runs arrive in", () => {
    rememberCodeThread("t-order", "run-2", "2026-09-27T10:02:00Z")
    rememberCodeThread("t-order", "run-1", "2026-09-27T10:01:00Z")
    rememberCodeThread("t-order", "run-3", "2026-09-27T10:03:00Z")
    expect(codeThreadJobId("t-order")).toBe("run-3")
  })

  it("does not loop when an effect that reads the registry records runs", async () => {
    let runs = 0
    const dispose = createRoot((dispose) => {
      createEffect(() => {
        runs += 1
        void codeThreadJobId("t-loop")
        // The Code panel records every listed run of a thread from an effect.
        rememberCodeThread("t-loop", "a", "2026-09-27T10:00:00Z")
        rememberCodeThread("t-loop", "b", "2026-09-27T10:05:00Z")
      })
      return dispose
    })
    await Promise.resolve()
    expect(runs).toBeLessThan(5)
    expect(codeThreadJobId("t-loop")).toBe("b")
    dispose()
  })
})
