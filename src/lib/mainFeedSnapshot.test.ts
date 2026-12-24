import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Memory } from "@/api/memories"
import {
  clearAllMainFeedSnapshots,
  clearLegacyHomeSessions,
  clearMainFeedSnapshot,
  readMainFeedSnapshot,
  writeMainFeedSnapshot,
} from "./mainFeedSnapshot"

const apiState = vi.hoisted(() => ({
  baseUrl: "http://localhost:3400",
}))

vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => apiState.baseUrl,
}))

const makeMemory = (id: string, text = "Hello Ditto"): Memory => ({
  id,
  timestamp: new Date(1_700_000_000_000),
  input: [{ type: "text", content: text }],
  output: [{ type: "text", content: `Reply to ${text}` }],
})

describe("mainFeedSnapshot", () => {
  beforeEach(() => {
    apiState.baseUrl = "http://localhost:3400"
    localStorage.clear()
    clearAllMainFeedSnapshots()
    vi.restoreAllMocks()
  })

  it("round-trips a bounded Personal Main head page synchronously", () => {
    const now = 1_700_000_000_000
    writeMainFeedSnapshot(
      "user-1",
      {
        items: [makeMemory("pair-2", "Second"), makeMemory("pair-1", "First")],
        nextCursor: "cursor-1",
      },
      now
    )

    const snapshot = readMainFeedSnapshot("user-1", now + 1000)
    expect(snapshot).not.toBeNull()
    expect(snapshot!.savedAt).toBe(now)
    expect(snapshot!.data.pageParams).toEqual([""])
    expect(snapshot!.data.pages).toHaveLength(1)
    expect(snapshot!.data.pages[0].items.map((m) => m.id)).toEqual([
      "pair-2",
      "pair-1",
    ])
    expect(snapshot!.data.pages[0].nextCursor).toBe("cursor-1")
  })

  it("isolates snapshots by user id and clears a user across all API scopes", () => {
    const now = 1_700_000_000_000
    apiState.baseUrl = "https://staging-api.heyditto.ai"
    writeMainFeedSnapshot(
      "alice",
      { items: [makeMemory("a-staging")], nextCursor: "" },
      now
    )
    writeMainFeedSnapshot(
      "bob",
      { items: [makeMemory("b-staging")], nextCursor: "" },
      now
    )

    // Switch API base before removing alice — both scopes for alice must clear
    // while bob's snapshots remain untouched.
    apiState.baseUrl = "https://api.heyditto.ai"
    writeMainFeedSnapshot(
      "alice",
      { items: [makeMemory("a-prod")], nextCursor: "" },
      now
    )
    writeMainFeedSnapshot(
      "bob",
      { items: [makeMemory("b-prod")], nextCursor: "" },
      now
    )

    clearMainFeedSnapshot("alice")
    expect(readMainFeedSnapshot("alice", now)).toBeNull()
    expect(readMainFeedSnapshot("bob", now)?.data.pages[0].items[0].id).toBe(
      "b-prod"
    )

    apiState.baseUrl = "https://staging-api.heyditto.ai"
    expect(readMainFeedSnapshot("alice", now)).toBeNull()
    expect(readMainFeedSnapshot("bob", now)?.data.pages[0].items[0].id).toBe(
      "b-staging"
    )
  })

  it("excludes temporary/pending optimistic ids and strips inline data URLs", () => {
    const now = 1_700_000_000_000
    const withDataUrl: Memory = {
      id: "pair-1",
      timestamp: new Date(now),
      input: [{ type: "image", content: "data:image/png;base64,AAAA" }],
      output: [{ type: "text", content: "Done" }],
    }
    writeMainFeedSnapshot(
      "user-1",
      {
        items: [
          makeMemory("temp-1"),
          makeMemory("pending-1"),
          makeMemory("sending-2"),
          makeMemory("remote-3"),
          withDataUrl,
        ],
        nextCursor: "cursor-dropped",
      },
      now
    )

    const snapshot = readMainFeedSnapshot("user-1", now)
    expect(snapshot?.data.pages[0].items.map((m) => m.id)).toEqual(["pair-1"])
    expect(snapshot?.data.pages[0].items[0].input?.[0].content).toBe("")
    expect(snapshot?.data.pages[0].nextCursor).toBe("")

    // Repeating the same mixed persisted+optimistic page deduplicates cleanly.
    const originalSetItem = localStorage.setItem
    let secondWrites = 0
    localStorage.setItem = (k: string, v: string) => {
      secondWrites++
      originalSetItem.call(localStorage, k, v)
    }
    try {
      writeMainFeedSnapshot(
        "user-1",
        {
          items: [
            makeMemory("temp-1"),
            makeMemory("pending-1"),
            makeMemory("sending-2"),
            makeMemory("remote-3"),
            withDataUrl,
          ],
          nextCursor: "cursor-dropped",
        },
        now + 1000
      )
    } finally {
      localStorage.setItem = originalSetItem
    }
    expect(secondWrites).toBe(0)
  })

  it("does not return empty data for all-optimistic or empty pages", () => {
    const now = 1_700_000_000_000
    writeMainFeedSnapshot(
      "user-1",
      {
        items: [makeMemory("temp-1"), makeMemory("pending-2")],
        nextCursor: "cursor-1",
      },
      now
    )
    expect(readMainFeedSnapshot("user-1", now)).toBeNull()

    // Even if a stored entry only contains optimistic items, read discards it.
    localStorage.setItem(
      "ditto:main-feed:v1:http-localhost-3400:user-1",
      JSON.stringify({
        version: 1,
        savedAt: now,
        nextCursor: "cursor-1",
        items: [makeMemory("pending-9")],
      })
    )
    expect(readMainFeedSnapshot("user-1", now)).toBeNull()
    expect(
      localStorage.getItem("ditto:main-feed:v1:http-localhost-3400:user-1")
    ).toBeNull()
  })

  it("clears nextCursor when truncating pages with more than 5 items", () => {
    const now = 1_700_000_000_000
    const items = Array.from({ length: 7 }, (_, i) =>
      makeMemory(`pair-${i + 1}`, `Message ${i + 1}`)
    )
    writeMainFeedSnapshot(
      "user-1",
      { items, nextCursor: "cursor-after-7" },
      now
    )

    const snapshot = readMainFeedSnapshot("user-1", now)
    expect(snapshot?.data.pages[0].items.map((m) => m.id)).toEqual([
      "pair-1",
      "pair-2",
      "pair-3",
      "pair-4",
      "pair-5",
    ])
    // Omitted items 6-7 mean nextCursor must be empty so pagination cannot skip them.
    expect(snapshot?.data.pages[0].nextCursor).toBe("")
  })

  it("retries smaller snapshots on quota, deduplicates during cooldown, and upgrades later", () => {
    const now = 1_700_000_000_000
    const page = {
      items: [makeMemory("pair-2", "Second"), makeMemory("pair-1", "First")],
      nextCursor: "cursor-1",
    }
    const originalSetItem = localStorage.setItem
    let attempts = 0
    let rejectTwoItems = true
    localStorage.setItem = (k: string, v: string) => {
      attempts++
      if (rejectTwoItems && v.includes("pair-1")) {
        throw new DOMException("QuotaExceededError", "QuotaExceededError")
      }
      originalSetItem.call(localStorage, k, v)
    }
    try {
      writeMainFeedSnapshot("user-1", page, now)
      expect(attempts).toBe(2)

      // Immediate repeated calls for the same page must not re-serialize or
      // call localStorage.setItem while inside the quota retry cooldown.
      writeMainFeedSnapshot("user-1", page, now + 1_000)
      writeMainFeedSnapshot("user-1", page, now + 30_000)
      expect(attempts).toBe(2)

      // After the cooldown, if quota is still tight, only the full-size probe
      // runs — the already-stored 1-item fallback is not written again.
      writeMainFeedSnapshot("user-1", page, now + 60_000)
      expect(attempts).toBe(3)

      // Once quota pressure clears and cooldown elapses, the writer upgrades
      // to the full snapshot.
      rejectTwoItems = false
      writeMainFeedSnapshot("user-1", page, now + 120_000)
      expect(attempts).toBe(4)

      // Once full snapshot is stored, subsequent identical calls are skipped.
      writeMainFeedSnapshot("user-1", page, now + 240_000)
      expect(attempts).toBe(4)
    } finally {
      localStorage.setItem = originalSetItem
    }

    const upgraded = readMainFeedSnapshot("user-1", now + 120_000)
    expect(upgraded?.data.pages[0].items.map((m) => m.id)).toEqual([
      "pair-2",
      "pair-1",
    ])
    expect(upgraded?.data.pages[0].nextCursor).toBe("cursor-1")
  })

  it("deduplicates repeated oversized (>64 KiB) trimmed writes without retrying", () => {
    const now = 1_700_000_000_000
    const largePage = {
      items: [
        makeMemory("pair-2", "Recent"),
        makeMemory("pair-1", "x".repeat(40 * 1024)),
      ],
      nextCursor: "cursor-1",
    }
    const originalSetItem = localStorage.setItem
    let writes = 0
    localStorage.setItem = (k: string, v: string) => {
      writes++
      originalSetItem.call(localStorage, k, v)
    }
    try {
      writeMainFeedSnapshot("user-1", largePage, now)
      expect(writes).toBe(1)
      // Deterministic size-cap trim never changes for the same page.
      writeMainFeedSnapshot("user-1", largePage, now + 120_000)
      expect(writes).toBe(1)
    } finally {
      localStorage.setItem = originalSetItem
    }
    const snapshot = readMainFeedSnapshot("user-1", now)
    expect(snapshot?.data.pages[0].items.map((m) => m.id)).toEqual(["pair-2"])
    expect(snapshot?.data.pages[0].nextCursor).toBe("")
  })

  it("removes legacy Home session and layout keys during cleanup", () => {
    localStorage.setItem(
      "ditto:home-session:v1:user-1:main",
      JSON.stringify({ question: "private" })
    )
    localStorage.setItem(
      "ditto:home-layout:v1:user-1:main",
      JSON.stringify({ pinned: [{ query: "secret" }] })
    )
    localStorage.setItem("unrelated-key", "keep")

    clearLegacyHomeSessions()

    expect(localStorage.getItem("ditto:home-session:v1:user-1:main")).toBeNull()
    expect(localStorage.getItem("ditto:home-layout:v1:user-1:main")).toBeNull()
    expect(localStorage.getItem("unrelated-key")).toBe("keep")
  })

  it("discards expired snapshots", () => {
    const now = 1_700_000_000_000
    writeMainFeedSnapshot(
      "user-1",
      { items: [makeMemory("pair-1")], nextCursor: "" },
      now
    )
    expect(readMainFeedSnapshot("user-1", now + 25 * 60 * 60 * 1000)).toBeNull()
  })
})
