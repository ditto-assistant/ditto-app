import { afterEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"

// Under the benchmark transport (simWire=1) a mocked answer is built after
// the request's latency, and that latency is waited exactly once, whichever
// mock path answers (DITTO-3065).

afterEach(() => {
  vi.useRealTimers()
  window.sessionStorage.clear()
  window.history.replaceState({}, "", "/")
  vi.resetModules()
  vi.restoreAllMocks()
  delete window.__dittoSimRequests
})

const settle = async (promise: Promise<unknown>) => {
  let done = false
  void promise.then(
    () => (done = true),
    () => (done = true)
  )
  return () => done
}

describe("simWire latency on the mock paths", () => {
  it("waits a forwarded legacy request's latency once", async () => {
    window.history.replaceState({}, "", "/?simWire=1&simLatency=1000")
    vi.resetModules()
    const { fetchDittoAPI } = await import("./mockFetchDittoAPI")
    vi.useFakeTimers()
    // fetchDittoAPI forwards /kg/subjects/top to fetchWithDittoHeaders.
    const answer = fetchDittoAPI(
      "/api/v4/users/sim-user-001/kg/subjects/top?limit=5",
      z.unknown()
    )
    const done = await settle(answer)
    await vi.advanceTimersByTimeAsync(999)
    expect(done()).toBe(false)
    // Paid twice, this would still be waiting at 1.5 s.
    await vi.advanceTimersByTimeAsync(501)
    expect(done()).toBe(true)
    expect((await answer).ok).toBeDefined()
    const recorded = (window.__dittoSimRequests ?? []).filter((request) =>
      request.path.includes("/kg/subjects/top")
    )
    expect(recorded).toHaveLength(1)
  })

  it("builds a direct large-space answer only after the latency", async () => {
    window.history.replaceState(
      {},
      "",
      "/?scenario=large-space-20k&graph=omniaura/ditto&simWire=1&simLatency=1000"
    )
    vi.resetModules()
    const { fetchWithDittoHeaders } = await import("./mockFetch")
    vi.useFakeTimers()
    const answer = fetchWithDittoHeaders(
      "/api/v4/users/sim-user-001/kg/subjects/top?kg=app_ditto_simulator&limit=15&offset=0"
    )
    const done = await settle(answer)
    const record = () =>
      (window.__dittoSimRequests ?? []).find((request) =>
        request.path.includes("/kg/subjects/top")
      )
    await vi.advanceTimersByTimeAsync(999)
    // Recorded at send time, but no answer yet: its size is set once built.
    expect(record()).toBeDefined()
    expect(record()!.bodyBytes).toBeUndefined()
    expect(done()).toBe(false)
    await vi.advanceTimersByTimeAsync(10)
    expect(done()).toBe(true)
    expect(record()!.bodyBytes).toBeGreaterThan(0)
    const response = await answer
    expect(response.status).toBe(200)
    expect((await response.json()).results).toHaveLength(15)
  })

  it("waits only what a forwarded request's own latency exceeds the time already waited", async () => {
    window.history.replaceState(
      {},
      "",
      "/?simWire=1&simLatency=500&simSlow=/users/slow-user/:1000"
    )
    vi.resetModules()
    const { fetchWithDittoHeadersForUser } = await import("./mockFetch")
    vi.useFakeTimers()
    const userWith = (uid: string) => ({
      uid,
      email: null,
      getIdToken: async () => "synthetic-token",
    })
    // A function URL resolves for the captured user, so the forwarded path can
    // differ from the one fetchDittoAPI waited (resolved for the simulator user).
    const url = (uid: string) => `/api/v4/users/${uid}/kg/subjects/top`
    // The caller waited 500 ms; this user's path adds a 1 s simSlow rule, so
    // it waits the 1 s it is owed on top, not the 1.5 s total.
    const slower = fetchWithDittoHeadersForUser(userWith("slow-user"), url, {
      simulatorLatencyWaitedMs: 500,
    })
    const slowerDone = await settle(slower)
    await vi.advanceTimersByTimeAsync(999)
    expect(slowerDone()).toBe(false)
    await vi.advanceTimersByTimeAsync(10)
    expect(slowerDone()).toBe(true)
    // Another user's path with no extra delay: the round trip was waited.
    const plain = fetchWithDittoHeadersForUser(userWith("plain-user"), url, {
      simulatorLatencyWaitedMs: 500,
    })
    const plainDone = await settle(plain)
    await vi.advanceTimersByTimeAsync(5)
    expect(plainDone()).toBe(true)
  })
})
