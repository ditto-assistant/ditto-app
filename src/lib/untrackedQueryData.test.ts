import { createMemo, createRoot, createSignal } from "solid-js"
import { describe, expect, it } from "vitest"
import { untrackedQueryData } from "./untrackedQueryData"

/**
 * Behavioural oracle rather than a source assertion: make reading `data` touch
 * a signal, and prove a memo built on the helper does NOT subscribe to it —
 * while a change to `dataUpdatedAt` does recompute it. A test that greps for
 * the string `untrack` passes with and without the fix.
 */
describe("untrackedQueryData", () => {
  it("does not subscribe to the data getter, but follows dataUpdatedAt", () => {
    createRoot((dispose) => {
      const [dataReads, setDataReads] = createSignal(0)
      const [dataUpdatedAt, setDataUpdatedAt] = createSignal(1)
      let value = "first"
      const query = {
        get data() {
          // A tracked read here would subscribe the memo to `dataReads`.
          dataReads()
          return value
        },
        get dataUpdatedAt() {
          return dataUpdatedAt()
        },
        status: "success",
        fetchStatus: "idle",
      }
      let runs = 0
      const seen = createMemo(() => {
        runs += 1
        return untrackedQueryData(query)
      })
      expect(seen()).toBe("first")
      expect(runs).toBe(1)

      // Touching the signal the getter reads must not re-enter the memo.
      setDataReads(1)
      expect(runs).toBe(1)

      // New data arriving stamps dataUpdatedAt — that is the trigger.
      value = "second"
      setDataUpdatedAt(2)
      expect(seen()).toBe("second")
      expect(runs).toBe(2)
      dispose()
    })
  })

  it("recomputes when a fetch settles in the same millisecond as a write", () => {
    createRoot((dispose) => {
      const [fetchStatus, setFetchStatus] = createSignal("fetching")
      let value = "stale"
      const query = {
        get data() {
          return value
        },
        dataUpdatedAt: 1,
        status: "success",
        get fetchStatus() {
          return fetchStatus()
        },
      }
      const seen = createMemo(() => untrackedQueryData(query))
      expect(seen()).toBe("stale")
      value = "fresh"
      setFetchStatus("idle")
      expect(seen()).toBe("fresh")
      dispose()
    })
  })

  it("returns undefined while there is no data", () => {
    expect(
      untrackedQueryData({
        data: undefined,
        dataUpdatedAt: 0,
        status: "pending",
        fetchStatus: "idle",
      })
    ).toBeUndefined()
  })

  it("returns undefined for the state a status guard admits: success, no data", () => {
    // The #2713 shape. The helper must hand back undefined so the caller's
    // optional chain can degrade, rather than appearing to have data.
    expect(
      untrackedQueryData({
        data: undefined,
        dataUpdatedAt: 5,
        status: "success",
        fetchStatus: "idle",
      })
    ).toBeUndefined()
  })
})
