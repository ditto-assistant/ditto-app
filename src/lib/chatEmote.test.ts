import { flush } from "solid-js"
import { beforeEach, describe, expect, it } from "vitest"
import {
  activeChatEmote,
  applyChatEmoteEvent,
  defaultMotionForMood,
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
})
