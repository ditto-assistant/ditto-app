import { afterEach, describe, expect, it } from "vitest"
import type { Memory } from "@/types/memory"
import {
  cancelQueuedConversationMove,
  conversationMoveScope,
  queueConversationMove,
  queuedConversationMove,
  queuedMoveReady,
  queuedMoveTarget,
} from "./queuedConversationMove"

const pair = (id: string, minute: number, start = false): Memory => ({
  id,
  timestamp: new Date(Date.UTC(2026, 9, 1, 12, minute)),
  ...(start ? { metadata: { conversationStart: "home" } } : {}),
})

afterEach(cancelQueuedConversationMove)

describe("conversationMoveScope", () => {
  it("is one key per chat per workspace, with Main as the chat with no thread", () => {
    expect(conversationMoveScope("", "thread-1")).toBe(":thread-1")
    expect(conversationMoveScope("space-a", "thread-1")).toBe(
      "space-a:thread-1"
    )
    expect(conversationMoveScope("", null)).toBe(":main")
    expect(conversationMoveScope(undefined, undefined)).toBe(":main")
  })
})

describe("queued conversation move", () => {
  it("holds one request at a time and can be withdrawn", () => {
    expect(queuedConversationMove()).toBeNull()

    queueConversationMove(":thread-1", "pending-1")
    queueConversationMove(":thread-2")

    expect(queuedConversationMove()).toEqual({
      scope: ":thread-2",
      pairId: null,
    })
    cancelQueuedConversationMove()
    expect(queuedConversationMove()).toBeNull()
  })
})

describe("queuedMoveTarget", () => {
  const messages = [
    pair("trip-1", 0),
    pair("weather-1", 10, true),
    pair("weather-2", 11),
    pair("hotel-1", 20, true),
    pair("hotel-2", 21),
  ]

  it("is the pair the request names when that pair is loaded", () => {
    expect(queuedMoveTarget(messages, "weather-1")?.id).toBe("weather-1")
  })

  it("is the newest conversation start for a request made without an id", () => {
    expect(queuedMoveTarget(messages, null)?.id).toBe("hotel-1")
  })

  it("follows a placeholder to the saved pair that replaced it", () => {
    // Pressed on the optimistic row; by the time the reply finished the row
    // carries its saved id.
    expect(queuedMoveTarget(messages, "pending-9")?.id).toBe("hotel-1")
  })

  it("orders a feed restored from the saved cache, whose times are strings", () => {
    const restored = JSON.parse(JSON.stringify(messages)) as Memory[]

    expect(queuedMoveTarget(restored.toReversed(), null)?.id).toBe("hotel-1")
  })

  it("is nothing in a chat where no conversation was started from Home", () => {
    expect(queuedMoveTarget([pair("trip-1", 0)], null)).toBeUndefined()
  })
})

describe("queuedMoveReady", () => {
  it("waits while the reply is being written", () => {
    expect(queuedMoveReady(pair("weather-1", 10, true), true)).toBe(false)
  })

  it("waits while the conversation's first pair is not saved yet", () => {
    expect(queuedMoveReady(pair("pending-1", 10, true), false)).toBe(false)
    expect(queuedMoveReady(pair("remote-turn-1", 10, true), false)).toBe(false)
  })

  it("is ready once the reply has finished and the pair is saved", () => {
    expect(queuedMoveReady(pair("weather-1", 10, true), false)).toBe(true)
  })

  it("is never ready with nothing to move", () => {
    expect(queuedMoveReady(undefined, false)).toBe(false)
  })
})
