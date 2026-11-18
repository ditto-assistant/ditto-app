import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it, vi } from "vitest"

// Vitest runs from the repository root.
const source = readFileSync(resolve("public/update-sw.js"), "utf8")

type Handler = (event: { data: unknown }) => void

/** Evaluates update-sw.js against a fake worker scope whose network never answers. */
function loadWorker() {
  const handlers = new Map<string, Handler>()
  const calls: { input: unknown; init?: RequestInit }[] = []
  const worker = {
    fetch: vi.fn((input: unknown, init?: RequestInit) => {
      calls.push({ input, init })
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
      vi.advanceTimersByTime(10_001)
      void worker.fetch("https://app.heyditto.ai/b.png")
      expect(worker.calls).toHaveLength(1)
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
