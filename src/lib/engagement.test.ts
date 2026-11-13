/// <reference lib="dom" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  EngagementTracker,
  FLUSH_INTERVAL_MS,
  IDLE_MS,
  MIN_FLUSH_SPACING_MS,
  PAUSE_MS,
  type EngagementEvent,
} from "./engagement"
import { DittoHTTPError, ResponseValidationError } from "@/types/errors"

const { fetchDittoAPIMock } = vi.hoisted(() => ({
  fetchDittoAPIMock: vi.fn(),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPI: fetchDittoAPIMock }))
vi.mock("@/lib/firebase", () => ({
  getActiveAuth: () => ({ currentUser: { uid: "u1" } }),
}))

type Entry = {
  target: Element
  isIntersecting: boolean
  intersectionRatio: number
  intersectionRect: { height: number }
  rootBounds: { height: number }
}
let report: (entries: Entry[]) => void = () => {}
let visibility: DocumentVisibilityState = "visible"
let clock = 0

beforeEach(() => {
  vi.useFakeTimers()
  clock = 1_000_000
  visibility = "visible"
  vi.spyOn(document, "visibilityState", "get").mockImplementation(
    () => visibility
  )
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: (entries: Entry[]) => void) {
        report = callback
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const PAIR = "3f2504e0-4f89-11d3-9a0c-0305e82c3301"

function tracker() {
  const batches: { events: EngagementEvent[]; final: boolean }[] = []
  let ok = true
  const t = new EngagementTracker({
    now: () => clock,
    send: async (events, final) => {
      batches.push({ events, final })
      return ok
    },
  })
  return { t, batches, fail: (v: boolean) => (ok = !v) }
}

function show(el: Element, ratio: number, rectHeight = 0) {
  report([
    {
      target: el,
      isIntersecting: ratio > 0 || rectHeight > 0,
      intersectionRatio: ratio,
      intersectionRect: { height: rectHeight },
      rootBounds: { height: 800 },
    },
  ])
}

/** Advances the injected clock and the timers together. */
function advance(ms: number) {
  for (let left = ms; left > 0; left -= 1_000) {
    const step = Math.min(1_000, left)
    clock += step
    vi.advanceTimersByTime(step)
  }
}

describe("EngagementTracker", () => {
  it("batches copies and sends nothing per event", async () => {
    const { t, batches } = tracker()
    t.recordCopy(PAIR)
    t.recordCopy(PAIR)
    t.recordCopy("pending-123") // a placeholder id has nothing to attach to
    expect(batches).toHaveLength(0)
    await t.flush()
    expect(batches).toHaveLength(1)
    expect(batches[0].events.map((e) => e.type)).toEqual([
      "response_copied",
      "response_copied",
    ])
    expect(new Set(batches[0].events.map((e) => e.id)).size).toBe(2)
  })

  it("sums on-screen time per reply into one read event", async () => {
    const { t, batches } = tracker()
    const el = document.createElement("div")
    t.observeReading(el, PAIR)
    show(el, 0.6)
    t.noteActivity()
    advance(5_000)
    show(el, 0) // scrolled away
    advance(5_000)
    await t.flush()
    expect(batches).toHaveLength(1)
    const [read] = batches[0].events
    expect(read.type).toBe("response_read")
    expect(read.pairId).toBe(PAIR)
    expect(read.ms).toBe(5_000)
  })

  it("counts a reply taller than the screen when it fills the viewport", () => {
    const { t } = tracker()
    const el = document.createElement("div")
    t.observeReading(el, PAIR)
    show(el, 0.2, 700) // 20% of a long reply, but most of an 800px screen
    advance(3_000)
    expect(t.pending().readMs.get(PAIR)).toBe(3_000)
  })

  it("does not count a hidden tab or an idle reader", async () => {
    const { t, batches } = tracker()
    const el = document.createElement("div")
    t.observeReading(el, PAIR)
    show(el, 1)
    visibility = "hidden"
    advance(4_000)
    expect(t.pending().readMs.get(PAIR) ?? 0).toBe(0)
    visibility = "visible"
    t.noteActivity()
    advance(IDLE_MS + 10_000)
    await vi.runOnlyPendingTimersAsync()
    // Only the time before the idle cutoff counts, sent or still pending.
    // A re-sent batch repeats its ids (the server keeps one), so count each
    // event once.
    const unique = new Map(
      batches.flatMap((b) => b.events).map((e) => [e.id, e.ms ?? 0])
    )
    const sent = [...unique.values()].reduce((ms, v) => ms + v, 0)
    const total = sent + (t.pending().readMs.get(PAIR) ?? 0)
    expect(total).toBeGreaterThanOrEqual(IDLE_MS - 1_000)
    expect(total).toBeLessThanOrEqual(IDLE_MS + 1_000)
  })

  it("drops a glance below the minimum", async () => {
    const { t, batches } = tracker()
    const el = document.createElement("div")
    t.observeReading(el, PAIR)
    show(el, 1)
    advance(500)
    show(el, 0)
    await t.flush()
    expect(batches).toHaveLength(0)
  })

  it("spaces flushes and puts a failed batch back", async () => {
    const { t, batches, fail } = tracker()
    t.recordCopy(PAIR)
    fail(true)
    await t.flush()
    expect(batches).toHaveLength(1)
    expect(t.pending().events).toBe(1) // requeued
    fail(false)
    await t.flush() // too soon: deferred, not sent
    expect(batches).toHaveLength(1)
    advance(MIN_FLUSH_SPACING_MS)
    await vi.runOnlyPendingTimersAsync()
    expect(batches).toHaveLength(2)
    expect(batches[1].events[0].id).toBe(batches[0].events[0].id)
    expect(t.pending().events).toBe(0)
  })

  it("sends the final batch on hide with keepalive regardless of spacing", async () => {
    const { t, batches } = tracker()
    t.recordCopy(PAIR)
    await t.flush()
    t.recordCopy(PAIR)
    await t.flush(true)
    expect(batches.map((b) => b.final)).toEqual([false, true])
  })

  it("sends read time on its own, without a copy or a hide to trigger it", async () => {
    const { t, batches } = tracker()
    const el = document.createElement("div")
    t.observeReading(el, PAIR)
    show(el, 1)
    t.noteActivity()
    advance(5_000)
    show(el, 0)
    advance(FLUSH_INTERVAL_MS)
    await vi.runOnlyPendingTimersAsync()
    expect(batches).toHaveLength(1)
    expect(batches[0].events[0]).toMatchObject({ type: "response_read" })
  })

  it("does not count the time a tab was hidden when it comes back", () => {
    const { t, batches } = tracker()
    const el = document.createElement("div")
    t.observeReading(el, PAIR)
    show(el, 1)
    t.noteActivity()
    advance(2_000)
    clock += 400 // visible, between two ticks
    visibility = "hidden"
    document.dispatchEvent(new Event("visibilitychange"))
    // Hiding sends what was read so far, up to the moment it hid.
    expect(batches.at(-1)?.events[0]).toMatchObject({ ms: 2_400 })
    clock += 60_000 // timers do not run while hidden
    visibility = "visible"
    document.dispatchEvent(new Event("visibilitychange"))
    advance(1_000)
    // Only the second after coming back, not the minute away.
    expect(t.pending().readMs.get(PAIR)).toBe(1_000)
  })

  it("does not credit time after a hide when the page is then discarded", () => {
    const { t, batches } = tracker()
    const el = document.createElement("div")
    t.observeReading(el, PAIR)
    show(el, 1)
    t.noteActivity()
    advance(2_000)
    visibility = "hidden"
    document.dispatchEvent(new Event("visibilitychange"))
    clock += 1_500 // hidden, then the tab is closed
    window.dispatchEvent(new Event("pagehide"))
    const sent = new Map(
      batches.flatMap((b) => b.events).map((e) => [e.id, e.ms ?? 0])
    )
    expect([...sent.values()].reduce((a, b) => a + b, 0)).toBe(2_000)
    expect(t.pending().readMs.get(PAIR) ?? 0).toBe(0)
  })

  it("re-sends an in-flight batch with keepalive when the page goes away", async () => {
    let release: (ok: boolean) => void = () => {}
    const batches: { events: EngagementEvent[]; final: boolean }[] = []
    const t = new EngagementTracker({
      now: () => clock,
      send: (events, final) => {
        batches.push({ events, final })
        return final ? Promise.resolve(true) : new Promise((r) => (release = r))
      },
    })
    t.recordCopy(PAIR)
    const first = t.flush()
    t.recordCopy(PAIR)
    await t.flush(true)
    // The in-flight batch again, then the new event, both with keepalive.
    expect(batches.map((b) => b.final)).toEqual([false, true, true])
    expect(batches[1].events[0].id).toBe(batches[0].events[0].id)
    expect(batches[2].events).toHaveLength(1)
    expect(batches[2].events[0].id).not.toBe(batches[0].events[0].id)
    release(true)
    await first
  })

  it("retries a regular flush that met an in-flight batch", async () => {
    let release: (ok: boolean) => void = () => {}
    const batches: EngagementEvent[][] = []
    const t = new EngagementTracker({
      now: () => clock,
      send: (events) => {
        batches.push(events)
        return batches.length === 1
          ? new Promise((r) => (release = r))
          : Promise.resolve(true)
      },
    })
    t.recordCopy(PAIR)
    const first = t.flush()
    advance(MIN_FLUSH_SPACING_MS)
    t.recordCopy(PAIR)
    await t.flush() // in flight: must come back later, not give up
    release(true)
    await first
    advance(FLUSH_INTERVAL_MS)
    await vi.runOnlyPendingTimersAsync()
    expect(batches).toHaveLength(2)
  })

  it("does not let a request that never settles block later batches", async () => {
    const batches: EngagementEvent[][] = []
    const t = new EngagementTracker({
      now: () => clock,
      send: (events) => {
        batches.push(events)
        // The first request hangs forever; later ones succeed.
        return batches.length === 1
          ? new Promise(() => {})
          : Promise.resolve(true)
      },
    })
    t.recordCopy(PAIR)
    void t.flush()
    t.recordCopy(PAIR)
    advance(31_000)
    await t.flush()
    expect(batches).toHaveLength(2)
    // The hung batch's event goes again, with the new one.
    expect(batches[1].map((e) => e.id)).toContain(batches[0][0].id)
    expect(batches[1]).toHaveLength(2)
  })

  it("schedules one flush per interval while events wait", async () => {
    const { t, batches } = tracker()
    for (let i = 0; i < 20; i++) t.recordCopy(PAIR)
    advance(FLUSH_INTERVAL_MS - 1_000)
    expect(batches).toHaveLength(0)
    advance(1_000)
    await vi.runOnlyPendingTimersAsync()
    expect(batches).toHaveLength(1)
    expect(batches[0].events).toHaveLength(20)
  })

  it("drops a batch the backend refuses for good and retries the rest", async () => {
    for (const [status, kept] of [
      [404, 0],
      [400, 0],
      [401, 1], // an expired token: retry, do not pause
      [429, 1],
      [503, 1],
    ] as const) {
      fetchDittoAPIMock.mockResolvedValueOnce({
        err: new DittoHTTPError(status, "refused"),
      })
      const t = new EngagementTracker({ now: () => clock })
      t.recordCopy(PAIR)
      await t.flush()
      expect([status, t.pending().events]).toEqual([status, kept])
      // Refused for good: stop sending for a while rather than every minute.
      expect([status, t.paused()]).toEqual([status, kept === 0])
    }
    // A backend without the endpoint serves its HTML fallback with a 200.
    fetchDittoAPIMock.mockResolvedValueOnce({
      err: new ResponseValidationError("not the expected JSON"),
    })
    const html = new EngagementTracker({ now: () => clock })
    html.recordCopy(PAIR)
    await html.flush()
    expect(html.pending().events).toBe(0)

    fetchDittoAPIMock.mockResolvedValueOnce({ ok: { stored: 1, dropped: 0 } })
    const t = new EngagementTracker({ now: () => clock })
    t.recordCopy(PAIR)
    await t.flush()
    expect(t.pending().events).toBe(0)
    expect(t.paused()).toBe(false)
    expect(fetchDittoAPIMock).toHaveBeenLastCalledWith(
      "/api/v5/engagement/events",
      expect.anything(),
      expect.objectContaining({
        method: "POST",
        keepalive: false,
        expectedUserID: "u1",
      })
    )
  })

  it("stops collecting for a while when the server keeps nothing for this user", async () => {
    // Not in any running experiment: the server stores nothing and says so.
    fetchDittoAPIMock.mockResolvedValueOnce({
      ok: { stored: 0, dropped: 1, collect: false },
    })
    const t = new EngagementTracker({ now: () => clock })
    const el = document.createElement("div")
    t.observeReading(el, PAIR)
    show(el, 1)
    t.noteActivity()
    t.recordCopy(PAIR)
    await t.flush()
    expect(t.paused()).toBe(true)
    // Nothing is queued or timed while paused, so nothing is sent.
    t.recordCopy(PAIR)
    advance(5_000)
    expect(t.pending().events).toBe(0)
    expect(t.pending().readMs.size).toBe(0)
    // After the pause it collects again.
    clock += PAUSE_MS
    t.recordCopy(PAIR)
    expect(t.pending().events).toBe(1)
  })

  it("never sends one account's events under another account", async () => {
    let uid: string | null = "alice"
    const batches: { events: EngagementEvent[]; owner?: string }[] = []
    const t = new EngagementTracker({
      now: () => clock,
      currentUser: () => uid,
      send: async (events, _final, owner) => {
        batches.push({ events, owner })
        return true
      },
    })
    t.recordCopy(PAIR)
    t.recordCopy(PAIR)
    uid = "bob" // the in-app switcher, no reload
    t.recordCopy(PAIR)
    await t.flush()
    expect(batches).toHaveLength(1)
    expect(batches[0].owner).toBe("bob")
    expect(batches[0].events).toHaveLength(1)
    // Signed out: nothing is collected or sent.
    uid = null
    t.recordCopy(PAIR)
    advance(MIN_FLUSH_SPACING_MS)
    await t.flush()
    expect(batches).toHaveLength(1)
  })

  it("does not let a late answer for the old account pause the new one", async () => {
    let uid = "alice"
    let release: (v: boolean | "pause") => void = () => {}
    const batches: { owner?: string }[] = []
    const t = new EngagementTracker({
      now: () => clock,
      currentUser: () => uid,
      send: (_events, _final, owner) => {
        batches.push({ owner })
        return owner === "alice"
          ? new Promise((r) => (release = r))
          : Promise.resolve(true)
      },
    })
    t.recordCopy(PAIR)
    const aliceFlush = t.flush()
    uid = "bob"
    t.recordCopy(PAIR)
    release("pause") // alice is in no experiment; bob might be
    await aliceFlush
    expect(t.paused()).toBe(false)
    expect(t.pending().events).toBe(1) // bob's copy survived
  })

  it("does not credit the old account's on-screen replies to the new one", () => {
    let uid = "alice"
    const t = new EngagementTracker({
      now: () => clock,
      currentUser: () => uid,
    })
    const el = document.createElement("div")
    t.observeReading(el, PAIR)
    show(el, 1)
    t.noteActivity()
    advance(2_000)
    uid = "bob" // switched; the old row has not unmounted yet
    advance(3_000)
    expect(t.pending().readMs.get(PAIR) ?? 0).toBe(0)
  })
})
