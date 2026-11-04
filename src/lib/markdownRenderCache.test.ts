import { describe, expect, it, vi } from "vitest"
import {
  type MarkdownCacheScope,
  MarkdownRenderCache,
} from "./markdownRenderCache"

const scope: MarkdownCacheScope = {
  uid: "user-a",
  accountID: "account-a",
  accountVersion: 1,
  apiBase: "https://example.test",
}
const renderer = {}

describe("MarkdownRenderCache", () => {
  it("reuses exact output without exposing the retained array", () => {
    const cache = new MarkdownRenderCache()
    const render = vi.fn(() => ["<p>safe</p>"])
    const first = cache.get(scope, renderer, "plain", "source", render)
    first[0] = "modified"
    expect(cache.get(scope, renderer, "plain", "source", render)).toEqual([
      "<p>safe</p>",
    ])
    expect(render).toHaveBeenCalledTimes(1)
  })

  it("enforces its entry and accounted-byte limits with LRU eviction", () => {
    const cache = new MarkdownRenderCache(1000, 2)
    const render = vi.fn(() => ["html"])
    const get = (source: string) =>
      cache.get(scope, renderer, "plain", source, render)
    get("a")
    get("b")
    get("a")
    get("c")
    expect(cache.size().entries).toBe(2)
    expect(cache.size().bytes).toBeLessThanOrEqual(1000)
    get("a")
    expect(render).toHaveBeenCalledTimes(3)
    get("b")
    expect(render).toHaveBeenCalledTimes(4)
    const tiny = new MarkdownRenderCache(10, 2)
    tiny.get(scope, renderer, "plain", "oversized", render)
    expect(tiny.size()).toEqual({ entries: 0, bytes: 0 })

    const byteLimited = new MarkdownRenderCache(700, 10)
    const byteRender = vi.fn(() => ["html"])
    for (const key of ["a", "b", "c"]) {
      byteLimited.get(scope, renderer, "plain", key, byteRender)
    }
    expect(byteLimited.size().entries).toBe(2)
    expect(byteLimited.size().bytes).toBeLessThanOrEqual(700)
    byteLimited.get(scope, renderer, "plain", "a", byteRender)
    expect(byteRender).toHaveBeenCalledTimes(4)
  })

  it("invalidates on account, session, backend and renderer changes", () => {
    const cache = new MarkdownRenderCache()
    const render = vi.fn(() => ["html"])
    const get = (s: MarkdownCacheScope, version = renderer, mode = "plain") =>
      cache.get(s, version, mode, "source", render)
    get(scope)
    get(scope)
    get({ ...scope, uid: "user-b" })
    get({ ...scope, accountID: "account-b" })
    get({ ...scope, accountVersion: 2 })
    get({ ...scope, apiBase: "https://other.test" })
    get(scope, {})
    get(scope, renderer, "math+")
    expect(render).toHaveBeenCalledTimes(7)
    get({ ...scope, uid: null })
    get({ ...scope, uid: null })
    expect(render).toHaveBeenCalledTimes(9)
    expect(cache.size().entries).toBe(0)
    get(scope)
    expect(render).toHaveBeenCalledTimes(10)
    cache.clear()
    expect(cache.size()).toEqual({ entries: 0, bytes: 0 })
  })
})
