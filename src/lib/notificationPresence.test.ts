import { cleanup, renderHook } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  isViewedTurnCompletion,
  setVisibleNotificationThread,
  useChatNotificationPresence,
} from "./notificationPresence"

vi.mock("@/lib/platform", () => ({ isNativePlatform: () => false }))

afterEach(() => {
  cleanup()
  setVisibleNotificationThread("", "")
})

describe("ChatFeed notification presence binding", () => {
  const scope = {
    userId: "user-1",
    graphId: "" as string | undefined,
    sessionId: "main",
    surface: "chat",
    cardsOpen: false,
    transcriptVisible: true,
  }
  const witnessed = (graph = "", session = "main") =>
    isViewedTurnCompletion("turn_completed", graph, session)

  it("matches the current user's explicit main graph, but not another user's", () => {
    const [current, setCurrent] = createSignal(scope)
    renderHook(() => useChatNotificationPresence(current))
    expect(witnessed("user_memories_user-1")).toBe(true)
    expect(witnessed("user_memories_user-2")).toBe(false)
    expect(witnessed("user_memories_user-1", "other-thread")).toBe(false)
    setCurrent({ ...scope, userId: "user-2" })
    expect(witnessed("user_memories_user-1")).toBe(false)
    expect(witnessed("user_memories_user-2")).toBe(true)
  })

  it("does not consume Personal Main replies while the selected graph is unresolved", () => {
    const [current, setCurrent] = createSignal(scope)
    renderHook(() => useChatNotificationPresence(current))
    expect(witnessed()).toBe(true)
    setCurrent({ ...scope, graphId: undefined })
    expect(witnessed()).toBe(false)
    setCurrent({ ...scope, graphId: "company" })
    expect(witnessed()).toBe(false)
    expect(witnessed("company")).toBe(true)
    setCurrent(scope)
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
      expect(witnessed()).toBe(false)
    }
    setCurrent({ ...scope, sessionId: "connector-private" })
    expect(witnessed()).toBe(false)
    expect(witnessed("", "connector-private")).toBe(true)
    cleanup()
    expect(witnessed("", "connector-private")).toBe(false)
  })

  it("a departing feed cannot clear the replacement feed's presence", () => {
    const old = renderHook(() => useChatNotificationPresence(() => scope))
    const replacement = renderHook(() =>
      useChatNotificationPresence(() => ({ ...scope, graphId: "company" }))
    )
    old.cleanup()
    expect(witnessed("company")).toBe(true)
    replacement.cleanup()
    expect(witnessed("company")).toBe(false)
  })
})
