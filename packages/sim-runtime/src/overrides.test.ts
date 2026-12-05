import { afterEach, describe, expect, it, vi } from "vitest"
import { createOverrideRegistry, overrideResponse } from "./overrides"

describe("createOverrideRegistry", () => {
  afterEach(() => window.localStorage.clear())

  it("replaces by matcher, honours method and expires after times", () => {
    const registry = createOverrideRegistry()
    registry.set("/items", {
      status: 503,
      times: 2,
      method: "GET",
      delayMs: 25,
    })
    expect(registry.match("/items", "POST")).toBeNull()
    expect(registry.match("/items/1", "get")).toEqual({
      status: 503,
      times: 2,
      method: "GET",
      delayMs: 25,
    })
    expect(registry.list()[0].remaining).toBe(1)
    registry.set("/items", { status: 201, method: "POST", body: { ok: true } })
    expect(registry.list()).toHaveLength(1)
    expect(registry.match("/items", "GET")).toBeNull()
    expect(registry.match("/items", "POST")?.status).toBe(201)
    expect(registry.match("/items", "POST")?.status).toBe(201)
  })

  it("lets the most recent overlapping override win", () => {
    const registry = createOverrideRegistry()
    registry.set("/api", { status: 500 })
    registry.set(/\/api\/items$/, { status: 404 })
    expect(registry.match("/api/items", "GET")?.status).toBe(404)
    expect(registry.match("/api/other", "GET")?.status).toBe(500)
    expect(registry.list().map((entry) => entry.matcher)).toEqual([
      "re:\\/api\\/items$:",
      "str:/api",
    ])
  })

  it("does not leak lastIndex from global regexes", () => {
    const registry = createOverrideRegistry()
    registry.set(/items/g, { status: 429, times: 2 })
    expect(registry.match("/items", "GET")?.status).toBe(429)
    expect(registry.match("/items", "GET")?.status).toBe(429)
    expect(registry.match("/items", "GET")).toBeNull()
  })

  it("never fires a times: 0 override and falls through to older ones", () => {
    const registry = createOverrideRegistry()
    registry.set("/items", { status: 500 })
    registry.set(/items$/, { status: 429, times: 0 })
    expect(registry.match("/items", "GET")?.status).toBe(500)
    expect(registry.list().map((entry) => entry.matcher)).toEqual([
      "str:/items",
    ])
  })

  it("defaults status to 500 and clears", () => {
    const registry = createOverrideRegistry()
    registry.set("/x", {})
    expect(registry.match("/x", "GET")).toEqual({ status: 500 })
    registry.clear("/x")
    expect(registry.list()).toEqual([])
    registry.set("/y", { status: 400 })
    registry.clearAll()
    expect(registry.match("/y", "GET")).toBeNull()
  })

  it("hydrates persisted overrides on first match, in saved order", () => {
    window.localStorage.setItem(
      "persisted",
      JSON.stringify([
        { matcher: "/a", override: { status: 418 } },
        { matcher: "/a/b", override: { status: 402 } },
      ])
    )
    const registry = createOverrideRegistry({ persistKey: "persisted" })
    expect(registry.match("/a/b", "GET")?.status).toBe(418)
  })

  it("skips persisted entries with invalid fields", () => {
    window.localStorage.setItem(
      "persisted",
      JSON.stringify([
        { matcher: "/a", override: { status: 418, method: 7 } },
        { matcher: "/a", override: { status: 999 } },
        { matcher: "/a", override: { status: 503.5 } },
        { matcher: "/a", override: { status: "500" } },
        { matcher: "/a", override: { status: 503, times: "1" } },
        { matcher: 42, override: { status: 503 } },
        { matcher: "/a", override: { status: 409, method: "GET" } },
      ])
    )
    const warn = vi.fn()
    const registry = createOverrideRegistry({ persistKey: "persisted", warn })
    expect(registry.match("/a", "GET")?.status).toBe(409)
    expect(registry.list()).toHaveLength(1)
    expect(warn).toHaveBeenCalledTimes(5)
  })

  it("warns and ignores an unreadable persisted list", () => {
    window.localStorage.setItem("broken", "{nope")
    const warn = vi.fn()
    const registry = createOverrideRegistry({ persistKey: "broken", warn })
    expect(registry.match("/a", "GET")).toBeNull()
    expect(warn).toHaveBeenCalledOnce()
  })
})

describe("overrideResponse", () => {
  it("answers 204 and bodiless 2xx with no body", async () => {
    expect(await overrideResponse({ status: 204 }).text()).toBe("")
    expect(await overrideResponse({ status: 200 }).text()).toBe("")
  })

  it("serializes bodies and fills in an error body", async () => {
    const ok = overrideResponse({ status: 200, body: { a: 1 } })
    expect(await ok.json()).toEqual({ a: 1 })
    const failed = overrideResponse({ status: 503 })
    expect(failed.status).toBe(503)
    expect(await failed.json()).toMatchObject({ status: 503 })
  })
})
