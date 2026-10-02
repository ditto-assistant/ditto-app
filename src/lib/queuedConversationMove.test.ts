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

const at = (minute: number) => Date.UTC(2026, 9, 1, 12, minute)

describe("conversationMoveScope", () => {
  it("is one key per chat per workspace per user, with Main as the chat with no thread", () => {
    expect(conversationMoveScope("u1", "", "thread-1")).toBe("u1::thread-1")
    expect(conversationMoveScope("u1", "space-a", "thread-1")).toBe(
      "u1:space-a:thread-1"
    )
    expect(conversationMoveScope("u1", "", null)).toBe("u1::main")
    expect(conversationMoveScope(undefined, undefined, undefined)).toBe(
      "::main"
    )
  })

  it("tells two accounts' Main apart", () => {
    // The request outlives the feed that made it. After an account switch
    // the same workspace and thread are someone else's chat.
    expect(conversationMoveScope("u1", "", null)).not.toBe(
      conversationMoveScope("u2", "", null)
    )
  })
})

describe("queued conversation move", () => {
  it("holds one request at a time and can be withdrawn", () => {
    expect(queuedConversationMove()).toBeNull()

    queueConversationMove("u1::thread-1", "pending-1", at(10))
    queueConversationMove("u1::thread-2", null, at(20))

    expect(queuedConversationMove()).toEqual({
      scope: "u1::thread-2",
      pairId: null,
      at: at(20),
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
    expect(queuedMoveTarget(messages, "weather-1", at(20))?.id).toBe(
      "weather-1"
    )
  })

  it("is the conversation that began when the request says, for one made without an id", () => {
    expect(queuedMoveTarget(messages, null, at(20))?.id).toBe("hotel-1")
  })

  it("follows a placeholder to the saved pair that replaced it", () => {
    // Pressed on the optimistic row; by the time the reply finished the row
    // carries its saved id, at very nearly the same time.
    expect(queuedMoveTarget(messages, "pending-9", at(20) + 1500)?.id).toBe(
      "hotel-1"
    )
  })

  it("does not move a conversation that started later than the one asked for", () => {
    // The weather conversation was asked for from its placeholder. Before its
    // reply finished another conversation began in the same chat. The newest
    // start is the wrong one.
    expect(queuedMoveTarget(messages, "pending-9", at(10))?.id).toBe(
      "weather-1"
    )
  })

  it("orders a feed restored from the saved cache, whose times are strings", () => {
    const restored = JSON.parse(JSON.stringify(messages)) as Memory[]

    expect(queuedMoveTarget(restored.toReversed(), null, at(20))?.id).toBe(
      "hotel-1"
    )
  })

  it("is nothing in a chat where no conversation was started from Home", () => {
    expect(queuedMoveTarget([pair("trip-1", 0)], null, at(0))).toBeUndefined()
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
