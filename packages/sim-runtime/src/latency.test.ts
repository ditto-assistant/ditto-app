import { afterEach, describe, expect, it } from "vitest"
import {
  beginSimulatorRequest,
  resetSimulatorLatencyCache,
  setSimulatorRequestLogLimit,
  simulatorDroppedRequestCount,
  simulatorInFlightRequests,
  simulatorRequestCursor,
  simulatorRequestsSince,
} from "./latency"

afterEach(() => {
  window.__dittoSimRequests = []
  resetSimulatorLatencyCache()
})

const finished = (path: string) => {
  const record = beginSimulatorRequest(path, "GET")!
  record.end = record.start
  return record
}

describe("request log", () => {
  it("keeps every record by default, so index cursors and corpora stay complete", () => {
    window.__dittoSimRequests = []
    for (let i = 0; i < 12_000; i++) finished(`/api/r${i}`)
    // A probe that marked `length` and later slices from it still sees the
    // requests made after the mark.
    const mark = window.__dittoSimRequests.length
    for (let i = 0; i < 20; i++) finished(`/api/after${i}`)
    const log = window.__dittoSimRequests
    expect(log).toHaveLength(12_020)
    expect(log.slice(mark).map((r) => r.path)).toEqual(
      Array.from({ length: 20 }, (_, i) => `/api/after${i}`)
    )
    expect(log[0].path).toBe("/api/r0")
    expect(simulatorDroppedRequestCount()).toBe(0)
  })

  it("bounds finished history only when opted in, keeping in-flight records", () => {
    setSimulatorRequestLogLimit(100)
    const inFlight = beginSimulatorRequest("/api/held", "GET")!
    for (let i = 0; i < 150; i++) finished(`/api/r${i}`)
    const log = window.__dittoSimRequests!
    expect(log.length).toBeLessThanOrEqual(100)
    expect(log[0]).toBe(inFlight)
    expect(simulatorInFlightRequests()).toEqual([inFlight])
    expect(log.at(-1)?.path).toBe("/api/r149")
    expect(log.some((r) => r.path === "/api/r0")).toBe(false)
    expect(simulatorDroppedRequestCount()).toBeGreaterThan(0)
  })

  it("gives seq cursors that survive trimming of a capped log", () => {
    setSimulatorRequestLogLimit(100)
    for (let i = 0; i < 95; i++) finished(`/api/r${i}`)
    const cursor = simulatorRequestCursor()
    // These push the log over the cap mid-interval.
    for (let i = 0; i < 11; i++) finished(`/api/after${i}`)
    expect(simulatorRequestsSince(cursor).map((r) => r.path)).toEqual(
      Array.from({ length: 11 }, (_, i) => `/api/after${i}`)
    )
    const seqs = window.__dittoSimRequests!.map((r) => r.seq!)
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b))
  })

  it("rejects a non-positive cap", () => {
    expect(() => setSimulatorRequestLogLimit(0)).toThrow(RangeError)
  })
})
