import { flush } from "solid-js"
import { afterEach, describe, expect, it } from "vitest"
import {
  activeChatProgress,
  applyChatProgressEvent,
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
})
