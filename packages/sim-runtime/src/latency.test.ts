import { afterEach, describe, expect, it } from "vitest"
import {
  beginSimulatorRequest,
  SIMULATOR_REQUEST_LOG_LIMIT,
  simulatorInFlightRequests,
} from "./latency"

afterEach(() => {
  window.__dittoSimRequests = []
})

describe("request log", () => {
  it("bounds finished history but keeps every in-flight record", () => {
    const inFlight = beginSimulatorRequest("/api/held", "GET")!
    for (let i = 0; i < SIMULATOR_REQUEST_LOG_LIMIT + 50; i++) {
      const record = beginSimulatorRequest(`/api/r${i}`, "GET")!
      record.end = record.start
    }
    const log = window.__dittoSimRequests!
    expect(log.length).toBeLessThanOrEqual(SIMULATOR_REQUEST_LOG_LIMIT)
    expect(log[0]).toBe(inFlight)
    expect(simulatorInFlightRequests()).toEqual([inFlight])
    // The newest finished records survive; the oldest went first.
    expect(log.at(-1)?.path).toBe(`/api/r${SIMULATOR_REQUEST_LOG_LIMIT + 49}`)
    expect(log.some((r) => r.path === "/api/r0")).toBe(false)
  })
})
