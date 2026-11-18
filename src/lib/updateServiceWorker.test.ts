import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it, vi } from "vitest"

// Vitest runs from the repository root.
const source = readFileSync(resolve("public/update-sw.js"), "utf8")

type Handler = (event: { data: unknown }) => void

/** Evaluates update-sw.js against a fake worker scope whose network never answers. */
function loadWorker(options: { answer?: boolean } = {}) {
  const handlers = new Map<string, Handler>()
  const calls: { input: unknown; init?: RequestInit }[] = []
  const worker = {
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
  const message = (data: unknown) => handlers.get("message")!({ data })
  return {
    fetch: worker.fetch as (
      input: unknown,
      init?: RequestInit
    ) => Promise<Response>,
    calls,
    message,
  }
}

describe("update-sw.js", () => {
  it("aborts the worker's open fetches when an update asks it to", async () => {
    const worker = loadWorker()
    const image = worker.fetch(new Request("https://app.heyditto.ai/a.png"))
    const font = worker.fetch("https://fonts.gstatic.com/x.woff2")
    worker.message({ type: "SKIP_WAITING" })
    worker.message({ type: "DITTO_ABANDON_FETCHES" })
    await expect(image).rejects.toMatchObject({ name: "AbortError" })
    await expect(font).rejects.toMatchObject({ name: "AbortError" })
  })

  it("refuses new fetches briefly after an abandon, then serves again", async () => {
    vi.useFakeTimers()
    try {
      const worker = loadWorker()
      worker.message({ type: "DITTO_ABANDON_FETCHES" })
      await expect(
        worker.fetch("https://app.heyditto.ai/b.png")
      ).rejects.toMatchObject({ name: "AbortError" })
      expect(worker.calls).toHaveLength(0)
      vi.advanceTimersByTime(30_001)
      void worker.fetch("https://app.heyditto.ai/b.png")
      expect(worker.calls).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  // Headers arriving is not the end of the request: Workbox may still be
  // streaming the body into the cache, and that body holds the update too.
  it("keeps a fetch abortable after its headers arrive", async () => {
    const worker = loadWorker({ answer: true })
    await worker.fetch("https://app.heyditto.ai/a.png")
    const signal = worker.calls[0].init?.signal
    expect(signal?.aborted).toBe(false)
    worker.message({ type: "DITTO_ABANDON_FETCHES" })
    expect(signal?.aborted).toBe(true)
  })

  it("drops a fetch from tracking only long after its headers arrived", async () => {
    vi.useFakeTimers()
    try {
      const worker = loadWorker({ answer: true })
      await worker.fetch("https://app.heyditto.ai/old.png")
      const old = worker.calls[0].init?.signal
      vi.advanceTimersByTime(10 * 60_000 + 1)
      // The next fetch prunes the old one; an abandon no longer touches it.
      await worker.fetch("https://app.heyditto.ai/new.png")
      const recent = worker.calls[1].init?.signal
      worker.message({ type: "DITTO_ABANDON_FETCHES" })
      expect(old?.aborted).toBe(false)
      expect(recent?.aborted).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it("ignores other messages", async () => {
    const worker = loadWorker()
    const image = worker.fetch("https://app.heyditto.ai/a.png")
    worker.message({ type: "SKIP_WAITING" })
    worker.message(null)
    const settled = await Promise.race([
      image.then(
        () => "settled",
        () => "settled"
      ),
      new Promise((done) => setTimeout(() => done("open"), 20)),
    ])
    expect(settled).toBe("open")
  })

  it("keeps a caller's own abort signal working", async () => {
    const worker = loadWorker()
    const caller = new AbortController()
    const image = worker.fetch("https://app.heyditto.ai/a.png", {
      signal: caller.signal,
    })
    caller.abort(new DOMException("caller", "AbortError"))
    await expect(image).rejects.toMatchObject({ message: "caller" })
  })

  it("passes non-GET requests through untouched", () => {
    const worker = loadWorker()
    const post = { method: "POST", body: "x" }
    void worker.fetch("https://app.heyditto.ai/api", post)
    expect(worker.calls[0].init).toBe(post)
  })
})
