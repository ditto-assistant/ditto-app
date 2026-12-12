import { beforeEach, describe, expect, it } from "vitest"
import {
  noteUnreadableThreadReported,
  resetUnreadableThreadsForTest,
  wasUnreadableThreadReported,
} from "./unreadableThreads"

describe("unreadableThreads", () => {
  beforeEach(() => resetUnreadableThreadsForTest())

  it("remembers a reported chat for a minute", () => {
    noteUnreadableThreadReported("t1", 1_000)
    expect(wasUnreadableThreadReported("t1", 1_000)).toBe(true)
    expect(wasUnreadableThreadReported("t1", 61_000)).toBe(true)
    expect(wasUnreadableThreadReported("t1", 61_001)).toBe(false)
  })

  it("knows nothing about other chats", () => {
    noteUnreadableThreadReported("t1")
    expect(wasUnreadableThreadReported("t2")).toBe(false)
    noteUnreadableThreadReported("")
    expect(wasUnreadableThreadReported("")).toBe(false)
  })
})
