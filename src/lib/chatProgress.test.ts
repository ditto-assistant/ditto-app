import { flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  activeChatProgress,
  applyChatProgressEvent,
  beginChatProgressTurn,
  clearChatProgress,
  initialAppConnectedProgress,
  isChatProgressSuppressed,
  parseChatProgress,
  pauseChatProgressForContent,
  resetChatProgress,
  STALE_PROGRESS_LOCK_MS,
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

  it("unifies SSE clientMessageID, WS streamID/turnID, and queue rows without streamID for one turn", () => {
    // Interactive SSE starts turn with clientMessageID.
    beginChatProgressTurn("thread-u", "kg-1", "cmid-1")
    applyChatProgressEvent(
      "thread-u",
      "kg-1",
      { summary: "Starting search", icons: ["gmail"], seq: 1 },
      "cmid-1"
    )

    // WS stream.start arrives carrying streamID + turnID + clientMessageID:
    // merges aliases without wiping live progress.
    beginChatProgressTurn("thread-u", "kg-1", ["stream-1", "turn-1", "cmid-1"])
    flush()
    expect(activeChatProgress("thread-u", "kg-1")?.summary).toBe(
      "Starting search"
    )

    // Both SSE (clientMessageID) and WS ([streamID, turnID]) progress frames update the turn.
    applyChatProgressEvent(
      "thread-u",
      "kg-1",
      { summary: "Reading email", icons: ["gmail"], seq: 2 },
      ["stream-1", "turn-1", "cmid-1"]
    )
    applyChatProgressEvent(
      "thread-u",
      "kg-1",
      { summary: "Drafting reply", icons: ["gmail"], seq: 3 },
      "cmid-1"
    )
    flush()
    expect(activeChatProgress("thread-u", "kg-1")?.summary).toBe(
      "Drafting reply"
    )

    // Durable queue completion row lacks streamID, carrying only turnID + clientMessageID:
    // clears progress AND blocks late frames on every alias (streamID, turnID, clientMessageID).
    clearChatProgress("thread-u", "kg-1", {
      suppressUntilStart: true,
      turnKey: ["turn-1", "cmid-1"],
    })
    applyChatProgressEvent(
      "thread-u",
      "kg-1",
      { summary: "Late WS frame after completion", icons: ["gmail"], seq: 4 },
      "stream-1"
    )
    flush()
    expect(activeChatProgress("thread-u", "kg-1")).toBeUndefined()
  })

  it("suppresses late turnless frames after an active keyed clear without suppressing a different active turn", () => {
    beginChatProgressTurn("thread-k", "kg-1", "turn-1")
    applyChatProgressEvent(
      "thread-k",
      "kg-1",
      { summary: "Working on Turn 1", icons: ["gmail"], seq: 1 },
      "turn-1"
    )
    clearChatProgress("thread-k", "kg-1", {
      suppressUntilStart: true,
      turnKey: "turn-1",
    })
    // A late turnless frame after clearing the active turn must be rejected.
    applyChatProgressEvent("thread-k", "kg-1", {
      summary: "Late turnless frame",
      icons: ["gmail"],
      seq: 2,
    })
    flush()
    expect(activeChatProgress("thread-k", "kg-1")).toBeUndefined()

    // Start Turn 2; a stale completion for Turn 1 must NOT suppress Turn 2 or turnless updates on Turn 2.
    beginChatProgressTurn("thread-k", "kg-1", "turn-2")
    clearChatProgress("thread-k", "kg-1", {
      suppressUntilStart: true,
      turnKey: "turn-1",
    })
    applyChatProgressEvent("thread-k", "kg-1", {
      summary: "Turn 2 turnless progress",
      icons: ["slack"],
      seq: 1,
    })
    flush()
    expect(activeChatProgress("thread-k", "kg-1")?.summary).toBe(
      "Turn 2 turnless progress"
    )
  })

  it("releases a lost-terminal turn lock after the stale interval so a subsequent turn can claim and clear", () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date("2026-11-24T12:00:00Z"))
      beginChatProgressTurn("thread-stale", "kg-1", "turn-a")
      applyChatProgressEvent(
        "thread-stale",
        "kg-1",
        { summary: "Turn A stuck", icons: ["computer"], seq: 5 },
        "turn-a"
      )

      // While Turn A is fresh, Turn B (whose stream.start was missed) is rejected.
      vi.advanceTimersByTime(STALE_PROGRESS_LOCK_MS - 1_000)
      applyChatProgressEvent(
        "thread-stale",
        "kg-1",
        { summary: "Turn B too early", icons: ["gmail"], seq: 1 },
        "turn-b"
      )
      flush()
      expect(activeChatProgress("thread-stale", "kg-1")?.summary).toBe(
        "Turn A stuck"
      )

      // Once Turn A exceeds STALE_PROGRESS_LOCK_MS, Turn B claims the scope cleanly and its clear works.
      vi.advanceTimersByTime(1_001)
      applyChatProgressEvent(
        "thread-stale",
        "kg-1",
        { summary: "Turn B takes over", icons: ["gmail"], seq: 1 },
        "turn-b"
      )
      flush()
      expect(activeChatProgress("thread-stale", "kg-1")?.summary).toBe(
        "Turn B takes over"
      )

      clearChatProgress("thread-stale", "kg-1", {
        suppressUntilStart: true,
        turnKey: "turn-b",
      })
      flush()
      expect(activeChatProgress("thread-stale", "kg-1")).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it("accepts a live-turn frame carrying an active alias alongside a terminated alias without re-admitting terminated-only frames", () => {
    beginChatProgressTurn("thread-mix", "kg-1", "old-alias")
    clearChatProgress("thread-mix", "kg-1", {
      suppressUntilStart: true,
      turnKey: "old-alias",
    })

    beginChatProgressTurn("thread-mix", "kg-1", "live-turn")
    applyChatProgressEvent(
      "thread-mix",
      "kg-1",
      { summary: "Live turn running", icons: ["gmail"], seq: 1 },
      ["old-alias", "live-turn"]
    )
    flush()
    expect(activeChatProgress("thread-mix", "kg-1")?.summary).toBe(
      "Live turn running"
    )

    // Terminated-only frames (including newly paired unattached aliases) stay rejected.
    clearChatProgress("thread-mix", "kg-1", {
      suppressUntilStart: true,
      turnKey: "live-turn",
    })
    applyChatProgressEvent(
      "thread-mix",
      "kg-1",
      { summary: "Late frame for cleared turn", icons: ["gmail"], seq: 2 },
      ["late-stream-id", "live-turn"]
    )
    flush()
    expect(activeChatProgress("thread-mix", "kg-1")).toBeUndefined()
  })

  it("pauses progress on visible pre-tool content, rejects stale/unsequenced frames, and resumes on newer tool seq", () => {
    beginChatProgressTurn("thread-multi", "kg-1", ["stream-1", "turn-1"])
    applyChatProgressEvent(
      "thread-multi",
      "kg-1",
      { summary: "Thinking it through", icons: [], phase: "thinking", seq: 1 },
      ["stream-1", "turn-1"]
    )
    flush()
    expect(activeChatProgress("thread-multi", "kg-1")?.summary).toBe(
      "Thinking it through"
    )

    // Pre-tool visible narration pauses live progress without terminating the turn.
    pauseChatProgressForContent("thread-multi", "kg-1", ["stream-1", "turn-1"])
    flush()
    expect(activeChatProgress("thread-multi", "kg-1")).toBeUndefined()

    // Delayed seq <= 1, unsequenced, and newer non-tool phases stay suppressed while paused.
    applyChatProgressEvent(
      "thread-multi",
      "kg-1",
      { summary: "Stale seq 1", icons: [], phase: "thinking", seq: 1 },
      ["stream-1", "turn-1"]
    )
    applyChatProgressEvent(
      "thread-multi",
      "kg-1",
      { summary: "Unsequenced stale", icons: [], phase: "thinking" },
      ["stream-1", "turn-1"]
    )
    applyChatProgressEvent(
      "thread-multi",
      "kg-1",
      {
        summary: "Putting it together",
        icons: [],
        phase: "writing",
        seq: 2,
      },
      ["stream-1", "turn-1"]
    )
    flush()
    expect(activeChatProgress("thread-multi", "kg-1")).toBeUndefined()

    // Newer tool progress (seq 3 > 1) resumes cleanly with resumedAfterContent=true,
    // and a post-tool writing update can then follow until final text streams.
    applyChatProgressEvent(
      "thread-multi",
      "kg-1",
      {
        summary: "Opening the webpage",
        icons: ["computer"],
        phase: "tools",
        seq: 3,
      },
      ["stream-1", "turn-1"]
    )
    flush()
    const resumed = activeChatProgress("thread-multi", "kg-1")
    expect(resumed?.summary).toBe("Opening the webpage")
    expect(resumed?.icons).toEqual(["computer"])
    expect(resumed?.resumedAfterContent).toBe(true)

    applyChatProgressEvent(
      "thread-multi",
      "kg-1",
      {
        summary: "Putting it together",
        icons: ["computer"],
        phase: "writing",
        seq: 4,
      },
      ["stream-1", "turn-1"]
    )
    flush()
    expect(activeChatProgress("thread-multi", "kg-1")?.summary).toBe(
      "Putting it together"
    )
    expect(
      activeChatProgress("thread-multi", "kg-1")?.resumedAfterContent
    ).toBe(true)

    // Final answer text pauses again (blocking further writing frames); terminal clear permanently suppresses all seqs.
    pauseChatProgressForContent("thread-multi", "kg-1", ["stream-1", "turn-1"])
    applyChatProgressEvent(
      "thread-multi",
      "kg-1",
      {
        summary: "Late writing frame",
        icons: ["computer"],
        phase: "writing",
        seq: 5,
      },
      ["stream-1", "turn-1"]
    )
    flush()
    expect(activeChatProgress("thread-multi", "kg-1")).toBeUndefined()

    clearChatProgress("thread-multi", "kg-1", {
      suppressUntilStart: true,
      turnKey: ["stream-1", "turn-1"],
    })
    applyChatProgressEvent(
      "thread-multi",
      "kg-1",
      {
        summary: "Post-done frame",
        icons: ["computer"],
        phase: "tools",
        seq: 6,
      },
      ["stream-1", "turn-1"]
    )
    flush()
    expect(activeChatProgress("thread-multi", "kg-1")).toBeUndefined()
  })

  it("parses optional detail, step, and total fields with safe clamping", () => {
    expect(
      parseChatProgress({
        summary: "Scanning your last 60 days of mail",
        icons: ["gmail"],
        phase: "tools",
        seq: 2,
        detail: "  Looking for requests and deadlines  \nignored",
        step: 2,
        total: 4,
      })
    ).toEqual({
      summary: "Scanning your last 60 days of mail",
      icons: ["gmail"],
      phase: "tools",
      seq: 2,
      detail: "Looking for requests and deadlines ignored",
      step: 2,
      total: 4,
    })

    // Step > total clamps cleanly; half-specified step/total is omitted.
    expect(
      parseChatProgress({
        summary: "Almost done",
        icons: ["gmail"],
        step: 9,
        total: 4,
      })
    ).toMatchObject({ step: 4, total: 4 })

    const partial = parseChatProgress({
      summary: "No total",
      icons: [],
      step: 2,
    })
    expect(partial?.step).toBeUndefined()
    expect(partial?.total).toBeUndefined()
  })

  it("returns indeterminate fallback progress only for Gmail app-connected turns", () => {
    const t = ((m: { message?: string } | string) =>
      typeof m === "string" ? m : (m.message ?? "")) as never
    const fallback = initialAppConnectedProgress(
      "Connected Gmail · alice@example.com",
      t
    )
    expect(fallback).toMatchObject({
      summary: "Connecting to your Gmail inbox",
      icons: ["gmail"],
      detail: "Looking for requests and deadlines",
    })
    expect(fallback?.step).toBeUndefined()
    expect(fallback?.total).toBeUndefined()
    expect(
      initialAppConnectedProgress("Connected Google Calendar · alice@x.com", t)
    ).toBeUndefined()
    expect(initialAppConnectedProgress(null, t)).toBeUndefined()
  })

  it("tracks suppression separately from pre-first-frame absence", () => {
    expect(isChatProgressSuppressed("main", "")).toBe(false)
    beginChatProgressTurn("main", "", ["s1", "t1"])
    expect(isChatProgressSuppressed("main", "")).toBe(false)

    applyChatProgressEvent(
      "main",
      "",
      { summary: "Scanning inbox", icons: ["gmail"], phase: "tools", seq: 1 },
      ["s1", "t1"]
    )
    pauseChatProgressForContent("main", "", ["s1", "t1"])
    flush()
    expect(activeChatProgress("main", "")).toBeUndefined()
    expect(isChatProgressSuppressed("main", "")).toBe(true)

    // Starting a new turn lifts suppression.
    beginChatProgressTurn("main", "", ["s2", "t2"])
    flush()
    expect(isChatProgressSuppressed("main", "")).toBe(false)

    // Terminal completion with suppressUntilStart suppresses fallback too.
    clearChatProgress("main", "", {
      suppressUntilStart: true,
      turnKey: ["s2", "t2"],
    })
    flush()
    expect(isChatProgressSuppressed("main", "")).toBe(true)

    // A plain clear (without suppressUntilStart) after progress or pause also
    // keeps fallback suppressed until a new turn starts.
    beginChatProgressTurn("main", "", ["s3", "t3"])
    applyChatProgressEvent(
      "main",
      "",
      { summary: "Scanning inbox", icons: ["gmail"], phase: "tools", seq: 1 },
      ["s3", "t3"]
    )
    pauseChatProgressForContent("main", "", ["s3", "t3"])
    // Overlapping alias merge for the same paused turn must not lift suppression.
    beginChatProgressTurn("main", "", ["s3", "t3", "c3"])
    flush()
    expect(isChatProgressSuppressed("main", "")).toBe(true)

    // Non-suppressing clear after content pause must also keep suppression active.
    clearChatProgress("main", "", { suppressUntilStart: false })
    flush()
    expect(isChatProgressSuppressed("main", "")).toBe(true)

    // Plain clear (without suppressUntilStart) on a fresh turn also suppresses fallback.
    beginChatProgressTurn("main", "", ["s4", "t4"])
    clearChatProgress("main", "")
    flush()
    expect(isChatProgressSuppressed("main", "")).toBe(true)
  })

  it("does not let a missed-start turn evict a freshly started or freshly content-paused active turn before STALE_PROGRESS_LOCK_MS", () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date("2026-12-29T12:00:00Z"))

      // Case 1: freshly started turn with no progress frame yet
      beginChatProgressTurn("thread-fresh", "kg-1", "turn-a")
      applyChatProgressEvent(
        "thread-fresh",
        "kg-1",
        { summary: "Foreign turn frame", icons: ["gmail"], seq: 1 },
        "turn-b"
      )
      flush()
      expect(activeChatProgress("thread-fresh", "kg-1")).toBeUndefined()

      // Turn A must still be active (not terminated) when its own first frame arrives.
      applyChatProgressEvent(
        "thread-fresh",
        "kg-1",
        { summary: "Turn A started", icons: ["gmail"], seq: 1 },
        "turn-a"
      )
      flush()
      expect(activeChatProgress("thread-fresh", "kg-1")?.summary).toBe(
        "Turn A started"
      )

      // Case 2: freshly content-paused active turn must not be evicted before STALE_PROGRESS_LOCK_MS.
      pauseChatProgressForContent("thread-fresh", "kg-1", "turn-a")
      vi.advanceTimersByTime(STALE_PROGRESS_LOCK_MS - 1_000)
      applyChatProgressEvent(
        "thread-fresh",
        "kg-1",
        { summary: "Foreign turn during text", icons: ["slack"], seq: 1 },
        "turn-c"
      )
      flush()
      expect(activeChatProgress("thread-fresh", "kg-1")).toBeUndefined()

      // Once STALE_PROGRESS_LOCK_MS elapses after the pause, a newer turn can recover the scope.
      vi.advanceTimersByTime(1_001)
      applyChatProgressEvent(
        "thread-fresh",
        "kg-1",
        { summary: "Turn C after stale pause", icons: ["slack"], seq: 1 },
        "turn-c"
      )
      flush()
      expect(activeChatProgress("thread-fresh", "kg-1")?.summary).toBe(
        "Turn C after stale pause"
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it("protects a turn that claimed a scope after an older turnless frame for STALE_PROGRESS_LOCK_MS", () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date("2026-12-29T12:00:00Z"))
      applyChatProgressEvent("thread-turnless-claim", "kg-1", {
        summary: "Turnless frame",
        icons: [],
        seq: 1,
      })

      vi.advanceTimersByTime(STALE_PROGRESS_LOCK_MS / 2)
      applyChatProgressEvent(
        "thread-turnless-claim",
        "kg-1",
        { summary: "Turn A claims scope", icons: ["gmail"], seq: 1 },
        "turn-a"
      )

      // Even after the old turnless frame's timestamp ages past STALE_PROGRESS_LOCK_MS,
      // Turn A itself claimed the scope recently and must not be evicted yet.
      vi.advanceTimersByTime(STALE_PROGRESS_LOCK_MS / 2 + 100)
      applyChatProgressEvent(
        "thread-turnless-claim",
        "kg-1",
        { summary: "Turn B premature takeover", icons: ["slack"], seq: 2 },
        "turn-b"
      )
      flush()
      expect(activeChatProgress("thread-turnless-claim", "kg-1")?.summary).toBe(
        "Turnless frame"
      )
    } finally {
      vi.useRealTimers()
    }
  })
})
