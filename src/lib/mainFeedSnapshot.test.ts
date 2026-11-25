import { beforeEach, describe, expect, it } from "vitest"
import type { Memory } from "@/api/memories"
import {
  clearAllMainFeedSnapshots,
  clearMainFeedSnapshot,
  readMainFeedSnapshot,
  writeMainFeedSnapshot,
} from "./mainFeedSnapshot"

const makeMemory = (id: string, text = "Hello Ditto"): Memory => ({
  id,
  timestamp: new Date(1_700_000_000_000),
  input: [{ type: "text", content: text }],
  output: [{ type: "text", content: `Reply to ${text}` }],
})

describe("mainFeedSnapshot", () => {
  beforeEach(() => {
    localStorage.clear()
    clearAllMainFeedSnapshots()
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

  it("isolates snapshots by user id and clears on removal", () => {
    const now = 1_700_000_000_000
    writeMainFeedSnapshot(
      "alice",
      { items: [makeMemory("a-1")], nextCursor: "" },
      now
    )
    writeMainFeedSnapshot(
      "bob",
      { items: [makeMemory("b-1")], nextCursor: "" },
      now
    )

    expect(readMainFeedSnapshot("alice", now)?.data.pages[0].items[0].id).toBe(
      "a-1"
    )
    expect(readMainFeedSnapshot("bob", now)?.data.pages[0].items[0].id).toBe(
      "b-1"
    )

    clearMainFeedSnapshot("alice")
    expect(readMainFeedSnapshot("alice", now)).toBeNull()
    expect(readMainFeedSnapshot("bob", now)?.data.pages[0].items[0].id).toBe(
      "b-1"
    )
  })

  it("excludes temporary optimistic ids and strips inline data URLs", () => {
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
          makeMemory("sending-2"),
          makeMemory("remote-3"),
          withDataUrl,
        ],
        nextCursor: "",
      },
      now
    )

    const snapshot = readMainFeedSnapshot("user-1", now)
    expect(snapshot?.data.pages[0].items.map((m) => m.id)).toEqual(["pair-1"])
    expect(snapshot?.data.pages[0].items[0].input?.[0].content).toBe("")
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
