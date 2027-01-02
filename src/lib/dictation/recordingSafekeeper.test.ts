import { describe, expect, it, vi } from "vitest"
import {
  RecordingSafekeeper,
  SAFEKEEP_CHUNK_SAMPLES,
  SAFEKEEP_MAX_SAMPLES,
  type SafekeeperDeps,
} from "./recordingSafekeeper"

vi.mock("@/api/dictationSessions", () => ({
  createDictationSession: vi.fn(),
  uploadDictationChunk: vi.fn(),
  deleteDictationSession: vi.fn(),
}))

const N = SAFEKEEP_CHUNK_SAMPLES

function fakeDeps(overrides: Partial<SafekeeperDeps> = {}) {
  const local: { seq: number; length: number; first: number }[] = []
  const uploaded: { seq: number; length: number }[] = []
  const calls = { stopped: 0, deletedLocal: 0, released: 0, deletedSession: 0 }
  const deps: SafekeeperDeps = {
    store: {
      createRecording: vi.fn(async () => "local-1"),
      appendChunk: vi.fn(async (_id: string, seq: number, pcm: Int16Array) => {
        local.push({ seq, length: pcm.length, first: pcm[0] ?? 0 })
        return true
      }),
      markStopped: vi.fn(async () => {
        calls.stopped += 1
      }),
      deleteRecording: vi.fn(async () => {
        calls.deletedLocal += 1
      }),
      markReleased: vi.fn(() => {
        calls.released += 1
      }),
    },
    createSession: vi.fn(async () => ({ ok: { sessionId: "sess-1" } })),
    uploadChunk: vi.fn(async (_id: string, seq: number, pcm: Int16Array) => {
      uploaded.push({ seq, length: pcm.length })
      return { ok: true as const }
    }),
    deleteSession: vi.fn(async () => {
      calls.deletedSession += 1
    }),
    sleep: vi.fn(async () => {}),
    ...overrides,
  }
  return { deps, local, uploaded, calls }
}

const frames = (total: number, frame: number, valueAt = (i: number) => i) => {
  const out: Int16Array[] = []
  for (let start = 0; start < total; start += frame) {
    const len = Math.min(frame, total - start)
    out.push(Int16Array.from({ length: len }, (_, k) => valueAt(start + k)))
  }
  return out
}

describe("RecordingSafekeeper", () => {
  it("cuts odd-sized frames into fixed chunks and writes the tail on finish", async () => {
    const { deps, local, uploaded, calls } = fakeDeps()
    const keeper = RecordingSafekeeper.begin({ uid: "u", upload: true, deps })
    // 2.5 chunks in 683-sample frames, values = sample index mod 2^15.
    for (const f of frames(N * 2 + N / 2, 683, (i) => i % 32768)) {
      keeper.push(f)
    }
    await keeper.finish()
    expect(local.map((c) => [c.seq, c.length])).toEqual([
      [0, N],
      [1, N],
      [2, N / 2],
    ])
    // Chunk boundaries fall on exact sample positions.
    expect(local[1]?.first).toBe(N % 32768)
    expect(calls.stopped).toBe(1)
    const session = await keeper.uploadedSession(1000)
    expect(session).toEqual({ sessionId: "sess-1", chunkCount: 3 })
    expect(uploaded.map((c) => c.seq)).toEqual([0, 1, 2])
  })

  it("keeps a device copy without uploading when the flag is off", async () => {
    const { deps, local } = fakeDeps()
    const keeper = RecordingSafekeeper.begin({ uid: "u", upload: false, deps })
    keeper.push(new Int16Array(N))
    await keeper.finish()
    expect(local).toHaveLength(1)
    expect(deps.createSession).not.toHaveBeenCalled()
    expect(deps.uploadChunk).not.toHaveBeenCalled()
    expect(await keeper.uploadedSession(10)).toBeNull()
  })

  it("retries a failed chunk upload before giving up on the server copy", async () => {
    let failures = 2
    const { deps } = fakeDeps({
      uploadChunk: vi.fn(async () =>
        failures-- > 0 ? { err: new Error("flaky") } : { ok: true as const }
      ),
    })
    const keeper = RecordingSafekeeper.begin({ uid: "u", upload: true, deps })
    keeper.push(new Int16Array(N))
    await keeper.finish()
    expect(await keeper.uploadedSession(1000)).toEqual({
      sessionId: "sess-1",
      chunkCount: 1,
    })
    expect(deps.uploadChunk).toHaveBeenCalledTimes(3)
    expect(deps.sleep).toHaveBeenCalledTimes(2)
  })

  it("stops uploading after a chunk is lost, but the device copy continues", async () => {
    const { deps, local } = fakeDeps({
      uploadChunk: vi.fn(async () => ({ err: new Error("offline") })),
    })
    const keeper = RecordingSafekeeper.begin({ uid: "u", upload: true, deps })
    keeper.push(new Int16Array(N * 2))
    await keeper.finish()
    expect(await keeper.uploadedSession(1000)).toBeNull()
    // Three attempts for chunk 0, none for chunk 1.
    expect(deps.uploadChunk).toHaveBeenCalledTimes(3)
    expect(local).toHaveLength(2)
  })

  it("falls back when the session cannot be created", async () => {
    const { deps, local } = fakeDeps({
      createSession: vi.fn(async () => ({ err: new Error("flag off") })),
    })
    const keeper = RecordingSafekeeper.begin({ uid: "u", upload: true, deps })
    keeper.push(new Int16Array(N))
    await keeper.finish()
    expect(await keeper.uploadedSession(1000)).toBeNull()
    expect(deps.uploadChunk).not.toHaveBeenCalled()
    expect(local).toHaveLength(1)
  })

  it("skips the server copy when the server cannot take our chunk size", async () => {
    const { deps, local } = fakeDeps({
      createSession: vi.fn(async () => ({
        ok: { sessionId: "sess-1", chunkMaxBytes: 65536 },
      })),
    })
    const keeper = RecordingSafekeeper.begin({ uid: "u", upload: true, deps })
    keeper.push(new Int16Array(N))
    await keeper.finish()
    expect(await keeper.uploadedSession(1000)).toBeNull()
    expect(deps.uploadChunk).not.toHaveBeenCalled()
    expect(local).toHaveLength(1)
  })

  it("ends the device copy at the first failed write, so it never has gaps", async () => {
    let calls = 0
    const { deps } = fakeDeps()
    deps.store.appendChunk = vi.fn(async () => ++calls !== 2)
    const keeper = RecordingSafekeeper.begin({ uid: "u", upload: false, deps })
    keeper.push(new Int16Array(N * 4))
    await keeper.finish()
    // Chunk 0 saved, chunk 1 failed, chunks 2 and 3 never attempted.
    expect(deps.store.appendChunk).toHaveBeenCalledTimes(2)
  })

  it("keeps finish() resolving when a device write rejects", async () => {
    const { deps } = fakeDeps()
    deps.store.appendChunk = vi.fn(async () => {
      throw new Error("quota")
    })
    const keeper = RecordingSafekeeper.begin({ uid: "u", upload: false, deps })
    keeper.push(new Int16Array(N * 2))
    await expect(keeper.finish()).resolves.toBeUndefined()
    expect(deps.store.appendChunk).toHaveBeenCalledTimes(1)
  })

  it("records truncation on the stored copy when stopping", async () => {
    const { deps } = fakeDeps()
    const keeper = RecordingSafekeeper.begin({ uid: "u", upload: false, deps })
    keeper.push(new Int16Array(SAFEKEEP_MAX_SAMPLES + 5))
    await keeper.finish()
    expect(deps.store.markStopped).toHaveBeenCalledWith("local-1", {
      truncated: true,
    })
  })

  it("survives an upload that throws, and still cleans up the session", async () => {
    const deleted = Promise.withResolvers<string>()
    const { deps } = fakeDeps({
      uploadChunk: vi.fn(() => {
        throw new Error("boom")
      }),
      deleteSession: async (id: string) => {
        deleted.resolve(id)
      },
    })
    const keeper = RecordingSafekeeper.begin({ uid: "u", upload: true, deps })
    keeper.push(new Int16Array(N * 2))
    await keeper.finish()
    expect(await keeper.uploadedSession(1000)).toBeNull()
    keeper.discard()
    expect(await deleted.promise).toBe("sess-1")
  })

  it("copies pushed audio, so a reused caller buffer cannot corrupt it", async () => {
    const { deps, local } = fakeDeps()
    const keeper = RecordingSafekeeper.begin({ uid: "u", upload: false, deps })
    const buffer = new Int16Array(10).fill(5)
    keeper.push(buffer)
    buffer.fill(9)
    await keeper.finish()
    expect(local[0]?.first).toBe(5)
  })

  it("treats an unreadable chunk limit as one it cannot meet", async () => {
    const { deps } = fakeDeps({
      createSession: vi.fn(async () => ({
        ok: { sessionId: "sess-1", chunkMaxBytes: 0 },
      })),
    })
    const keeper = RecordingSafekeeper.begin({ uid: "u", upload: true, deps })
    keeper.push(new Int16Array(N))
    await keeper.finish()
    expect(await keeper.uploadedSession(1000)).toBeNull()
    expect(deps.uploadChunk).not.toHaveBeenCalled()
  })

  it("does not wait on a slow upload past the timeout", async () => {
    const { deps } = fakeDeps({
      uploadChunk: vi.fn(() => new Promise<never>(() => {})),
    })
    const keeper = RecordingSafekeeper.begin({ uid: "u", upload: true, deps })
    keeper.push(new Int16Array(N))
    await keeper.finish()
    expect(await keeper.uploadedSession(20)).toBeNull()
  })

  it("discard deletes both copies and hides the device copy at once", async () => {
    const { deps, calls } = fakeDeps()
    const keeper = RecordingSafekeeper.begin({ uid: "u", upload: true, deps })
    keeper.push(new Int16Array(N))
    await keeper.finish()
    await keeper.uploadedSession(1000)
    keeper.discard()
    expect(calls.released).toBe(1)
    await vi.waitFor(() => {
      expect(calls.deletedLocal).toBe(1)
      expect(calls.deletedSession).toBe(1)
    })
    // Nothing more is captured once discarded.
    keeper.push(new Int16Array(N))
    expect(deps.store.appendChunk).toHaveBeenCalledTimes(1)
  })

  it("caps the copy at the backend's 10 minute limit", async () => {
    const { deps, local } = fakeDeps()
    const keeper = RecordingSafekeeper.begin({ uid: "u", upload: false, deps })
    keeper.push(new Int16Array(SAFEKEEP_MAX_SAMPLES + N))
    await keeper.finish()
    const total = local.reduce((sum, c) => sum + c.length, 0)
    expect(total).toBe(SAFEKEEP_MAX_SAMPLES)
  })

  it("reports truncation only when input was actually dropped", async () => {
    const { deps } = fakeDeps()
    const exact = RecordingSafekeeper.begin({ uid: "u", upload: false, deps })
    exact.push(new Int16Array(SAFEKEEP_MAX_SAMPLES))
    expect(exact.truncated).toBe(false)
    exact.push(new Int16Array(1))
    expect(exact.truncated).toBe(true)
  })

  it("stops retrying uploads once the server copy is released", async () => {
    let attempts = 0
    const firstAttempt = Promise.withResolvers<() => void>()
    const deleted = Promise.withResolvers<string>()
    const { deps } = fakeDeps({
      uploadChunk: vi.fn(() => {
        attempts += 1
        return new Promise<{ err: Error }>((resolve) => {
          firstAttempt.resolve(() => resolve({ err: new Error("offline") }))
        })
      }),
      deleteSession: async (id: string) => {
        deleted.resolve(id)
      },
    })
    const keeper = RecordingSafekeeper.begin({ uid: "u", upload: true, deps })
    keeper.push(new Int16Array(N))
    const failNow = await firstAttempt.promise
    keeper.releaseServerCopy()
    failNow()
    expect(await deleted.promise).toBe("sess-1")
    expect(attempts).toBe(1)
  })

  it("adopt() takes over an existing copy for deletion only", async () => {
    const { deps, calls } = fakeDeps()
    const keeper = RecordingSafekeeper.adopt("old-1", deps)
    keeper.push(new Int16Array(N))
    expect(deps.store.appendChunk).not.toHaveBeenCalled()
    expect(keeper.recordingId).toBe("old-1")
    keeper.discard()
    await vi.waitFor(() => expect(calls.deletedLocal).toBe(1))
    expect(deps.store.deleteRecording).toHaveBeenCalledWith("old-1")
  })

  it("marks a recording released when discard() runs before createRecording resolves", async () => {
    const createDeferred = Promise.withResolvers<string | null>()
    const deletedLocal = Promise.withResolvers<string>()
    const { deps } = fakeDeps()
    deps.store.createRecording = vi.fn(() => createDeferred.promise)
    deps.store.deleteRecording = vi.fn(async (id: string) => {
      deletedLocal.resolve(id)
    })

    const keeper = RecordingSafekeeper.begin({ uid: "u", upload: false, deps })
    keeper.discard()
    createDeferred.resolve("local-late")

    expect(await deletedLocal.promise).toBe("local-late")
    expect(deps.store.markReleased).toHaveBeenCalledWith("local-late")
  })

  it("never returns a discarded session from uploadedSession() and deletes the server session at most once", async () => {
    let deleteCount = 0
    const firstDelete = Promise.withResolvers<string>()
    const { deps } = fakeDeps({
      deleteSession: vi.fn(async (id: string) => {
        deleteCount += 1
        firstDelete.resolve(id)
      }),
    })
    const keeper = RecordingSafekeeper.begin({ uid: "u", upload: true, deps })
    keeper.push(new Int16Array(N))
    await keeper.finish()

    keeper.discard()
    keeper.releaseServerCopy()

    expect(await keeper.uploadedSession(1000)).toBeNull()
    expect(await firstDelete.promise).toBe("sess-1")
    // Flush microtasks to verify no second deleteSession call is queued.
    await Promise.resolve()
    expect(deleteCount).toBe(1)
  })

  it("does not start another uploadChunk retry after releaseServerCopy() runs during backoff sleep", async () => {
    const sleepEntered = Promise.withResolvers<void>()
    const sleepDeferred = Promise.withResolvers<void>()
    const deletedSession = Promise.withResolvers<string>()
    let uploadCalls = 0
    const { deps } = fakeDeps({
      uploadChunk: vi.fn(async () => {
        uploadCalls += 1
        return { err: new Error("flaky") }
      }),
      sleep: vi.fn(() => {
        sleepEntered.resolve()
        return sleepDeferred.promise
      }),
      deleteSession: vi.fn(async (id: string) => {
        deletedSession.resolve(id)
      }),
    })

    const keeper = RecordingSafekeeper.begin({ uid: "u", upload: true, deps })
    keeper.push(new Int16Array(N))
    await sleepEntered.promise

    keeper.releaseServerCopy()
    sleepDeferred.resolve()

    expect(await deletedSession.promise).toBe("sess-1")
    expect(uploadCalls).toBe(1)
  })

  it("serializes finish() markStopped ahead of discard() deleteRecording on localChain", async () => {
    const events: string[] = []
    const stopEntered = Promise.withResolvers<void>()
    const stopDeferred = Promise.withResolvers<void>()
    const deletedLocal = Promise.withResolvers<void>()
    const { deps } = fakeDeps()
    deps.store.markStopped = vi.fn(async () => {
      events.push("markStopped:start")
      stopEntered.resolve()
      await stopDeferred.promise
      events.push("markStopped:end")
    })
    deps.store.deleteRecording = vi.fn(async () => {
      events.push("deleteRecording")
      deletedLocal.resolve()
    })

    const keeper = RecordingSafekeeper.begin({ uid: "u", upload: false, deps })
    const finishPromise = keeper.finish()
    await stopEntered.promise

    keeper.discard()
    await Promise.resolve()
    // deleteRecording must not run before markStopped completes.
    expect(events).toEqual(["markStopped:start"])

    stopDeferred.resolve()
    await finishPromise
    await deletedLocal.promise
    expect(events).toEqual([
      "markStopped:start",
      "markStopped:end",
      "deleteRecording",
    ])
  })
})
