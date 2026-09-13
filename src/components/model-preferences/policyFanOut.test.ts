import { describe, expect, it, vi } from "vitest"
import { DEFAULT_MODEL_POLICY, type ModelPolicy } from "@/api/modelPolicy"
import {
  createPolicyFanOut,
  runBounded,
} from "@/components/model-preferences/policyFanOut"

const policy = (model: string): ModelPolicy => ({
  ...DEFAULT_MODEL_POLICY,
  model,
})

/** A save that resolves only when the test releases it. */
function gate() {
  const waiting = new Map<string, () => void>()
  const failing = new Set<string>()
  const save = vi.fn(
    (id: string) =>
      new Promise<void>((resolve, reject) => {
        waiting.set(id, () => {
          waiting.delete(id)
          if (failing.has(id)) reject(new Error(`boom ${id}`))
          else resolve()
        })
      })
  )
  return {
    save,
    inFlight: () => [...waiting.keys()],
    release: async (id: string) => {
      waiting.get(id)?.()
      // A macrotask lets the whole promise chain (worker, Promise.all, loop) settle.
      await new Promise((resolve) => setTimeout(resolve, 0))
    },
    fail: (id: string) => failing.add(id),
  }
}

describe("runBounded", () => {
  it("keeps at most `limit` saves in flight and reports failures without rejecting", async () => {
    const g = gate()
    g.fail("c")
    const done = runBounded(["a", "b", "c", "d", "e"], 2, (id) => g.save(id))
    expect(g.inFlight()).toEqual(["a", "b"])
    await g.release("a")
    expect(g.inFlight()).toEqual(["b", "c"])
    await g.release("c")
    await g.release("b")
    expect(g.inFlight()).toEqual(["d", "e"])
    await g.release("d")
    await g.release("e")
    expect(await done).toEqual({ ok: ["a", "b", "d", "e"], failed: ["c"] })
  })
})

describe("createPolicyFanOut", () => {
  it("coalesces changes queued mid-run and settles once with the last outcome", async () => {
    const g = gate()
    const onSettled = vi.fn()
    const fanOut = createPolicyFanOut({
      save: (id, next) => g.save(`${id}:${next.model}`),
      onSettled,
      concurrency: 4,
    })

    fanOut.queue(policy("m1"), ["a", "b"])
    expect(fanOut.isRunning()).toBe(true)
    expect(g.inFlight()).toEqual(["a:m1", "b:m1"])
    // Two more changes while the first run is in flight: only the newest survives.
    fanOut.queue(policy("m2"), ["a", "b"])
    fanOut.queue(policy("m3"), ["a", "b"])
    await g.release("a:m1")
    await g.release("b:m1")
    expect(g.inFlight()).toEqual(["a:m3", "b:m3"])
    expect(onSettled).not.toHaveBeenCalled()
    g.fail("b:m3")
    await g.release("a:m3")
    await g.release("b:m3")
    expect(fanOut.isRunning()).toBe(false)
    expect(onSettled).toHaveBeenCalledTimes(1)
    expect(onSettled.mock.calls[0][0]).toMatchObject({
      policy: { model: "m3" },
      ok: ["a"],
      failed: ["b"],
    })
    expect(g.save).toHaveBeenCalledTimes(4)
  })

  it("ignores an empty target list", () => {
    const onSettled = vi.fn()
    const fanOut = createPolicyFanOut({ save: vi.fn(), onSettled })
    fanOut.queue(policy("m1"), [])
    expect(fanOut.isRunning()).toBe(false)
    expect(onSettled).not.toHaveBeenCalled()
  })
})
