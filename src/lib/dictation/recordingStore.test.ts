import { IDBKeyRange as FakeIDBKeyRange, IDBFactory } from "fake-indexeddb"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  appendChunk,
  createRecording,
  deleteRecording,
  deleteRecordingsForUser,
  getRecording,
  listRecordings,
  LIVE_WINDOW_MS,
  loadRecordingPcm,
  markReleased,
  markStopped,
  MAX_AGE_MS,
  onRecordingsChanged,
  resetRecordingStoreForTests,
} from "./recordingStore"

const T0 = 1_800_000_000_000

/** loadRecordingPcm, asserting storage itself did not fail. */
async function load(id: string, uid: string) {
  const saved = await loadRecordingPcm(id, uid)
  if (saved === "unreadable") throw new Error("storage read failed")
  return saved
}

const pcm = (length: number, value: number) =>
  new Int16Array(length).fill(value)

beforeEach(() => {
  Object.defineProperty(globalThis, "indexedDB", {
    configurable: true,
    writable: true,
    value: new IDBFactory(),
  })
  Object.defineProperty(globalThis, "IDBKeyRange", {
    configurable: true,
    writable: true,
    value: FakeIDBKeyRange,
  })
  resetRecordingStoreForTests()
})

describe("recordingStore", () => {
  it("keeps chunks in capture order with matching counters", async () => {
    const id = await createRecording("uid-a", 16000, T0)
    expect(id).toBeTruthy()
    // Written out of order, as concurrent writes may land.
    expect(await appendChunk(id!, 1, pcm(3, 2), T0 + 1)).toBe(true)
    expect(await appendChunk(id!, 0, pcm(2, 1), T0 + 2)).toBe(true)
    await markStopped(id!)

    const saved = await load(id!, "uid-a")
    expect(saved?.truncated).toBe(false)
    expect(saved?.chunks.map((c) => Array.from(c))).toEqual([
      [1, 1],
      [2, 2, 2],
    ])
    const record = await getRecording(id!)
    expect(record).toMatchObject({
      uid: "uid-a",
      samples: 5,
      chunks: 2,
      state: "stopped",
    })
  })

  it("remembers that a capped copy dropped the end of the recording", async () => {
    const id = await createRecording("uid-a", 16000, T0)
    await appendChunk(id!, 0, pcm(2, 1), T0)
    await markStopped(id!, { truncated: true })
    expect((await load(id!, "uid-a"))?.truncated).toBe(true)
  })

  it("stores a copy, not a view of a buffer the caller keeps writing", async () => {
    const id = await createRecording("uid-a", 16000, T0)
    const buffer = pcm(4, 7)
    await appendChunk(id!, 0, buffer.subarray(1, 3), T0)
    buffer.fill(0)
    expect(Array.from((await load(id!, "uid-a"))!.chunks[0]!)).toEqual([7, 7])
  })

  it("lists only the signed-in account's recordings, newest first", async () => {
    const older = await createRecording("uid-a", 16000, T0)
    await appendChunk(older!, 0, pcm(10, 1), T0)
    const newer = await createRecording("uid-a", 16000, T0 + 1000)
    await appendChunk(newer!, 0, pcm(10, 1), T0 + 1000)
    const other = await createRecording("uid-b", 16000, T0)
    await appendChunk(other!, 0, pcm(10, 1), T0)

    const list = await listRecordings("uid-a", { now: T0 + 60_000 })
    expect(list.recordings.map((r) => r.id)).toEqual([newer, older])
    expect((await listRecordings("", { now: T0 })).recordings).toEqual([])
  })

  it("hides a recording still being written in another tab", async () => {
    const id = await createRecording("uid-a", 16000, T0)
    await appendChunk(id!, 0, pcm(10, 1), T0)
    const early = await listRecordings("uid-a", { now: T0 + 5_000 })
    expect(early.recordings).toEqual([])
    // It says when to look again, so a notice can offer it once quiet.
    expect(early.recheckAt).toBe(T0 + LIVE_WINDOW_MS)
    const later = await listRecordings("uid-a", { now: T0 + 30_000 })
    expect(later.recordings.map((r) => r.id)).toEqual([id])
    expect(later.recheckAt).toBeNull()
  })

  it("never offers back a released recording, even before its delete lands", async () => {
    const id = await createRecording("uid-a", 16000, T0)
    await appendChunk(id!, 0, pcm(10, 1), T0)
    await markStopped(id!)
    markReleased(id!)
    expect(
      (await listRecordings("uid-a", { now: T0 + 60_000 })).recordings
    ).toEqual([])
  })

  it("deletes expired and empty recordings while listing", async () => {
    const expired = await createRecording("uid-a", 16000, T0)
    await appendChunk(expired!, 0, pcm(10, 1), T0)
    const empty = await createRecording("uid-a", 16000, T0)
    const now = T0 + MAX_AGE_MS + 1
    expect((await listRecordings("uid-a", { now })).recordings).toEqual([])
    expect(await getRecording(expired!)).toBeNull()
    expect(await getRecording(empty!)).toBeNull()
    expect(await load(expired!, "uid-a")).toBeNull()
  })

  it("keeps an empty recording that may still be starting, and drops a stopped empty one", async () => {
    const starting = await createRecording("uid-a", 16000, T0)
    const stoppedEmpty = await createRecording("uid-a", 16000, T0)
    await markStopped(stoppedEmpty!)
    const list = await listRecordings("uid-a", { now: T0 + 120_000 })
    expect(list.recordings).toEqual([])
    expect(await getRecording(starting!)).not.toBeNull()
    expect(await getRecording(stoppedEmpty!)).toBeNull()
  })

  it("reports a chunk for a deleted recording as not saved", async () => {
    const id = await createRecording("uid-a", 16000, T0)
    await deleteRecording(id!)
    expect(await appendChunk(id!, 0, pcm(10, 1), T0)).toBe(false)
    expect(await load(id!, "uid-a")).toBeNull()
  })

  it("tells listeners when a recording is stopped or deleted", async () => {
    let changes = 0
    const stop = onRecordingsChanged(() => {
      changes += 1
    })
    const id = await createRecording("uid-a", 16000, T0)
    await markStopped(id!)
    await deleteRecording(id!)
    stop()
    // markStopped, then deleteRecording (release and commit).
    expect(changes).toBeGreaterThanOrEqual(2)
  })

  it("never loads another account's recording", async () => {
    const id = await createRecording("uid-a", 16000, T0)
    await appendChunk(id!, 0, pcm(10, 1), T0)
    expect(await load(id!, "uid-b")).toBeNull()
    expect((await load(id!, "uid-a"))?.chunks).toHaveLength(1)
  })

  it("deleteRecording removes the record and its chunks", async () => {
    const id = await createRecording("uid-a", 16000, T0)
    await appendChunk(id!, 0, pcm(10, 1), T0)
    await deleteRecording(id!)
    expect(await getRecording(id!)).toBeNull()
    expect(await load(id!, "uid-a")).toBeNull()
  })

  it("sign-out removes every copy for that account only", async () => {
    const a = await createRecording("uid-a", 16000, T0)
    await appendChunk(a!, 0, pcm(10, 1), T0)
    const b = await createRecording("uid-b", 16000, T0)
    await appendChunk(b!, 0, pcm(10, 1), T0)
    await deleteRecordingsForUser("uid-a")
    expect(await getRecording(a!)).toBeNull()
    expect((await load(b!, "uid-b"))?.chunks).toHaveLength(1)
  })

  it("a recorder still writing after sign-out cannot recreate that account's audio", async () => {
    const live = await createRecording("uid-a", 16000, T0)
    await appendChunk(live!, 0, pcm(10, 1), T0)
    await deleteRecordingsForUser("uid-a")
    expect(await appendChunk(live!, 1, pcm(10, 1), T0)).toBe(false)
    expect(await createRecording("uid-a", 16000, T0)).toBeNull()
    expect(await getRecording(live!)).toBeNull()
    // Other accounts are unaffected.
    expect(await createRecording("uid-b", 16000, T0)).not.toBeNull()
  })

  it("finishes a released recording's delete if the first one failed", async () => {
    const id = await createRecording("uid-a", 16000, T0)
    await appendChunk(id!, 0, pcm(10, 1), T0)
    await markStopped(id!)
    // Released (hidden), but its delete never ran.
    markReleased(id!)
    await listRecordings("uid-a", { now: T0 + 60_000 })
    expect(await getRecording(id!)).toBeNull()
  })

  describe("with Web Locks", () => {
    const held = new Set<string>()
    beforeEach(() => {
      held.clear()
      Object.defineProperty(globalThis.navigator, "locks", {
        configurable: true,
        value: {
          request: (
            name: string,
            _options: unknown,
            callback: () => Promise<void>
          ) => {
            held.add(name)
            return callback().finally(() => held.delete(name))
          },
          query: async () => ({
            held: [...held].map((name) => ({ name })),
            pending: [],
          }),
        },
      })
    })
    afterEach(() => {
      Reflect.deleteProperty(globalThis.navigator, "locks")
    })

    it("never offers a recording another tab is still capturing, however quiet", async () => {
      const id = await createRecording("uid-a", 16000, T0)
      await appendChunk(id!, 0, pcm(10, 1), T0)
      // Long after the quiet window: a throttled background tab.
      const later = await listRecordings("uid-a", { now: T0 + 600_000 })
      expect(later.recordings).toEqual([])
      expect(later.recheckAt).not.toBeNull()
      await markStopped(id!)
      const stopped = await listRecordings("uid-a", { now: T0 + 600_000 })
      expect(stopped.recordings.map((r) => r.id)).toEqual([id])
    })

    it("uses the quiet window while a lock is not yet held or was refused", async () => {
      // A lock manager that never grants (pending) or refuses the request.
      Object.defineProperty(globalThis.navigator, "locks", {
        configurable: true,
        value: {
          request: () => Promise.reject(new Error("refused")),
          query: async () => ({ held: [], pending: [] }),
        },
      })
      const id = await createRecording("uid-a", 16000, T0)
      await appendChunk(id!, 0, pcm(10, 1), T0)
      // Still being written: hidden, not taken for a crashed tab's copy.
      const early = await listRecordings("uid-a", { now: T0 + 1_000 })
      expect(early.recordings).toEqual([])
      expect(await getRecording(id!)).not.toBeNull()
      // Quiet past the window: offered, as without Web Locks.
      const later = await listRecordings("uid-a", { now: T0 + 30_000 })
      expect(later.recordings.map((r) => r.id)).toEqual([id])
    })

    it("offers a crashed tab's recording at once, without waiting out the window", async () => {
      const id = await createRecording("uid-a", 16000, T0)
      await appendChunk(id!, 0, pcm(10, 1), T0)
      // The tab died: its lock is gone, the record still says "recording".
      held.clear()
      const now = await listRecordings("uid-a", { now: T0 + 1_000 })
      expect(now.recordings.map((r) => r.id)).toEqual([id])
    })

    it("releases live Web Locks on sign-out for the signed-out account only", async () => {
      const idA = await createRecording("uid-a", 16000, T0)
      const idB = await createRecording("uid-b", 16000, T0)
      expect(held.has(`ditto-dictation-recording:${idA}`)).toBe(true)
      expect(held.has(`ditto-dictation-recording:${idB}`)).toBe(true)

      await deleteRecordingsForUser("uid-a")
      await Promise.resolve()
      expect(held.has(`ditto-dictation-recording:${idA}`)).toBe(false)
      expect(held.has(`ditto-dictation-recording:${idB}`)).toBe(true)
    })

    it("does not persist or hold a lock if sign-out races an in-flight createRecording", async () => {
      // Trigger createRecording and sign-out concurrently before createRecording commits.
      const creating = createRecording("uid-a", 16000, T0)
      const signingOut = deleteRecordingsForUser("uid-a")
      const [createdId] = await Promise.all([creating, signingOut])
      if (createdId) {
        expect(await getRecording(createdId)).toBeNull()
        expect(held.has(`ditto-dictation-recording:${createdId}`)).toBe(false)
      }
      expect(
        (await listRecordings("uid-a", { now: T0 + 60_000 })).recordings
      ).toEqual([])
      expect(
        [...held].some((name) => name.startsWith("ditto-dictation-recording:"))
      ).toBe(false)
    })

    it("does not mark a record locked if releaseLiveLock ran before the Web Lock callback", async () => {
      let grantLock!: () => void
      let lockDone: Promise<void> = Promise.resolve()
      Object.defineProperty(globalThis.navigator, "locks", {
        configurable: true,
        value: {
          request: (
            name: string,
            _options: unknown,
            callback: () => Promise<void>
          ) => {
            lockDone = new Promise<void>((resolve) => {
              grantLock = () => {
                held.add(name)
                void callback()
                  .finally(() => held.delete(name))
                  .then(resolve)
              }
            })
            return lockDone
          },
          query: async () => ({
            held: [...held].map((name) => ({ name })),
            pending: [],
          }),
        },
      })

      const id = await createRecording("uid-a", 16000, T0)
      expect(id).toBeTruthy()
      // Release lock via markStopped while IndexedDB is momentarily unavailable
      // (simulating a failed markStopped write while the record remains "recording").
      const savedIdb = globalThis.indexedDB
      Object.defineProperty(globalThis, "indexedDB", {
        configurable: true,
        writable: true,
        value: undefined,
      })
      try {
        await markStopped(id!)
      } finally {
        Object.defineProperty(globalThis, "indexedDB", {
          configurable: true,
          writable: true,
          value: savedIdb,
        })
      }
      // Now the stale lock callback finally fires.
      grantLock()
      await lockDone
      await Promise.resolve()
      const rec = await getRecording(id!)
      expect(rec?.locked).not.toBe(true)
    })

    it("does not hide a stopped recording as live when a Web Lock snapshot raced markStopped", async () => {
      const id = await createRecording("uid-a", 16000, T0)
      await appendChunk(id!, 0, pcm(10, 1), T0)
      // Wait for markLocked to commit.
      await vi.waitFor(async () => {
        expect((await getRecording(id!))?.locked).toBe(true)
      })

      // Intercept navigator.locks.query so it captures the held lock BEFORE
      // markStopped runs, then calls markStopped before returning the snapshot.
      const origLocks = globalThis.navigator.locks
      Object.defineProperty(globalThis.navigator, "locks", {
        configurable: true,
        value: {
          ...origLocks,
          query: async () => {
            const snap = {
              held: [...held].map((name) => ({ name })),
              pending: [],
            }
            await markStopped(id!)
            return snap
          },
        },
      })

      const listed = await listRecordings("uid-a", { now: T0 + 1_000 })
      expect(listed.recordings.map((r) => r.id)).toEqual([id])
      expect(listed.recheckAt).toBeNull()
    })
  })

  it("refuses to append chunks after markReleased is called", async () => {
    const id = await createRecording("uid-a", 16000, T0)
    await appendChunk(id!, 0, pcm(10, 1), T0)
    markReleased(id!)
    expect(await appendChunk(id!, 1, pcm(10, 2), T0 + 1000)).toBe(false)
    expect(
      (await listRecordings("uid-a", { now: T0 + 60_000 })).recordings
    ).toEqual([])
  })

  it("degrades to no-ops without IndexedDB", async () => {
    Object.defineProperty(globalThis, "indexedDB", {
      configurable: true,
      writable: true,
      value: undefined,
    })
    resetRecordingStoreForTests()
    expect(await createRecording("uid-a", 16000, T0)).toBeNull()
    expect(await appendChunk("x", 0, pcm(1, 1))).toBe(false)
    expect((await listRecordings("uid-a")).recordings).toEqual([])
    expect(await load("x", "uid-a")).toBeNull()
  })
})
