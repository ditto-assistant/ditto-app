import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"

// Vitest runs from the repository root.
const source = readFileSync(resolve("public/update-sw.js"), "utf8")

type Handler = (event: { data: unknown }) => void

/** A Request the way Workbox hands an <img> load to fetch(). */
class ImageRequest extends Request {
  get destination(): RequestDestination {
    return "image"
  }
}
const image = (path: string) =>
  new ImageRequest(`https://app.heyditto.ai${path}`)

/** Evaluates update-sw.js against a fake worker scope whose network never answers. */
function loadWorker(options: { answer?: boolean } = {}) {
  const handlers = new Map<string, Handler>()
  const calls: { input: unknown; init?: RequestInit }[] = []
  const windows = [{ postMessage: vi.fn() }, { postMessage: vi.fn() }]
  const worker = {
    clients: { matchAll: vi.fn(async () => windows) },
    fetch: vi.fn((input: unknown, init?: RequestInit) => {
      calls.push({ input, init })
      if (options.answer) return Promise.resolve(new Response("headers"))
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(init.signal!.reason)
        )
      })
    }),
    addEventListener: (type: string, handler: Handler) =>
      handlers.set(type, handler),
  }
  new Function("self", source)(worker)
  let waited: Promise<unknown> = Promise.resolve()
  const message = (data: unknown, from = "window-a") =>
    handlers.get("message")!({
      data,
      source: { id: from },
      waitUntil: (promise: Promise<unknown>) => {
        waited = promise
      },
    } as never)
  return {
    fetch: worker.fetch as (
      input: unknown,
      init?: RequestInit
    ) => Promise<Response>,
    calls,
    message,
    windows,
    settled: () => waited,
  }
}

const isOpen = (promise: Promise<unknown>) =>
  Promise.race([
    promise.then(
      () => false,
      () => false
    ),
    new Promise<boolean>((done) => setTimeout(() => done(true), 20)),
  ])

describe("update-sw.js", () => {
  afterEach(() => vi.useRealTimers())

  it("bounds stalled navigations without timing out API calls", async () => {
    vi.useFakeTimers()
    class Navigation extends Request {
      get mode(): RequestMode {
        return "navigate"
      }
    }
    const worker = loadWorker()
    const navigation = worker.fetch(
      new Navigation("https://assistant.heyditto.ai/chat")
    )
    const api = worker.fetch(
      new Request("https://assistant.heyditto.ai/api/test")
    )
    const rejection = expect(navigation).rejects.toThrow("Navigation timed out")
    await vi.advanceTimersByTimeAsync(10000)
    await rejection
    expect(await Promise.race([api, Promise.resolve("pending")])).toBe(
      "pending"
    )
  })

  it("aborts the worker's open image fetches when an update asks it to", async () => {
    const worker = loadWorker()
    const avatar = worker.fetch(image("/a.png"))
    worker.message({ type: "SKIP_WAITING" })
    worker.message({ type: "DITTO_ABANDON_FETCHES" })
    await expect(avatar).rejects.toMatchObject({ name: "AbortError" })
  })

  // A dropped locale dictionary or release note in a window that does not
  // reload would just fail; only images are retried afterwards.
  it("leaves other fetches alone", async () => {
    const worker = loadWorker()
    const dictionary = worker.fetch(
      new Request("https://app.heyditto.ai/assets/de-abc.js")
    )
    const font = worker.fetch("https://fonts.gstatic.com/x.woff2")
    worker.message({ type: "DITTO_ABANDON_FETCHES" })
    expect(await isOpen(dictionary)).toBe(true)
    expect(await isOpen(font)).toBe(true)
    expect(worker.calls[0].init).toBeUndefined()
  })

  it("ignores other messages", async () => {
    const worker = loadWorker()
    const avatar = worker.fetch(image("/a.png"))
    worker.message({ type: "SKIP_WAITING" })
    worker.message(null)
    expect(await isOpen(avatar)).toBe(true)
  })

  it("refuses new image fetches after an abandon until resumed or timed out", async () => {
    vi.useFakeTimers()
    const worker = loadWorker()
    worker.message({ type: "DITTO_ABANDON_FETCHES" })
    await expect(worker.fetch(image("/b.png"))).rejects.toMatchObject({
      name: "AbortError",
    })
    expect(worker.calls).toHaveLength(0)

    // A failed attempt resumes at once...
    worker.message({ type: "DITTO_RESUME_FETCHES" })
    // The next abandon aborts this one; that rejection is expected.
    worker.fetch(image("/c.png")).catch(() => undefined)
    expect(worker.calls).toHaveLength(1)

    // ...and without that message the refusal still ends on its own.
    worker.message({ type: "DITTO_ABANDON_FETCHES" })
    vi.advanceTimersByTime(30_001)
    void worker.fetch(image("/d.png"))
    expect(worker.calls).toHaveLength(2)
  })

  // Headers arriving is not the end of the request: Workbox may still be
  // streaming the body into the cache, and that body holds the update too.
  it("keeps a fetch abortable after its headers arrive", async () => {
    const worker = loadWorker({ answer: true })
    await worker.fetch(image("/a.png"))
    const signal = worker.calls[0].init?.signal
    expect(signal?.aborted).toBe(false)
    worker.message({ type: "DITTO_ABANDON_FETCHES" })
    expect(signal?.aborted).toBe(true)
  })

  it("drops a fetch from tracking only long after its headers arrived", async () => {
    vi.useFakeTimers()
    const worker = loadWorker({ answer: true })
    await worker.fetch(image("/old.png"))
    const old = worker.calls[0].init?.signal
    vi.advanceTimersByTime(10 * 60_000 + 1)
    // The next fetch prunes the old one; an abandon no longer touches it.
    await worker.fetch(image("/new.png"))
    const recent = worker.calls[1].init?.signal
    worker.message({ type: "DITTO_ABANDON_FETCHES" })
    expect(old?.aborted).toBe(false)
    expect(recent?.aborted).toBe(true)
  })

  it("tells every window to retry its images when an attempt is resumed", async () => {
    const worker = loadWorker()
    worker.message({ type: "DITTO_ABANDON_FETCHES" })
    worker.message({ type: "DITTO_RESUME_FETCHES" })
    await worker.settled()
    for (const client of worker.windows)
      expect(client.postMessage).toHaveBeenCalledWith({
        type: "DITTO_RETRY_IMAGES",
      })
  })

  it("keeps refusing while another window's attempt is still running", async () => {
    const worker = loadWorker()
    worker.message({ type: "DITTO_ABANDON_FETCHES" }, "window-a")
    worker.message({ type: "DITTO_ABANDON_FETCHES" }, "window-b")
    worker.message({ type: "DITTO_RESUME_FETCHES" }, "window-a")
    await worker.settled()
    await expect(worker.fetch(image("/b.png"))).rejects.toMatchObject({
      name: "AbortError",
    })
    for (const client of worker.windows)
      expect(client.postMessage).not.toHaveBeenCalled()

    worker.message({ type: "DITTO_RESUME_FETCHES" }, "window-b")
    await worker.settled()
    void worker.fetch(image("/c.png"))
    expect(worker.calls).toHaveLength(1)
    for (const client of worker.windows)
      expect(client.postMessage).toHaveBeenCalledWith({
        type: "DITTO_RETRY_IMAGES",
      })
  })

  it("keeps a caller's own abort signal working", async () => {
    const worker = loadWorker()
    const caller = new AbortController()
    const avatar = worker.fetch(image("/a.png"), { signal: caller.signal })
    caller.abort(new DOMException("caller", "AbortError"))
    await expect(avatar).rejects.toMatchObject({ message: "caller" })
  })
})

describe("legacy service worker migration", () => {
  it.each(["app", "assistant"])(
    "migrates %s once and retains the outgoing assets through activation",
    async (host) => {
      const scope = "https://" + host + ".heyditto.ai/"
      const legacy = "workbox-precache-v2-" + scope
      const keys = new Set([legacy, "unrelated"])
      const cacheStorage = {
        has: async (name: string) => keys.has(name),
        open: async (name: string) => keys.add(name),
        delete: async (name: string) => keys.delete(name),
      }
      type Lifecycle = (event: {
        waitUntil: (task: Promise<unknown>) => void
      }) => void
      const handlers = new Map<string, Lifecycle>()
      const skipWaiting = vi.fn()
      const worker = {
        registration: { scope, active: false },
        skipWaiting,
        fetch: vi.fn(),
        addEventListener: (name: string, fn: Lifecycle) =>
          handlers.set(name, fn),
      }
      new Function("self", "caches", source)(worker, cacheStorage)
      const fire = async (name: string) => {
        const pending: Promise<unknown>[] = []
        handlers.get(name)!({ waitUntil: (task) => pending.push(task) })
        await Promise.all(pending)
      }
      await fire("install")
      expect(skipWaiting).not.toHaveBeenCalled()
      worker.registration.active = true
      await fire("install")
      // A failed precache installation must not suppress the next migration.
      await fire("install")
      expect(skipWaiting).toHaveBeenCalledTimes(2)
      await fire("activate")
      expect(keys.has(legacy)).toBe(true)
      await fire("install")
      expect(skipWaiting).toHaveBeenCalledTimes(2)
      await fire("activate")
      expect(keys.has(legacy)).toBe(false)
      expect(keys.has("unrelated")).toBe(true)
    }
  )
})
