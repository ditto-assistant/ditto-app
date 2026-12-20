import { describe, expect, it } from "vitest"
import {
  normalizeThreadWindowId,
  ThreadWindowRegistry,
  threadWindowURL,
} from "./threadWindow"

describe("normalizeThreadWindowId", () => {
  it("accepts real thread ids", () => {
    expect(
      normalizeThreadWindowId("6f0c2a1e-7b1d-4b9e-9a1f-0c2d3e4f5a6b")
    ).toBe("6f0c2a1e-7b1d-4b9e-9a1f-0c2d3e4f5a6b")
    expect(normalizeThreadWindowId("desktop:abc:123")).toBe("desktop:abc:123")
  })

  it("refuses anything that is not one plain path segment", () => {
    for (const value of [
      undefined,
      null,
      42,
      "",
      " ",
      "main",
      "..",
      "a/b",
      "a\\b",
      "a?window=x",
      "a#b",
      "a%2Fb",
      "a b",
      " padded",
      "a\nb",
      "x".repeat(257),
    ]) {
      expect(normalizeThreadWindowId(value)).toBeNull()
    }
  })
})

describe("threadWindowURL", () => {
  it("opens the chat path on the trusted app origin and marks the window", () => {
    const url = threadWindowURL(new URL("ditto-desktop://app/"), "t-1")
    expect(url.toString()).toBe("ditto-desktop://app/chat/t-1?window=thread")
  })

  it("keeps the app URL's own query and drops its fragment", () => {
    const url = threadWindowURL(
      new URL("http://localhost:3000/?desktop=1#top"),
      "desktop:a:b"
    )
    expect(url.origin).toBe("http://localhost:3000")
    expect(url.pathname).toBe("/chat/desktop%3Aa%3Ab")
    expect(url.searchParams.get("desktop")).toBe("1")
    expect(url.searchParams.get("window")).toBe("thread")
    expect(url.hash).toBe("")
  })
})

describe("ThreadWindowRegistry", () => {
  const fakeWindow = () => {
    let destroyed = false
    return { isDestroyed: () => destroyed, destroy: () => (destroyed = true) }
  }

  it("returns the open window for a thread and forgets destroyed ones", () => {
    const registry = new ThreadWindowRegistry<ReturnType<typeof fakeWindow>>()
    const window = fakeWindow()
    registry.set("t", window)
    expect(registry.get("t")).toBe(window)
    window.destroy()
    expect(registry.get("t")).toBeUndefined()
  })

  it("only deletes the window it was given", () => {
    const registry = new ThreadWindowRegistry<ReturnType<typeof fakeWindow>>()
    const first = fakeWindow()
    const second = fakeWindow()
    registry.set("t", second)
    registry.delete("t", first)
    expect(registry.get("t")).toBe(second)
    registry.delete("t", second)
    expect(registry.get("t")).toBeUndefined()
  })
})
