import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  activeTemporaryChatID,
  beginTemporaryChatTurn,
  clearTemporaryChats,
  createTemporaryChat,
  finishTemporaryChatTurn,
  formatTemporaryChatTimeLeft,
  hydrateTemporaryChats,
  removeTemporaryChat,
  resetTemporaryChatsForTests,
  sweepExpiredTemporaryChats,
  TEMPORARY_CHAT_TTL_MS,
  temporaryChats,
  updateTemporaryChatOutput,
} from "./temporaryChats"

const UID = "user-a"
const KEY = `ditto:v2-temporary-chats:${UID}`

describe("temporary chats store", () => {
  beforeEach(() => {
    localStorage.clear()
    resetTemporaryChatsForTests()
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    resetTemporaryChatsForTests()
  })

  it("gives every chat a 24h life from creation and makes it active", () => {
    hydrateTemporaryChats(UID)
    const now = 1_000_000
    const chat = createTemporaryChat(now)

    expect(chat.expiresAt - chat.createdAt).toBe(TEMPORARY_CHAT_TTL_MS)
    expect(TEMPORARY_CHAT_TTL_MS).toBe(24 * 60 * 60 * 1000)
    expect(activeTemporaryChatID()).toBe(chat.id)
    expect(temporaryChats()).toHaveLength(1)
  })

  it("titles the chat from its first message and persists the turn", () => {
    hydrateTemporaryChats(UID)
    const chat = createTemporaryChat()
    const messageID = beginTemporaryChatTurn(chat.id, [
      { type: "text", content: "  What did we decide about launch?  " },
    ])
    updateTemporaryChatOutput(chat.id, messageID, (output) => {
      output.push({ type: "text", content: "You picked October." })
    })
    finishTemporaryChatTurn(chat.id, messageID, { status: "done" })

    const stored = JSON.parse(localStorage.getItem(KEY) ?? "[]") as Array<{
      title: string
      messages: Array<{ status: string; output: Array<{ content: string }> }>
    }>
    expect(stored).toHaveLength(1)
    expect(stored[0].title).toBe("What did we decide about launch?")
    expect(stored[0].messages[0].status).toBe("done")
    expect(stored[0].messages[0].output[0].content).toBe("You picked October.")
  })

  // A debounce never settled during a stream (tokens arrive faster than any
  // window), so nothing reached storage until the turn ended. The throttle
  // writes at most 250ms behind the screen.
  it("writes streamed output to storage while the turn is still running", () => {
    hydrateTemporaryChats(UID)
    const chat = createTemporaryChat()
    const messageID = beginTemporaryChatTurn(chat.id, [
      { type: "text", content: "hi" },
    ])
    for (let index = 0; index < 20; index++) {
      updateTemporaryChatOutput(chat.id, messageID, (output) => {
        if (output[0]) output[0].content = `${output[0].content ?? ""}x`
        else output.push({ type: "text", content: "x" })
      })
      vi.advanceTimersByTime(50)
    }
    const stored = JSON.parse(localStorage.getItem(KEY) ?? "[]") as Array<{
      messages: Array<{ output: Array<{ content: string }> }>
    }>
    expect(stored[0].messages[0].output[0].content.length).toBeGreaterThan(0)
  })

  it("marks a turn that was streaming at reload as cut off", () => {
    localStorage.setItem(
      KEY,
      JSON.stringify([
        {
          id: "c1",
          title: "Interrupted",
          createdAt: Date.now(),
          expiresAt: Date.now() + TEMPORARY_CHAT_TTL_MS,
          messages: [
            {
              id: "m1",
              timestamp: Date.now(),
              input: [{ type: "text", content: "hi" }],
              output: [{ type: "text", content: "partial" }],
              status: "streaming",
            },
          ],
        },
      ])
    )
    hydrateTemporaryChats(UID)
    const message = temporaryChats()[0].messages[0]
    expect(message.status).toBe("error")
    expect(message.error).toBe("This reply was cut off.")
  })

  it("drops expired chats on hydrate and on sweep, clearing the active one", () => {
    const now = Date.now()
    localStorage.setItem(
      KEY,
      JSON.stringify([
        {
          id: "old",
          title: "Old",
          createdAt: now - TEMPORARY_CHAT_TTL_MS - 1,
          expiresAt: now - 1,
          messages: [],
        },
        {
          id: "fresh",
          title: "Fresh",
          createdAt: now,
          expiresAt: now + 60_000,
          messages: [],
        },
      ])
    )
    localStorage.setItem(`ditto:v2-temporary-chats:active:${UID}`, "fresh")
    hydrateTemporaryChats(UID)
    expect(temporaryChats().map((chat) => chat.id)).toEqual(["fresh"])
    expect(activeTemporaryChatID()).toBe("fresh")

    expect(sweepExpiredTemporaryChats(now + 120_000)).toBe(true)
    expect(temporaryChats()).toHaveLength(0)
    expect(activeTemporaryChatID()).toBeNull()
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it("scopes chats by user and forgets them on sign-out", () => {
    hydrateTemporaryChats(UID)
    createTemporaryChat()
    expect(temporaryChats()).toHaveLength(1)

    hydrateTemporaryChats("user-b")
    expect(temporaryChats()).toHaveLength(0)

    hydrateTemporaryChats("")
    expect(temporaryChats()).toHaveLength(0)
    expect(activeTemporaryChatID()).toBeNull()

    hydrateTemporaryChats(UID)
    expect(temporaryChats()).toHaveLength(1)
  })

  it("removes one chat or all of them", () => {
    hydrateTemporaryChats(UID)
    const first = createTemporaryChat()
    const second = createTemporaryChat()
    expect(activeTemporaryChatID()).toBe(second.id)

    removeTemporaryChat(second.id)
    expect(activeTemporaryChatID()).toBeNull()
    expect(temporaryChats().map((chat) => chat.id)).toEqual([first.id])

    clearTemporaryChats()
    expect(temporaryChats()).toHaveLength(0)
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it("formats time left coarsely", () => {
    const now = 0
    expect(formatTemporaryChatTimeLeft(30_000, now)).toBe("moments")
    expect(formatTemporaryChatTimeLeft(45 * 60_000, now)).toBe("45m")
    expect(formatTemporaryChatTimeLeft(23.6 * 3_600_000, now)).toBe("24h")
    expect(formatTemporaryChatTimeLeft(2 * 3_600_000, now)).toBe("2h")
  })

  it("flushes throttled streamed output before switching user scope", () => {
    hydrateTemporaryChats(UID)
    const chat = createTemporaryChat()
    const messageID = beginTemporaryChatTurn(chat.id, [
      { type: "text", content: "hi" },
    ])
    updateTemporaryChatOutput(chat.id, messageID, (output) => {
      output.push({ type: "text", content: "buffered partial reply" })
    })

    // Switch accounts before the 250ms persistSoon timer fires.
    hydrateTemporaryChats("user-b")

    const stored = JSON.parse(localStorage.getItem(KEY) ?? "[]") as Array<{
      messages: Array<{ output: Array<{ content: string }> }>
    }>
    expect(stored).toHaveLength(1)
    expect(stored[0].messages[0].output[0].content).toBe(
      "buffered partial reply"
    )
  })

  it("clears stale active storage key when hydrate prunes an expired active chat", () => {
    const now = Date.now()
    const activeKey = `ditto:v2-temporary-chats:active:${UID}`
    localStorage.setItem(
      KEY,
      JSON.stringify([
        {
          id: "expired-active",
          title: "Old",
          createdAt: now - TEMPORARY_CHAT_TTL_MS - 10,
          expiresAt: now - 1,
          messages: [],
        },
      ])
    )
    localStorage.setItem(activeKey, "expired-active")

    hydrateTemporaryChats(UID)

    expect(activeTemporaryChatID()).toBeNull()
    expect(localStorage.getItem(activeKey)).toBeNull()
  })
})
