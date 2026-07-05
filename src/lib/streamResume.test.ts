import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  clearPersistedStreamResume,
  readPersistedStreamResume,
  STREAM_RESUME_STORAGE_KEY,
  writePersistedStreamResume,
} from "./streamResume"

beforeEach(() => {
  sessionStorage.clear()
})

afterEach(() => {
  sessionStorage.clear()
})

describe("streamResume persistence", () => {
  it("round-trips in-flight markers through sessionStorage", () => {
    writePersistedStreamResume([
      { threadID: "main", streamID: "s-1", lastSeq: 4 },
      { threadID: "t-2", streamID: "s-9", lastSeq: 12 },
    ])

    const markers = readPersistedStreamResume()
    expect(markers).toEqual(
      expect.arrayContaining([
        { threadID: "main", streamID: "s-1", lastSeq: 4 },
        { threadID: "t-2", streamID: "s-9", lastSeq: 12 },
      ])
    )
    expect(markers).toHaveLength(2)
  })

  it("collapses to one marker per thread (highest seq wins)", () => {
    writePersistedStreamResume([
      { threadID: "main", streamID: "s-1", lastSeq: 4 },
      { threadID: "main", streamID: "s-1", lastSeq: 7 },
    ])
    expect(readPersistedStreamResume()).toEqual([
      { threadID: "main", streamID: "s-1", lastSeq: 7 },
    ])
  })

  it("removes the key when persisting an empty list", () => {
    writePersistedStreamResume([
      { threadID: "main", streamID: "s-1", lastSeq: 4 },
    ])
    writePersistedStreamResume([])
    expect(sessionStorage.getItem(STREAM_RESUME_STORAGE_KEY)).toBeNull()
    expect(readPersistedStreamResume()).toEqual([])
  })

  it("clearPersistedStreamResume wipes the key", () => {
    writePersistedStreamResume([
      { threadID: "main", streamID: "s-1", lastSeq: 4 },
    ])
    clearPersistedStreamResume()
    expect(readPersistedStreamResume()).toEqual([])
  })

  it("drops on unparseable JSON", () => {
    sessionStorage.setItem(STREAM_RESUME_STORAGE_KEY, "{not json")
    expect(readPersistedStreamResume()).toEqual([])
  })

  it("drops a top-level array (wrong shape)", () => {
    sessionStorage.setItem(STREAM_RESUME_STORAGE_KEY, JSON.stringify([1, 2, 3]))
    expect(readPersistedStreamResume()).toEqual([])
  })

  it("drops entries with a missing/blank streamID or non-positive seq", () => {
    sessionStorage.setItem(
      STREAM_RESUME_STORAGE_KEY,
      JSON.stringify({
        ok: { streamID: "s-1", lastSeq: 3 },
        noStream: { lastSeq: 5 },
        blankStream: { streamID: "", lastSeq: 5 },
        zeroSeq: { streamID: "s-2", lastSeq: 0 },
        negativeSeq: { streamID: "s-3", lastSeq: -1 },
        stringSeq: { streamID: "s-4", lastSeq: "9" },
        notAnObject: 42,
      })
    )
    expect(readPersistedStreamResume()).toEqual([
      { threadID: "ok", streamID: "s-1", lastSeq: 3 },
    ])
  })

  it("drops everything written under a DIFFERENT (older) version key", () => {
    // Simulate a v0 blob left by a prior app version — a bumped key never reads it.
    sessionStorage.setItem(
      "ditto:stream-resume:v0",
      JSON.stringify({ main: { streamID: "s-1", lastSeq: 4 } })
    )
    expect(readPersistedStreamResume()).toEqual([])
  })
})
