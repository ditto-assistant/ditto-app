import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createPersistedScrollPositions } from "./scroll-position-persistence"

const PREFIX = "test:scrollTop:"

describe("createPersistedScrollPositions", () => {
  beforeEach(() => {
    sessionStorage.clear()
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("returns 0 for keys with no stored position", () => {
    const store = createPersistedScrollPositions(PREFIX)

    expect(store.get("general")).toBe(0)
    store.dispose()
  })

  it("reads positions persisted by a previous session", () => {
    sessionStorage.setItem(`${PREFIX}general`, "240")
    const store = createPersistedScrollPositions(PREFIX)

    expect(store.get("general")).toBe(240)
    store.dispose()
  })

  it("ignores corrupt stored values", () => {
    sessionStorage.setItem(`${PREFIX}general`, "not-a-number")
    const store = createPersistedScrollPositions(PREFIX)

    expect(store.get("general")).toBe(0)
    store.dispose()
  })

  it("writes positions to sessionStorage after the throttle window", () => {
    const store = createPersistedScrollPositions(PREFIX, 250)

    store.set("general", 120)
    expect(sessionStorage.getItem(`${PREFIX}general`)).toBeNull()
    expect(store.get("general")).toBe(120)

    vi.advanceTimersByTime(250)
    expect(sessionStorage.getItem(`${PREFIX}general`)).toBe("120")
    store.dispose()
  })

  it("coalesces rapid updates into the latest value", () => {
    const store = createPersistedScrollPositions(PREFIX, 250)

    store.set("general", 100)
    store.set("general", 200)
    store.set("general", 300)
    vi.advanceTimersByTime(250)

    expect(sessionStorage.getItem(`${PREFIX}general`)).toBe("300")
    store.dispose()
  })

  it("clears the stored entry when the position returns to the top", () => {
    sessionStorage.setItem(`${PREFIX}general`, "240")
    const store = createPersistedScrollPositions(PREFIX, 250)
    store.get("general")

    store.set("general", 0)
    vi.advanceTimersByTime(250)

    expect(sessionStorage.getItem(`${PREFIX}general`)).toBeNull()
    store.dispose()
  })

  it("flushes pending writes on pagehide", () => {
    const store = createPersistedScrollPositions(PREFIX, 250)

    store.set("general", 480)
    window.dispatchEvent(new Event("pagehide"))

    expect(sessionStorage.getItem(`${PREFIX}general`)).toBe("480")
    store.dispose()
  })

  it("flushes pending writes when the page becomes hidden", () => {
    const store = createPersistedScrollPositions(PREFIX, 250)
    const visibilitySpy = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden")

    store.set("general", 360)
    document.dispatchEvent(new Event("visibilitychange"))

    expect(sessionStorage.getItem(`${PREFIX}general`)).toBe("360")
    visibilitySpy.mockRestore()
    store.dispose()
  })

  it("flushes pending writes on dispose and stops listening", () => {
    const store = createPersistedScrollPositions(PREFIX, 250)

    store.set("general", 640)
    store.dispose()
    expect(sessionStorage.getItem(`${PREFIX}general`)).toBe("640")

    sessionStorage.clear()
    window.dispatchEvent(new Event("pagehide"))
    expect(sessionStorage.getItem(`${PREFIX}general`)).toBeNull()
  })

  it("keeps positions isolated per key", () => {
    const store = createPersistedScrollPositions(PREFIX, 250)

    store.set("general", 100)
    store.set("apps", 900)
    vi.advanceTimersByTime(250)

    expect(sessionStorage.getItem(`${PREFIX}general`)).toBe("100")
    expect(sessionStorage.getItem(`${PREFIX}apps`)).toBe("900")
    store.dispose()
  })
})
