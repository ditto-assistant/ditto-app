import { flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import {
  activeChatProgress,
  applyChatProgressEvent,
  beginChatProgressTurn,
  clearChatProgress,
  parseChatProgress,
  resetChatProgress,
} from "./chatProgress"

describe("chatProgress store", () => {
  afterEach(() => {
    resetChatProgress()
    flush()
  })

  it("parses valid payloads, dedupes icons, and caps at 4 icons", () => {
    const parsed = parseChatProgress({
      summary: "Checking Drive and Docs",
      icons: [
        "GoogleDrive",
        "googledocs",
        "googledrive",
        "gmail",
        "slack",
        "github",
      ],
      phase: "tools",
      seq: 2,
    })
    expect(parsed).toEqual({
      summary: "Checking Drive and Docs",
      icons: ["googledrive", "googledocs", "gmail", "slack"],
      phase: "tools",
      seq: 2,
    })
  })

  it("rejects empty or malformed payloads", () => {
    expect(parseChatProgress(null)).toBeNull()
    expect(parseChatProgress({ summary: "   " })).toBeNull()
    expect(parseChatProgress("invalid")).toBeNull()
  })

  it("scopes progress per (graphId, sessionId) and ignores stale seq frames", () => {
    applyChatProgressEvent("thread-a", "kg-1", {
      summary: "Opening the webpage",
      icons: ["computer"],
      phase: "tools",
      seq: 3,
    })
    applyChatProgressEvent("thread-a", "kg-1", {
      summary: "Thinking it through",
      icons: [],
      phase: "thinking",
      seq: 1,
    })
    applyChatProgressEvent("thread-b", "kg-1", {
      summary: "Checking your email",
      icons: ["gmail"],
      phase: "tools",
      seq: 1,
    })

    flush()
    expect(activeChatProgress("thread-a", "kg-1")?.summary).toBe(
      "Opening the webpage"
    )
    expect(activeChatProgress("thread-b", "kg-1")?.summary).toBe(
      "Checking your email"
    )

    // Duplicate seq and unsequenced frames must not overwrite a newer sequenced frame.
    const beforeUpdateId = activeChatProgress("thread-a", "kg-1")?.updateId
    applyChatProgressEvent("thread-a", "kg-1", {
      summary: "Duplicate seq frame",
      icons: ["computer"],
      phase: "tools",
      seq: 3,
    })
    applyChatProgressEvent("thread-a", "kg-1", {
      summary: "Unsequenced frame",
      icons: [],
      phase: "thinking",
    })
    flush()
    expect(activeChatProgress("thread-a", "kg-1")?.summary).toBe(
      "Opening the webpage"
    )
    expect(activeChatProgress("thread-a", "kg-1")?.updateId).toBe(
      beforeUpdateId
    )

    clearChatProgress("thread-a", "kg-1")
    flush()
    expect(activeChatProgress("thread-a", "kg-1")).toBeUndefined()
    expect(activeChatProgress("thread-b", "kg-1")?.summary).toBe(
      "Checking your email"
    )
  })

  it("truncates long summaries by code points without splitting emoji surrogate pairs", () => {
    const raw = `${"a".repeat(79)}🚀extra`
    const parsed = parseChatProgress({ summary: raw })
    expect(parsed?.summary).toBe(`${"a".repeat(79)}🚀`)
    expect(parsed?.summary.endsWith("\uD83D")).toBe(false)
  })

  it("normalizes icon aliases before deduplicating under the 4-icon cap", () => {
    const parsed = parseChatProgress({
      summary: "Checking apps",
      icons: ["google-drive", "google_drive", "googledocs", "gmail", "slack"],
    })
    expect(parsed?.icons).toEqual([
      "googledrive",
      "googledocs",
      "gmail",
      "slack",
    ])
  })

  it("suppresses late progress frames after turn content/completion until a new turn starts", () => {
    beginChatProgressTurn("thread-s", "kg-1")
    applyChatProgressEvent("thread-s", "kg-1", {
      summary: "Checking Drive",
      icons: ["googledrive"],
      seq: 2,
    })
    clearChatProgress("thread-s", "kg-1", { suppressUntilStart: true })
    applyChatProgressEvent("thread-s", "kg-1", {
      summary: "Late duplicate frame",
      icons: ["googledrive"],
      seq: 3,
    })
    flush()
    expect(activeChatProgress("thread-s", "kg-1")).toBeUndefined()

    beginChatProgressTurn("thread-s", "kg-1", "turn-2")
    applyChatProgressEvent(
      "thread-s",
      "kg-1",
      {
        summary: "Next turn thinking",
        icons: [],
        seq: 1,
      },
      "turn-2"
    )
    flush()
    expect(activeChatProgress("thread-s", "kg-1")?.summary).toBe(
      "Next turn thinking"
    )
  })

  it("ignores stale completions/frames from turn A while turn B runs, and accepts turn B even if stream.start was missed", () => {
    beginChatProgressTurn("thread-t", "kg-1", "turn-a")
    applyChatProgressEvent(
      "thread-t",
      "kg-1",
      { summary: "Turn A working", icons: ["gmail"], seq: 5 },
      "turn-a"
    )

    // Turn B starts; a delayed completion or delayed frame from Turn A must not disturb Turn B.
    beginChatProgressTurn("thread-t", "kg-1", "turn-b")
    applyChatProgressEvent(
      "thread-t",
      "kg-1",
      { summary: "Turn A late frame", icons: ["gmail"], seq: 6 },
      "turn-a"
    )
    applyChatProgressEvent(
      "thread-t",
      "kg-1",
      { summary: "Turn B reading docs", icons: ["googledocs"], seq: 1 },
      "turn-b"
    )
    clearChatProgress("thread-t", "kg-1", {
      suppressUntilStart: true,
      turnKey: "turn-a",
    })
    flush()
    expect(activeChatProgress("thread-t", "kg-1")?.summary).toBe(
      "Turn B reading docs"
    )

    // Turn B finishes; Turn C arrives without a delivered stream.start frame and still shows progress.
    clearChatProgress("thread-t", "kg-1", {
      suppressUntilStart: true,
      turnKey: "turn-b",
    })
    applyChatProgressEvent(
      "thread-t",
      "kg-1",
      { summary: "Turn C without start", icons: ["slack"], seq: 1 },
      "turn-c"
    )
    flush()
    expect(activeChatProgress("thread-t", "kg-1")?.summary).toBe(
      "Turn C without start"
    )
  })
})
