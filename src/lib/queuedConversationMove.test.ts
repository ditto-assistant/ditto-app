import { flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import type { Memory } from "@/types/memory"
import {
  cancelQueuedConversationMove,
  cancelQueuedConversationMoveIf,
  conversationMoveHeldIn,
  conversationMoveScope,
  queueConversationMove,
  QUEUED_MOVE_WINDOW_MS,
  queuedConversationMove,
  queuedMoveReady,
  queuedMoveTarget,
} from "./queuedConversationMove"

const pair = (id: string, minute: number, start = false): Memory => ({
  id,
  timestamp: new Date(Date.UTC(2026, 9, 1, 12, minute)),
  ...(start ? { metadata: { conversationStart: "home" } } : {}),
})

afterEach(() => {
  cancelQueuedConversationMove()
  flush()
})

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

    queueConversationMove("u1::thread-1", "thread-1", "pending-1", at(10))
    flush()
    queueConversationMove("u1::thread-2", "thread-2", null, at(20))
    flush()

    expect(queuedConversationMove()).toEqual({
      scope: "u1::thread-2",
      threadId: "thread-2",
      pairId: null,
      at: at(20),
    })
    expect(conversationMoveHeldIn("u1::thread-2")).toBe(true)
    expect(conversationMoveHeldIn("u1::thread-1")).toBe(false)
    cancelQueuedConversationMove()
    flush()
    expect(queuedConversationMove()).toBeNull()
  })

  it("is withdrawn conditionally only when it is the request asked about", () => {
    queueConversationMove("u1::thread-1", "thread-1", "weather-1", at(10))
    flush()

    cancelQueuedConversationMoveIf((queued) => queued.pairId === "hotel-1")
    flush()
    expect(queuedConversationMove()?.pairId).toBe("weather-1")

    cancelQueuedConversationMoveIf((queued) => queued.pairId === "weather-1")
    flush()
    expect(queuedConversationMove()).toBeNull()
  })
})

describe("queuedMoveTarget", () => {
  it("prefers the saved pair when it shares a time with its placeholder, in either order", () => {
    const placeholder = pair("remote-turn-1", 20, true)
    const saved = pair("hotel-1", 20, true)

    expect(queuedMoveTarget([saved, placeholder], null, at(20))?.id).toBe(
      "hotel-1"
    )
    expect(queuedMoveTarget([placeholder, saved], null, at(20))?.id).toBe(
      "hotel-1"
    )
  })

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

  it("is nothing when the saved pair it names is not loaded", () => {
    // The named conversation was moved, deleted or scrolled out of the feed.
    // The one nearest in time is a different conversation.
    expect(queuedMoveTarget(messages, "weather-9", at(10))).toBeUndefined()
    expect(queuedMoveTarget(messages, "weather-9", at(20))).toBeUndefined()
  })

  it("follows a placeholder only to a conversation that began within the window", () => {
    const remote = "remote-turn-7"
    expect(
      queuedMoveTarget(messages, remote, at(20) + QUEUED_MOVE_WINDOW_MS)?.id
    ).toBe("hotel-1")
    expect(
      queuedMoveTarget(messages, remote, at(21) + QUEUED_MOVE_WINDOW_MS)
    ).toBeUndefined()
  })

  it("is nothing for a request without an id when no conversation began near its time", () => {
    // The message it was asked for never arrived. A conversation from much
    // earlier in the chat is not the one asked about.
    expect(
      queuedMoveTarget(messages, null, at(20) + QUEUED_MOVE_WINDOW_MS + 1)
    ).toBeUndefined()
    expect(
      queuedMoveTarget(messages, null, at(10) - QUEUED_MOVE_WINDOW_MS - 1)
    ).toBeUndefined()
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
