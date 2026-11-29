import { flush } from "solid-js"
import { beforeEach, describe, expect, it } from "vitest"
import {
  activeChatEmote,
  applyChatEmoteEvent,
  beginDraftEmoteRequest,
  defaultMotionForMood,
  invalidateDraftEmote,
  memoryOrbPulseCount,
  notifyMemoryOrbPulse,
  parseChatEmote,
  resetChatEmotes,
} from "./chatEmote"

describe("chatEmote", () => {
  beforeEach(() => {
    resetChatEmotes()
    flush()
  })

  it("parses valid server chat.emote frames and derives default motion", () => {
    const parsed = parseChatEmote({
      mood: "shocked",
      phase: "prompt",
      confidence: 0.92,
    })
    expect(parsed).toEqual({
      mood: "shocked",
      phase: "prompt",
      motion: "hop",
      confidence: 0.92,
    })
    expect(defaultMotionForMood("proud")).toBe("nod")
    expect(defaultMotionForMood("alarm")).toBe("shake")
    expect(defaultMotionForMood("flat")).toBe("lie")
  })

  it("rejects unknown moods and malformed payloads", () => {
    expect(parseChatEmote(null)).toBeNull()
    expect(parseChatEmote({ mood: "unknown_mood" })).toBeNull()
    expect(parseChatEmote({ mood: "" })).toBeNull()
  })

  it("scopes emotes and memory orb pulses per (graphId, sessionId)", () => {
    applyChatEmoteEvent("main", "", {
      mood: "excited",
      phase: "prompt",
      motion: "hop",
    })
    applyChatEmoteEvent("thread-2", "graph-a", {
      mood: "focused",
      phase: "working",
    })
    flush()

    expect(activeChatEmote("", "main")?.mood).toBe("excited")
    expect(activeChatEmote("graph-a", "thread-2")?.mood).toBe("focused")
    expect(activeChatEmote("", "other")).toBeUndefined()

    notifyMemoryOrbPulse("", "main")
    notifyMemoryOrbPulse("", "main")
    flush()
    expect(memoryOrbPulseCount("", "main")).toBe(2)
    expect(memoryOrbPulseCount("graph-a", "thread-2")).toBe(0)
  })

  it("gates phase=draft emotes on active draftSeq and drops stale or cleared responses", () => {
    // Unsolicited draft emote without an active request is ignored.
    expect(
      applyChatEmoteEvent(
        "main",
        "",
        { mood: "sad", phase: "draft" },
        { draftSeq: 1 }
      )
    ).toBeNull()
    flush()
    expect(activeChatEmote("", "main")).toBeUndefined()

    const first = beginDraftEmoteRequest("", "main")
    const second = beginDraftEmoteRequest("", "main")

    // Superseded draftSeq is dropped.
    expect(
      applyChatEmoteEvent(
        "main",
        "",
        { mood: "sad", phase: "draft" },
        { draftSeq: first }
      )
    ).toBeNull()

    // Latest draftSeq is accepted.
    const applied = applyChatEmoteEvent(
      "main",
      "",
      { mood: "stern", phase: "draft", confidence: 0.91 },
      { draftSeq: second }
    )
    expect(applied?.mood).toBe("stern")
    expect(applied?.phase).toBe("draft")
    flush()
    expect(activeChatEmote("", "main")?.mood).toBe("stern")

    // Invalidating clears a draft emote, and subsequent late draft frames drop.
    invalidateDraftEmote("", "main")
    flush()
    expect(activeChatEmote("", "main")).toBeUndefined()
    expect(
      applyChatEmoteEvent(
        "main",
        "",
        { mood: "determined", phase: "draft" },
        { draftSeq: second }
      )
    ).toBeNull()
  })

  it("never lets invalidateDraftEmote clear a real turn emote and lets turn emotes supersede in-flight drafts", () => {
    const seq = beginDraftEmoteRequest("", "main")

    // Turn prompt emote arrives before the in-flight draft emote finishes.
    applyChatEmoteEvent("main", "", { mood: "excited", phase: "prompt" })
    flush()
    expect(activeChatEmote("", "main")?.mood).toBe("excited")

    // Late draft response cannot overwrite the turn emote.
    expect(
      applyChatEmoteEvent(
        "main",
        "",
        { mood: "sad", phase: "draft" },
        { draftSeq: seq }
      )
    ).toBeNull()
    flush()
    expect(activeChatEmote("", "main")?.mood).toBe("excited")

    // invalidateDraftEmote leaves turn emotes untouched.
    invalidateDraftEmote("", "main")
    flush()
    expect(activeChatEmote("", "main")?.mood).toBe("excited")
  })
})
