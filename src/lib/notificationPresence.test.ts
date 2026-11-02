import { cleanup, renderHook } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  isViewedTurnCompletion,
  setVisibleNotificationThread,
  useChatNotificationPresence,
} from "./notificationPresence"

vi.mock("@/lib/platform", () => ({ isNativePlatform: () => false }))

afterEach(() => {
  cleanup()
  flush()
  setVisibleNotificationThread("", "")
  flush()
})

describe("ChatFeed notification presence binding", () => {
  const scope = {
    graphId: "" as string | undefined,
    sessionId: "main",
    surface: "chat",
    cardsOpen: false,
    transcriptVisible: true,
  }
  const witnessed = (graph = "", session = "main") =>
    isViewedTurnCompletion("turn_completed", graph, session)

  it("publishes imperative presence changes before another event reads them", () => {
    setVisibleNotificationThread("", "main")
    expect(witnessed()).toBe(true)
    setVisibleNotificationThread("company", "next")
    expect(witnessed()).toBe(false)
    expect(witnessed("company", "next")).toBe(true)
    setVisibleNotificationThread(undefined, "next")
    expect(witnessed("company", "next")).toBe(false)
  })

  it("does not consume Personal Main replies while the selected graph is unresolved", () => {
    const [current, setCurrent] = createSignal(scope)
    renderHook(() => useChatNotificationPresence(current))
    expect(witnessed()).toBe(true)
    setCurrent({ ...scope, graphId: undefined })
    flush()
    expect(witnessed()).toBe(false)
    setCurrent({ ...scope, graphId: "company" })
    flush()
    expect(witnessed()).toBe(false)
    expect(witnessed("company")).toBe(true)
    setCurrent(scope)
    flush()
    expect(witnessed()).toBe(true)
  })

  it("tracks session switches and the actual transcript visibility", () => {
    const [current, setCurrent] = createSignal(scope)
    renderHook(() => useChatNotificationPresence(current))
    for (const patch of [
      { surface: "files" },
      { surface: "settings" },
      { surface: "new-chat" },
      { cardsOpen: true },
      // The connector's external transcript / skeleton is not the Ditto chat.
      { transcriptVisible: false },
    ]) {
      setCurrent({ ...scope, ...patch })
      flush()
      expect(witnessed()).toBe(false)
    }
    setCurrent({ ...scope, sessionId: "connector-private" })
    flush()
    expect(witnessed()).toBe(false)
    expect(witnessed("", "connector-private")).toBe(true)
    cleanup()
    flush()
    expect(witnessed("", "connector-private")).toBe(false)
  })

  it("a departing feed cannot clear the replacement feed's presence", () => {
    const old = renderHook(() => useChatNotificationPresence(() => scope))
    const replacement = renderHook(() =>
      useChatNotificationPresence(() => ({ ...scope, graphId: "company" }))
    )
    old.cleanup()
    flush()
    expect(witnessed("company")).toBe(true)
    replacement.cleanup()
    flush()
    expect(witnessed("company")).toBe(false)
  })
})
