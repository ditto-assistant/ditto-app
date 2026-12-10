import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  createFirstPartyTransport,
  type FirstPartyTransport,
} from "./analyticsFirstParty"

// Unit tests for the queue itself; analytics.test.ts covers the wiring.

const ENDPOINT = "https://api.example.test/api/v5/analytics/events"

describe("first-party transport", () => {
  const post = vi.fn((_url: string, _init?: RequestInit) =>
    Promise.resolve(new Response(null, { status: 202 }))
  )
  const sendBeacon = vi.fn(() => true)
  let transport: FirstPartyTransport | undefined
  let suppressed = false

  async function batches() {
    return Promise.all(
      post.mock.calls.map(
        async ([, init]) =>
          JSON.parse(init!.body as string) as {
            w?: number
            events: Array<{ name: string }>
          }
      )
    )
  }

  function make() {
    transport = createFirstPartyTransport({
      endpoint: () => ENDPOINT,
      suppressed: () => suppressed,
    })
    return transport
  }

  const ev = (i: number) => ({ name: `e${i}`, url: "https://a.test/" })

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    post.mockClear()
    sendBeacon.mockClear()
    vi.stubGlobal("fetch", post)
    Object.defineProperty(navigator, "sendBeacon", {
      value: sendBeacon,
      configurable: true,
    })
    suppressed = false
  })

  afterEach(() => {
    transport?.uninstall()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("batches the spec body shape and nothing else", async () => {
    const t = make()
    t.enqueue({
      name: "pageview",
      url: "https://a.test/x",
      referrer: "https://t.co",
    })
    t.enqueue({ name: "apps", url: "https://a.test/x", props: { a: "1" } })
    t.flush()
    expect(post).toHaveBeenCalledTimes(1)
    expect(post.mock.calls[0]![0]).toBe(ENDPOINT)
    // Cookieless: a credential-omitting fetch, never a beacon (beacons
    // always send credentials).
    expect(post.mock.calls[0]![1]).toMatchObject({
      method: "POST",
      keepalive: true,
      credentials: "omit",
    })
    expect(sendBeacon).not.toHaveBeenCalled()
    const [body] = await batches()
    expect(Object.keys(body!).sort()).toEqual(["events", "w"])
    expect(body).toEqual({
      w: window.innerWidth,
      events: [
        { name: "pageview", url: "https://a.test/x", referrer: "https://t.co" },
        { name: "apps", url: "https://a.test/x", props: { a: "1" } },
      ],
    })
  })

  it("keeps the newest 100 and sends at most 20 per request", async () => {
    transport = createFirstPartyTransport({
      endpoint: () => ENDPOINT,
      suppressed: () => false,
      flushAt: 1_000,
    })
    for (let i = 0; i < 130; i++) transport.enqueue(ev(i))
    expect(post).not.toHaveBeenCalled()
    transport.flush()
    const sent = await batches()
    expect(sent.map((b) => b.events.length)).toEqual([20, 20, 20, 20, 20])
    const names = sent.flatMap((b) => b.events.map((e) => e.name))
    expect(names[0]).toBe("e30")
    expect(names.at(-1)).toBe("e129")
  })

  it("splits a batch that would exceed the body limit", async () => {
    transport = createFirstPartyTransport({
      endpoint: () => ENDPOINT,
      suppressed: () => false,
      flushAt: 1_000,
    })
    const long = "a".repeat(900)
    for (let i = 0; i < 20; i++) {
      transport.enqueue({ name: `e${i}`, url: `https://a.test/${long}` })
    }
    transport.flush()
    const sent = post.mock.calls.map(
      ([, init]) => new TextEncoder().encode(init!.body as string).length
    )
    expect(sent.length).toBeGreaterThan(1)
    expect(sent.every((size) => size <= 15 * 1024)).toBe(true)
    expect((await batches()).flatMap((b) => b.events)).toHaveLength(20)
  })

  it("measures the body limit in UTF-8 bytes, not characters", async () => {
    transport = createFirstPartyTransport({
      endpoint: () => ENDPOINT,
      suppressed: () => false,
      flushAt: 1_000,
    })
    // 300 three-byte characters: ~900 bytes per event but ~300 UTF-16 units,
    // so 20 of them fit a character count and overflow a byte count.
    const wide = "\u20ac".repeat(300)
    for (let i = 0; i < 20; i++) {
      transport.enqueue({ name: `e${i}`, url: `https://a.test/${wide}` })
    }
    transport.flush()
    const sent = post.mock.calls.map(
      ([, init]) => new TextEncoder().encode(init!.body as string).length
    )
    expect(sent.length).toBeGreaterThan(1)
    expect(sent.every((size) => size <= 15 * 1024)).toBe(true)
    expect((await batches()).flatMap((b) => b.events)).toHaveLength(20)
  })

  it("reports the viewport width each event happened at", async () => {
    const original = window.innerWidth
    const setWidth = (value: number) =>
      Object.defineProperty(window, "innerWidth", {
        value,
        configurable: true,
      })
    try {
      const t = make()
      setWidth(400)
      t.enqueue(ev(1))
      t.enqueue(ev(2))
      setWidth(1200)
      t.enqueue(ev(3))
      t.flush()
      expect(await batches()).toEqual([
        { w: 400, events: [ev(1), ev(2)] },
        { w: 1200, events: [ev(3)] },
      ])
    } finally {
      setWidth(original)
    }
  })

  it("flushes after 5 s once, and at 10 queued", () => {
    const t = make()
    t.enqueue(ev(1))
    vi.advanceTimersByTime(4_999)
    expect(post).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(post).toHaveBeenCalledTimes(1)
    for (let i = 0; i < 10; i++) t.enqueue(ev(i))
    expect(post).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(10_000)
    expect(post).toHaveBeenCalledTimes(2)
  })

  it("drops a batch with no endpoint and never retries", () => {
    const t = createFirstPartyTransport({
      endpoint: () => null,
      suppressed: () => false,
    })
    transport = t
    t.enqueue(ev(1))
    vi.advanceTimersByTime(5_000)
    t.flush()
    expect(post).not.toHaveBeenCalled()
  })

  it("sends nothing queued once suppressed", () => {
    const t = make()
    t.enqueue(ev(1))
    suppressed = true
    vi.advanceTimersByTime(5_000)
    window.dispatchEvent(new Event("pagehide"))
    expect(post).not.toHaveBeenCalled()
  })

  it("stops listening when uninstalled", () => {
    const t = make()
    t.enqueue(ev(1))
    t.uninstall()
    transport = undefined
    window.dispatchEvent(new Event("pagehide"))
    vi.advanceTimersByTime(5_000)
    expect(post).not.toHaveBeenCalled()
  })
})
