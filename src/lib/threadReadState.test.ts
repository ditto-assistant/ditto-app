import { beforeEach, describe, expect, it } from "vitest"
import type { Session } from "@/api/sessions"
import {
  initialThreadReadState,
  isSessionUnread,
  loadThreadReadState,
  markSessionRead,
  persistThreadReadState,
  threadReadStateStorageKey,
} from "./threadReadState"

const session = (id: string, updatedAt: string): Session => ({
  id,
  type: "chat",
  title: id,
  status: "active",
  pinned: false,
  metadata: null,
  createdAt: "2026-09-01T12:00:00Z",
  updatedAt,
})

beforeEach(() => localStorage.clear())

describe("thread read state", () => {
  it("baselines existing chats as read without hiding later activity", () => {
    const existing = session("existing", "2026-09-01T12:00:00Z")
    const state = initialThreadReadState([existing])

    expect(isSessionUnread(state, existing)).toBe(false)
    expect(
      isSessionUnread(state, session("existing", "2026-09-01T12:05:00Z"))
    ).toBe(true)
    expect(
      isSessionUnread(state, session("new-chat", "2026-09-01T12:06:00Z"))
    ).toBe(true)
  })

  it("advances the read frontier monotonically", () => {
    const initial = initialThreadReadState([
      session("chat-1", "2026-09-01T12:00:00Z"),
    ])
    const advanced = markSessionRead(initial, "chat-1", "2026-09-01T12:10:00Z")

    expect(advanced).not.toBe(initial)
    expect(
      isSessionUnread(advanced, session("chat-1", "2026-09-01T12:10:00Z"))
    ).toBe(false)
    expect(markSessionRead(advanced, "chat-1", "2026-09-01T12:05:00Z")).toBe(
      advanced
    )
  })

  it("persists separately for each user and workspace", () => {
    const state = initialThreadReadState([
      session("chat-1", "2026-09-01T12:00:00Z"),
    ])
    persistThreadReadState("user/1", "app 1", state)

    expect(loadThreadReadState("user/1", "app 1")).toEqual(state)
    expect(loadThreadReadState("user/1", "app 2")).toBeNull()
    expect(threadReadStateStorageKey("user/1", "app 1")).not.toContain("user/1")
  })

  it("fails closed to no state for malformed storage", () => {
    localStorage.setItem(
      threadReadStateStorageKey("user-1", ""),
      JSON.stringify({ version: 1, readThrough: [] })
    )
    expect(loadThreadReadState("user-1", "")).toBeNull()
  })
})
