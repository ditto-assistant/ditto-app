import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const fetchDittoAPIMock = vi.hoisted(() => vi.fn())

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: fetchDittoAPIMock,
}))

import {
  clearLinkPreviewCache,
  fetchLinkPreview,
  getCachedLinkPreview,
  LINK_PREVIEW_PATH,
} from "./linkPreview"

describe("fetchLinkPreview", () => {
  beforeEach(() => {
    clearLinkPreviewCache()
    fetchDittoAPIMock.mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("fetches preview metadata once and serves subsequent calls from cache", async () => {
    fetchDittoAPIMock.mockResolvedValueOnce({
      ok: {
        url: "https://example.com/post",
        domain: "example.com",
        title: "Example Post",
        description: "Summary text",
        image: "https://cdn.example.com/og.png",
        favicon: "https://example.com/favicon.ico",
        siteName: "Example",
        fetched: true,
      },
    })

    const first = await fetchLinkPreview("https://example.com/post")
    const second = await fetchLinkPreview("https://example.com/post")

    expect(fetchDittoAPIMock).toHaveBeenCalledTimes(1)
    expect(fetchDittoAPIMock).toHaveBeenCalledWith(
      `${LINK_PREVIEW_PATH}?url=${encodeURIComponent("https://example.com/post")}`,
      expect.anything(),
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    expect(first).toEqual(second)
    expect(first?.title).toBe("Example Post")
    expect(getCachedLinkPreview("https://example.com/post")?.title).toBe(
      "Example Post"
    )
  })

  it("deduplicates concurrent in-flight fetches for the same URL", async () => {
    let resolveFetch!: (value: unknown) => void
    fetchDittoAPIMock.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveFetch = resolve
      })
    )

    const p1 = fetchLinkPreview("https://example.com/shared")
    const p2 = fetchLinkPreview("https://example.com/shared")

    expect(fetchDittoAPIMock).toHaveBeenCalledTimes(1)
    resolveFetch({
      ok: {
        url: "https://example.com/shared",
        domain: "example.com",
        title: "Shared Title",
        fetched: true,
      },
    })

    const [r1, r2] = await Promise.all([p1, p2])
    expect(r1?.title).toBe("Shared Title")
    expect(r2?.title).toBe("Shared Title")
  })

  it("returns null and caches negative result when fetch fails", async () => {
    fetchDittoAPIMock.mockResolvedValueOnce({
      err: new Error("500"),
    })

    const res = await fetchLinkPreview("https://broken.example.com/page")
    expect(res).toBeNull()
    expect(getCachedLinkPreview("https://broken.example.com/page")).toBeNull()

    // Cached failure does not refetch immediately
    const res2 = await fetchLinkPreview("https://broken.example.com/page")
    expect(res2).toBeNull()
    expect(fetchDittoAPIMock).toHaveBeenCalledTimes(1)
  })

  it("aborts and returns null when the preview request times out", async () => {
    vi.useFakeTimers()
    fetchDittoAPIMock.mockImplementationOnce(
      (_url: string, _schema: unknown, opts?: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          opts?.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError"))
          )
        })
    )

    const pending = fetchLinkPreview("https://slow.example.com/page", {
      timeoutMs: 250,
    })
    await vi.advanceTimersByTimeAsync(300)
    const res = await pending
    expect(res).toBeNull()
  })

  it("drops unsafe non-HTTPS image and favicon URLs from responses", async () => {
    fetchDittoAPIMock.mockResolvedValueOnce({
      ok: {
        url: "https://example.com/unsafe-media",
        domain: "example.com",
        title: "Safe Title",
        image: "http://insecure.example.com/img.png",
        favicon: "javascript:alert(1)",
        fetched: true,
      },
    })

    const res = await fetchLinkPreview("https://example.com/unsafe-media")
    expect(res?.title).toBe("Safe Title")
    expect(res?.image).toBeUndefined()
    expect(res?.favicon).toBeUndefined()
  })

  it("skips non-HTTP and local URLs without calling the API", async () => {
    expect(await fetchLinkPreview("mailto:test@example.com")).toBeNull()
    expect(await fetchLinkPreview("http://localhost:3000/foo")).toBeNull()
    expect(fetchDittoAPIMock).not.toHaveBeenCalled()
  })

  it("does not abort other waiters or negative-cache when one caller aborts", async () => {
    let resolveFetch!: (value: unknown) => void
    fetchDittoAPIMock.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveFetch = resolve
      })
    )

    const c1 = new AbortController()
    const c2 = new AbortController()
    const p1 = fetchLinkPreview("https://example.com/shared-abort", {
      signal: c1.signal,
    })
    const p2 = fetchLinkPreview("https://example.com/shared-abort", {
      signal: c2.signal,
    })

    c1.abort()
    expect(await p1).toBeNull()

    resolveFetch({
      ok: {
        url: "https://example.com/shared-abort",
        domain: "example.com",
        title: "Still Loaded",
        fetched: true,
      },
    })
    expect((await p2)?.title).toBe("Still Loaded")
    expect(fetchDittoAPIMock).toHaveBeenCalledTimes(1)
  })

  it("does not negative-cache a caller-aborted custom-timeout request", async () => {
    fetchDittoAPIMock.mockImplementationOnce(
      (_url: string, _schema: unknown, opts?: { signal?: AbortSignal }) =>
        new Promise((resolve) => {
          opts?.signal?.addEventListener("abort", () =>
            resolve({ err: new DOMException("Aborted", "AbortError") })
          )
        })
    )

    const controller = new AbortController()
    const aborted = fetchLinkPreview("https://example.com/cancel-retry", {
      timeoutMs: 2000,
      signal: controller.signal,
    })
    controller.abort()
    expect(await aborted).toBeNull()
    expect(
      getCachedLinkPreview("https://example.com/cancel-retry")
    ).toBeUndefined()

    fetchDittoAPIMock.mockResolvedValueOnce({
      ok: {
        url: "https://example.com/cancel-retry",
        domain: "example.com",
        title: "Fetched After Retry",
        fetched: true,
      },
    })
    const retried = await fetchLinkPreview("https://example.com/cancel-retry")
    expect(retried?.title).toBe("Fetched After Retry")
  })
})
