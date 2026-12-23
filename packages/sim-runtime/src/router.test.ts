import { afterEach, describe, expect, it, vi } from "vitest"
import { createEventBus } from "./events"
import {
  resetSimulatorLatencyCache,
  simulatorInFlightRequests,
} from "./latency"
import { createOverrideRegistry } from "./overrides"
import {
  createRouter,
  type FetchFn,
  installFetchRouter,
  type SimStreamChunk,
  SimUnhandledRequestError,
  sse,
} from "./router"

type World = { items: Array<{ id: string; name: string }> }

const world = (): World => ({ items: [{ id: "1", name: "Ledger" }] })

afterEach(() => {
  window.__dittoSimRequests = []
  window.sessionStorage.clear()
  resetSimulatorLatencyCache()
  vi.restoreAllMocks()
})

describe("createRouter", () => {
  it("routes by method and path with params, query and state", async () => {
    const router = createRouter({ state: world() })
      .get("/api/items", (_req, state) => state.items)
      .get("/api/items/:id", (req, state) =>
        state.items.find((item) => item.id === req.params.id)
      )
      .post("/api/items", async (req, state) => {
        const body = await req.json<{ name: string }>()
        const item = { id: String(state.items.length + 1), name: body.name }
        state.items.push(item)
        return new Response(JSON.stringify(item), { status: 201 })
      })

    expect(await (await router.handle("/api/items")).json()).toHaveLength(1)
    const created = await router.handle("/api/items", {
      method: "POST",
      body: JSON.stringify({ name: "Invoices" }),
    })
    expect(created.status).toBe(201)
    expect(await (await router.handle("/api/items/2?x=1")).json()).toEqual({
      id: "2",
      name: "Invoices",
    })
    expect(router.state().items).toHaveLength(2)
    expect(router.routes()).toEqual([
      { method: "GET", pattern: "/api/items" },
      { method: "GET", pattern: "/api/items/:id" },
      { method: "POST", pattern: "/api/items" },
    ])
  })

  it("answers 204 for undefined, supports wildcards and RegExp groups", async () => {
    const router = createRouter({ state: {} })
      .delete("/api/items/:id", () => undefined)
      .get("/files/*", (req) => ({ rest: req.params["*"] }))
      .route("*", /^\/v(?<version>\d+)\/ping$/, (req) => ({
        version: req.params.version,
        method: req.method,
      }))
    expect(
      (await router.handle("/api/items/1", { method: "DELETE" })).status
    ).toBe(204)
    expect(await (await router.handle("/files/a/b.txt")).json()).toEqual({
      rest: "a/b.txt",
    })
    expect(
      await (await router.handle("/v3/ping", { method: "PUT" })).json()
    ).toEqual({ version: "3", method: "PUT" })
  })

  it("is a closed world: unrouted requests reject, never fall through", async () => {
    const onUnhandled = vi.fn()
    vi.spyOn(console, "error").mockImplementation(() => {})
    const router = createRouter({ state: {}, onUnhandled }).get(
      "/api/items",
      () => []
    )
    await expect(router.handle("/api/missing?q=1")).rejects.toBeInstanceOf(
      SimUnhandledRequestError
    )
    await expect(
      router.handle("/api/items", { method: "POST" })
    ).rejects.toThrow(/unhandled POST \/api\/items/)
    expect(router.unhandled()).toEqual([
      { method: "GET", path: "/api/missing?q=1" },
      { method: "POST", path: "/api/items" },
    ])
    expect(onUnhandled).toHaveBeenCalledTimes(2)
    expect(router.matches("GET", "/api/items")).toBe(true)
    expect(router.matches("GET", "/api/nope")).toBe(false)
  })

  it("checks overrides first, even for unrouted paths", async () => {
    const overrides = createOverrideRegistry()
    const router = createRouter({ state: world(), overrides }).get(
      "/api/items",
      (_req, state) => state.items
    )
    overrides.set("/api/items", { status: 503, times: 1 })
    expect((await router.handle("/api/items")).status).toBe(503)
    expect((await router.handle("/api/items")).status).toBe(200)
    overrides.set("/api/elsewhere", { status: 200, body: { ok: true } })
    expect(await (await router.handle("/api/elsewhere")).json()).toEqual({
      ok: true,
    })
  })

  it("logs each request and applies ?simLatency=", async () => {
    window.history.replaceState({}, "", "/?simLatency=30")
    resetSimulatorLatencyCache()
    const router = createRouter({ state: {} }).get("/api/slow", () => ({}))
    const started = performance.now()
    await router.handle("/api/slow")
    expect(performance.now() - started).toBeGreaterThanOrEqual(25)
    const [record] = window.__dittoSimRequests ?? []
    expect(record).toMatchObject({ path: "/api/slow", method: "GET" })
    expect(record.end).toBeGreaterThan(record.start)
    window.history.replaceState({}, "", "/")
  })

  it("streams scripted SSE chunks and emitted events", async () => {
    const events = createEventBus()
    const router = createRouter({ state: {}, events })
      .get("/api/reply", () =>
        sse([
          { event: "token", data: "Hel" },
          { event: "token", data: { text: "lo" }, delayMs: 1 },
        ])
      )
      .get("/api/live", (req) => req.sse("notice"))

    const reply = await (await router.handle("/api/reply")).text()
    expect(reply).toBe(
      'event: token\ndata: Hel\n\nevent: token\ndata: {"text":"lo"}\n\n'
    )

    const controller = new AbortController()
    const live = await router.handle("/api/live", {
      signal: controller.signal,
    })
    expect(live.headers.get("Content-Type")).toBe("text/event-stream")
    const reader = live.body!.getReader()
    events.emit("ignored", 1)
    events.emit("notice", { id: 7 })
    const { value } = await reader.read()
    expect(new TextDecoder().decode(value)).toBe(
      'event: notice\ndata: {"id":7}\n\n'
    )
    controller.abort()
    expect((await reader.read()).done).toBe(true)
  })

  it("serves async iterables as SSE", async () => {
    const router = createRouter({ state: {} }).get(
      "/api/gen",
      async function* () {
        yield { data: "a" }
        yield { data: "b" }
      }
    )
    expect(await (await router.handle("/api/gen")).text()).toBe(
      "data: a\n\ndata: b\n\n"
    )
  })
})

describe("installFetchRouter", () => {
  it("routes fetch, passes through only what it is told to, and restores", async () => {
    const original = vi.fn(async () => new Response("real"))
    const target = { fetch: original as unknown as FetchFn }
    vi.spyOn(console, "error").mockImplementation(() => {})
    const router = createRouter({ state: {} }).get("/api/a", () => ({
      a: 1,
    }))
    const restore = installFetchRouter(router, {
      target,
      passthrough: (url) => url.hostname === "fonts.example.com",
    })
    expect(await (await target.fetch("/api/a")).json()).toEqual({ a: 1 })
    expect(
      await (await target.fetch("https://fonts.example.com/x.css")).text()
    ).toBe("real")
    await expect(target.fetch("https://api.example.com/b")).rejects.toThrow(
      SimUnhandledRequestError
    )
    expect(original).toHaveBeenCalledOnce()
    restore()
    expect(target.fetch).toBe(original)
  })
})

describe("review fixes", () => {
  it("ends the request record when a handler rejects", async () => {
    const router = createRouter({ state: {} }).post("/api/bad", async (req) =>
      req.json()
    )
    await expect(
      router.handle("/api/bad", { method: "POST", body: "{not json" })
    ).rejects.toThrow(SyntaxError)
    const [record] = window.__dittoSimRequests ?? []
    expect(record.end).toBeTypeOf("number")
    expect(simulatorInFlightRequests()).toEqual([])
  })

  it("ends the record and drops its listener when an override delay aborts", async () => {
    const overrides = createOverrideRegistry()
    overrides.set("/api/slow", { status: 200, delayMs: 10_000 })
    const router = createRouter({ state: {}, overrides })
    const controller = new AbortController()
    const pending = router.handle("/api/slow", { signal: controller.signal })
    controller.abort()
    await expect(pending).rejects.toBeDefined()
    const [record] = window.__dittoSimRequests ?? []
    expect(record).toMatchObject({ aborted: true })
    expect(simulatorInFlightRequests()).toEqual([])
  })

  it("removes the delay's abort listener once the delay completes", async () => {
    const overrides = createOverrideRegistry()
    overrides.set("/api/held", { status: 200, delayMs: 1 })
    const router = createRouter({ state: {}, overrides, latency: false })
    const request = new Request("http://simulator.local/api/held")
    const add = vi.spyOn(request.signal, "addEventListener")
    const remove = vi.spyOn(request.signal, "removeEventListener")
    await router.handle(request)
    await router.handle(request)
    const added = add.mock.calls.filter(([type]) => type === "abort")
    const removed = remove.mock.calls.filter(([type]) => type === "abort")
    expect(added).toHaveLength(2)
    expect(removed.map(([, fn]) => fn)).toEqual(added.map(([, fn]) => fn))
  })

  it("closes the source iterator when a scripted SSE stream is cancelled", async () => {
    // A subscription-style source: after the first chunk, next() waits for
    // an event that never comes, so only return() can release it.
    let sent = false
    const returned = vi.fn(async () => ({
      done: true as const,
      value: undefined,
    }))
    const source: AsyncIterable<SimStreamChunk> = {
      [Symbol.asyncIterator]: () => ({
        next: () =>
          sent
            ? new Promise<IteratorResult<SimStreamChunk>>(() => {})
            : ((sent = true),
              Promise.resolve({ done: false, value: { data: "first" } })),
        return: returned,
      }),
    }
    const reader = sse(source).body!.getReader()
    expect(new TextDecoder().decode((await reader.read()).value)).toBe(
      "data: first\n\n"
    )
    await reader.cancel()
    expect(returned).toHaveBeenCalledOnce()
  })

  it("cancels promptly while an async generator has a pending next()", async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    let cleaned = false
    async function* source(): AsyncGenerator<SimStreamChunk> {
      try {
        yield { data: "first" }
        await gate
        yield { data: "second" }
      } finally {
        cleaned = true
      }
    }
    const reader = sse(source()).body!.getReader()
    await reader.read()
    // The stream is now parked in next() awaiting `gate`; cancel must not
    // wait for the generator's queued return().
    const outcome = await Promise.race([
      reader.cancel().then(() => "cancelled"),
      new Promise((resolve) => setTimeout(() => resolve("hung"), 200)),
    ])
    expect(outcome).toBe("cancelled")
    release()
    await vi.waitFor(() => expect(cleaned).toBe(true))
  })

  it("treats a malformed percent-encoded param as no match, not a URIError", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const onUnhandled = vi.fn()
    const router = createRouter({ state: {}, onUnhandled }).get(
      "/api/items/:id",
      (req) => ({ id: req.params.id })
    )
    expect(router.matches("GET", "/api/items/%ED%A0%80")).toBe(false)
    await expect(router.handle("/api/items/%ED%A0%80")).rejects.toThrow(
      SimUnhandledRequestError
    )
    expect(onUnhandled).toHaveBeenCalledWith({
      method: "GET",
      path: "/api/items/%ED%A0%80",
    })
    expect(await (await router.handle("/api/items/a%20b")).json()).toEqual({
      id: "a b",
    })
  })

  it("calls a custom target's original fetch with the target as receiver", async () => {
    const target = {
      body: "from target",
      fetch(this: { body: string }, _input: RequestInfo | URL) {
        return Promise.resolve(new Response(this.body))
      },
    } as unknown as { fetch: typeof fetch; body: string }
    const restore = installFetchRouter(createRouter({ state: {} }), {
      target,
      passthrough: () => true,
    })
    expect(await (await target.fetch("https://cdn.example.com/a")).text()).toBe(
      "from target"
    )
    restore()
  })
})
