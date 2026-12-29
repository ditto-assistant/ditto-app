import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  removeExpiredTemporaryChats,
  startTemporaryChatCleanup,
  TEMPORARY_CHATS_STORAGE_PREFIX,
} from "./temporaryChatExpiry"
import {
  createTemporaryChat,
  hydrateTemporaryChats,
  TEMPORARY_CHAT_TTL_MS,
} from "./temporaryChats"

const NOW = Date.UTC(2026, 11, 29, 12)
const key = (uid: string) => TEMPORARY_CHATS_STORAGE_PREFIX + uid
const chat = (id: string, expiresAt: number) => ({
  id,
  title: id,
  createdAt: expiresAt - TEMPORARY_CHAT_TTL_MS,
  expiresAt,
  messages: [],
})
const stored = (uid: string) =>
  (JSON.parse(localStorage.getItem(key(uid)) ?? "[]") as { id: string }[]).map(
    ({ id }) => id
  )

describe("expired temporary chats", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW })
    localStorage.clear()
  })
  afterEach(() => {
    hydrateTemporaryChats("")
    flush()
    vi.useRealTimers()
  })

  it("go when the app starts, for every account on this device", () => {
    localStorage.setItem(
      key("ana"),
      JSON.stringify([chat("fresh", NOW + 1), chat("old", NOW)])
    )
    localStorage.setItem(key("ben"), JSON.stringify([chat("old", NOW - 1)]))
    localStorage.setItem(key("active:ana"), "fresh")
    localStorage.setItem("something-else", "stays")

    removeExpiredTemporaryChats()

    expect(stored("ana")).toEqual(["fresh"])
    expect(localStorage.getItem(key("ben"))).toBeNull()
    expect(localStorage.getItem(key("active:ana"))).toBe("fresh")
    expect(localStorage.getItem("something-else")).toBe("stays")
  })

  it("go while the app stays open, without opening Temporary Chats", () => {
    localStorage.setItem(
      key("ana"),
      JSON.stringify([chat("soon", NOW + 60_000)])
    )
    startTemporaryChatCleanup()
    expect(stored("ana")).toEqual(["soon"])
    vi.advanceTimersByTime(10 * 60 * 1000)
    expect(localStorage.getItem(key("ana"))).toBeNull()
  })

  it("go when somebody comes back to the open app", () => {
    startTemporaryChatCleanup()
    localStorage.setItem(key("ana"), JSON.stringify([chat("old", NOW)]))
    document.dispatchEvent(new Event("visibilitychange"))
    expect(localStorage.getItem(key("ana"))).toBeNull()
  })

  it("are found where the chat store keeps them", () => {
    hydrateTemporaryChats("ana")
    createTemporaryChat(NOW)
    flush()
    expect(stored("ana")).toHaveLength(1)
    removeExpiredTemporaryChats(NOW + TEMPORARY_CHAT_TTL_MS)
    expect(localStorage.getItem(key("ana"))).toBeNull()
  })
})
